import { useCallback, useRef, useState } from 'react';
import { z } from 'zod';
import { useLibraryEditorLifetime, useLibraryRead } from '@/hooks/useLibraryRead';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SettingsFieldRow, SettingsSection, SETTINGS_SELECT_ROW_TRIGGER_CLASS } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { readScopedSkillRows, scopedSkillFetch, skillScopeOf } from '@/lib/settings/library-bulk-skills';
import { libraryTargetKey, type LibraryBulkProps, type LibraryTarget } from '@/lib/settings/library-target';

const root = '/api/config/skills';
const catalog = z.object({ ok: z.literal(true), sources: z.array(z.object({
  id: z.string().min(1), label: z.string().min(1), source: z.string(), defaultSubpath: z.string().optional(),
})) });
const revision = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const scan = z.object({ ok: z.literal(true), commit: revision, items: z.array(z.object({
  skillDir: z.string().min(1), skillName: z.string().min(1), installable: z.boolean(), gitIdentityId: z.string().optional(),
  installed: z.object({ isInstalled: z.boolean(), installationId: z.string().optional(), scope: z.string().optional(), source: z.string().optional() }).optional(),
})) });
const installResult = z.object({ ok: z.literal(true), installed: z.array(z.object({ skillDir: z.string(), commit: revision })),
  skipped: z.array(z.object({ skillName: z.string(), reason: z.string() })) });
type Source = z.infer<typeof catalog>['sources'][number];
type CatalogItem = z.infer<typeof scan>['items'][number];
type Destination = 'opencode' | 'agents';
type Status = 'ready' | 'installed' | 'conflict' | 'unavailable' | 'differentRevision' | 'failed' | 'auth';
type Machine = { target: LibraryTarget; sources: Source[] | null };
type Scanned = { target: LibraryTarget; source: Source; result: z.infer<typeof scan>; skills: Awaited<ReturnType<typeof readScopedSkillRows>> };
type Install = { read: Scanned; item: CatalogItem; destination: Destination; commit: string };
type Row = { target: LibraryTarget; status: Status; install?: Install };

const sourceKey = (source: Source) => JSON.stringify([source.source, source.defaultSubpath ?? '']);
const portableSource = /^(?:https:\/\/[A-Za-z0-9.-]+(?::[0-9]+)?\/|git@[A-Za-z0-9.-]+:)?[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+(?:#[A-Za-z0-9._/-]+)?$/;
const portable = (source: Source) => portableSource.test(source.source) && !source.source.includes('..');

async function inspect(machine: Machine, key: string, signal: AbortSignal, assertCurrent: () => void): Promise<Scanned | null> {
  const sources = machine.sources?.filter((source) => sourceKey(source) === key);
  const source = sources?.[0];
  if (!source || sources.length !== 1) return null;
  assertCurrent();
  const [response, skills] = await Promise.all([
    scopedSkillFetch(machine.target, `${root}/catalog/source`, { query: { sourceId: source.id, refresh: 'true' }, signal }),
    readScopedSkillRows(machine.target, signal),
  ]);
  if (!response.ok) throw new Error('Could not inspect catalog source');
  return { target: machine.target, source, skills, result: scan.parse(await response.json()) };
}

const selectItem = (read: Scanned, skillDir: string): CatalogItem | undefined => {
  const matches = read.result.items.filter((item) => item.skillDir === skillDir && item.installable);
  return matches.length === 1 ? matches[0] : undefined;
};

function describeTarget(target: LibraryTarget, read: Scanned | null, choice: CatalogItem, destination: Destination, commit: string): Row {
  const item = read ? selectItem(read, choice.skillDir) : undefined;
  if (!read || !item || item.skillName !== choice.skillName) return { target, status: 'unavailable' };
  if (read.result.commit !== commit) return { target, status: 'differentRevision' };
  const installed = item.installed;
  if (installed?.isInstalled && installed.installationId && installed.scope === skillScopeOf(target) && installed.source === destination) {
    return { target, status: 'installed' };
  }
  if (read.skills.some((row) => row.name === item.skillName && row.source === destination)) return { target, status: 'conflict' };
  return { target, status: 'ready', install: { read, item, destination, commit } };
}

async function applyRow(row: Row, assertCurrent: () => void): Promise<Row> {
  const { install, target } = row;
  if (!install) return row;
  try {
    assertCurrent();
    const response = await scopedSkillFetch(target, `${root}/install-pinned`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      isCurrentVisit: () => {
        try { assertCurrent(); return true; } catch { return false; }
      },
      body: JSON.stringify({
        source: install.read.source.source, subpath: install.read.source.defaultSubpath, sourceId: install.read.source.id,
        gitIdentityId: install.item.gitIdentityId, scope: skillScopeOf(target), targetSource: install.destination,
        commit: install.commit, selections: [{ skillDir: install.item.skillDir }],
      }),
    });
    if (response.status === 401) return { ...row, status: 'auth' };
    if (!response.ok) throw new Error('Pinned install failed');
    const result = installResult.parse(await response.json());
    if (result.installed.some((item) => item.skillDir === install.item.skillDir && item.commit === install.commit)) return { target, status: 'installed' };
    if (result.skipped.some((item) => item.skillName === install.item.skillName && item.reason === 'Already installed (skipped)')) return { target, status: 'conflict' };
    return { ...row, status: 'failed' };
  } catch {
    return { ...row, status: 'failed' };
  }
}

export function LibraryBulkCatalog(props: LibraryBulkProps) {
  return <Catalog key={libraryTargetKey(props.targets)} {...props} />;
}

function Catalog({ targets, setDirty, assertCurrent, blocked }: LibraryBulkProps) {
  const { t } = useI18n();
  const [source, setSource] = useState('');
  const [filter, setFilter] = useState('');
  const [skillDir, setSkillDir] = useState('');
  const [destination, setDestination] = useState<Destination>('opencode');
  const [plan, setPlan] = useState<Row[] | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const mounted = useLibraryEditorLifetime();
  const readCatalogs = useCallback((signal: AbortSignal) => (
    Promise.all(targets.map(async (target): Promise<Machine> => {
      try {
        assertCurrent();
        const response = await scopedSkillFetch(target, `${root}/catalog`, { signal });
        if (!response.ok) throw new Error('Could not read catalogs');
        return { target, sources: catalog.parse(await response.json()).sources.filter(portable) };
      } catch {
        return { target, sources: null };
      }
    }))
  ), [targets, assertCurrent]);
  const { value: machines, reload: reloadCatalogs } = useLibraryRead(readCatalogs);
  const inspectSource = useCallback((signal: AbortSignal) => (
    Promise.all((machines ?? []).map((machine) => inspect(machine, source, signal, assertCurrent).catch(() => null)))
  ), [machines, source, assertCurrent]);
  const { value: reads, clear: clearReads } = useLibraryRead(source && machines ? inspectSource : null);

  const sources = new Map(machines?.flatMap((machine) => machine.sources?.map((entry) => [sourceKey(entry), entry] as const) ?? []));
  const primary = reads?.find((entry) => entry !== null);
  const choice = primary && selectItem(primary, skillDir);
  const search = filter.toLowerCase();
  const options = primary?.result.items.filter((item) => item.installable && item.skillName.toLowerCase().includes(search)).slice(0, 51) ?? [];
  const rows = plan ?? (choice && primary ? targets.map((target, index) => describeTarget(target, reads?.[index] ?? null, choice, destination, primary.result.commit)) : null);
  const ready = rows?.some((row) => row.status === 'ready') && rows.every((row) => row.status === 'ready' || row.status === 'installed' || row.status === 'conflict');
  const retry = plan?.some((row) => row.install && (row.status === 'failed' || row.status === 'auth'));
  const refreshNeeded = machines?.some((machine) => machine.sources === null) || reads?.some((read) => read === null)
    || rows?.some((row) => row.status === 'differentRevision');
  const locked = plan !== null;

  const refreshSources = () => {
    clearReads();
    reloadCatalogs();
  };
  const clear = () => {
    setPlan(null);
    setSubmitted(false);
    setDirty(false);
    if (submitted) {
      setSkillDir('');
      refreshSources();
    }
  };
  const apply = () => {
    if (!plan || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setSubmitted(true);
    void Promise.all(plan.map((row) => applyRow(row, assertCurrent))).then((results) => {
      if (!mounted.current) return;
      setPlan(results);
      setDirty(results.some((row) => row.install !== undefined));
    }).finally(() => {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    });
  };

  return <SettingsSection className="px-4 pb-4" title={t('settings.skills.catalog.page.section.sources')}>
    <SettingsFieldRow label={t('settings.skills.catalog.page.section.sourceRepository')}>
      <Select value={source} disabled={locked || sources.size === 0} onValueChange={(value) => {
        if (value === source) return;
        setSource(value); clearReads(); setSkillDir(''); setFilter('');
      }}>
        <SelectTrigger className={SETTINGS_SELECT_ROW_TRIGGER_CLASS} aria-label={t('settings.skills.catalog.page.section.sourceRepository')}>
          <SelectValue placeholder={t('settings.skills.catalog.page.field.selectSourcePlaceholder')}>{sources.get(source)?.label}</SelectValue>
        </SelectTrigger>
        <SelectContent>{Array.from(sources, ([id, entry]) => <SelectItem value={id} key={id}><span dir="auto">{entry.label}</span></SelectItem>)}</SelectContent>
      </Select>
    </SettingsFieldRow>
    {source && <>
      <SettingsFieldRow label={t('settings.skills.catalog.page.searchAllPlaceholder')}>
        <Input value={filter} disabled={locked || !primary} onChange={(event) => setFilter(event.target.value)} aria-label={t('settings.skills.catalog.page.searchAllPlaceholder')} />
      </SettingsFieldRow>
      <SettingsFieldRow label={t('settings.skills.bulkCatalog.skill')}>
        <Select value={skillDir} disabled={locked || options.length === 0} onValueChange={setSkillDir}>
          <SelectTrigger className={SETTINGS_SELECT_ROW_TRIGGER_CLASS} aria-label={t('settings.skills.bulkCatalog.skill')}>
            <SelectValue placeholder={t('settings.skills.bulkCatalog.skill')}>{choice?.skillName}</SelectValue>
          </SelectTrigger>
          <SelectContent>{options.slice(0, 50).map((item) => <SelectItem value={item.skillDir} key={item.skillDir}><span dir="auto">{item.skillName}</span></SelectItem>)}</SelectContent>
        </Select>
      </SettingsFieldRow>
      <SettingsFieldRow label={t('settings.skills.catalog.installSkill.field.destination')}>
        <Select value={destination} disabled={locked} onValueChange={setDestination}>
          <SelectTrigger className={SETTINGS_SELECT_ROW_TRIGGER_CLASS} aria-label={t('settings.skills.catalog.installSkill.field.destination')}><SelectValue>{destination === 'opencode' ? 'OpenCode' : '.agents'}</SelectValue></SelectTrigger>
          <SelectContent>
            <SelectItem value="opencode">OpenCode</SelectItem>
            <SelectItem value="agents">.agents</SelectItem>
          </SelectContent>
        </Select>
      </SettingsFieldRow>
    </>}
    <p className="min-h-5 typography-meta text-muted-foreground" role="status">{
      !machines || (source && !reads) ? t('common.loading')
        : sources.size === 0 || (source && !primary) ? t('settings.skills.bulkCatalog.unavailable')
          : options.length > 50 ? t('settings.skills.bulkCatalog.narrow') : null
    }</p>
    <div aria-live="polite">
      {targets.map((target, index) => {
        const status = rows?.[index]?.status ?? (machines?.[index]?.sources === null || (reads && !reads[index]) ? 'unavailable' : undefined);
        return <SettingsFieldRow key={target.machine ?? 'local'} label={<span dir="auto">{target.label}</span>}>
          <span className="typography-ui text-muted-foreground">{status ? t(`settings.skills.bulkCatalog.${status}`) : null}</span>
        </SettingsFieldRow>;
      })}
    </div>
    {!plan && <div className="flex flex-wrap gap-2">
      {rows && <Button disabled={!ready || blocked} onClick={() => { setPlan(rows); setDirty(true); }}>
        {t('settings.skills.catalog.installSkill.actions.install')}
      </Button>}
      {refreshNeeded && <Button variant="outline" onClick={refreshSources}>{t('settings.machines.retry')}</Button>}
    </div>}
    {plan && <div className="space-y-2">
      {!submitted && <p className="typography-meta text-muted-foreground">{t('settings.skills.bulkCatalog.confirm')}</p>}
      <div className="flex flex-wrap gap-2">
        {(!submitted || retry || busy) && <Button disabled={busy || blocked} onClick={apply}>
          {busy ? t('settings.skills.catalog.installSkill.actions.installing') : submitted ? t('settings.skills.bulkCatalog.retry') : t('settings.skills.catalog.installSkill.actions.install')}
        </Button>}
        <Button variant="outline" disabled={busy} onClick={clear}>{submitted ? t('settings.skills.bulkCatalog.done') : t('settings.common.actions.cancel')}</Button>
      </div>
    </div>}
  </SettingsSection>;
}

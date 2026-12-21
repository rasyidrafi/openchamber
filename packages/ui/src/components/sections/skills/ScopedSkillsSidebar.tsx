import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { ScopedFieldLayers } from '@/components/sections/shared/ScopedFieldLayers';
import { SETTINGS_SECTION_TITLE_CLASS, SettingsFieldRow } from '@/components/sections/shared/SettingsSection';
import { SettingsSidebarNoMatches, SettingsSidebarSearch } from '@/components/sections/shared/SettingsSidebarSearch';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { LibraryPageTargets } from '@/hooks/useLibraryBulkScope';
import { useI18n } from '@/lib/i18n';
import { matchesRankQuery } from '@/lib/search/fuzzySearch';
import { listSkillRows, readScopedMcpSkills, writeScopedMcpSkills } from '@/lib/settings/library-bulk-skills';
import type { LibraryTarget } from '@/lib/settings/library-target';
import { resolveScopedField, type ScopedFieldEntry } from '@/lib/settings/scoped-field';
import { cn } from '@/lib/utils';
import { useSkillsStore } from '@/stores/useSkillsStore';
import { useUIStore } from '@/stores/useUIStore';

type Scope = NonNullable<React.ContextType<typeof LibraryPageTargets>>;
type Row = Awaited<ReturnType<typeof listSkillRows>>[number];
type TargetFlag = { target: LibraryTarget; available: boolean | null; enabled: boolean };

export function ScopedSkillsSidebar({ scope, onItemSelect }: { scope: Scope; onItemSelect?: () => void }) {
  const { t } = useI18n();
  const [query, setQuery] = React.useState('');
  const [rows, setRows] = React.useState<Row[]>([]);
  const [failed, setFailed] = React.useState<string[]>([]);
  const [revision, reload] = React.useReducer((n: number) => n + 1, 0);
  const selected = useSkillsStore((state) => state.selectedSkillName);
  const dirty = useUIStore((state) => state.libraryDraftDirty);
  const { targets, blocked } = scope;
  React.useEffect(() => {
    if (blocked) return;
    const controller = new AbortController();
    void Promise.all(targets.map((target) => listSkillRows(target, controller.signal).catch(() => null))).then((lists) => {
      if (controller.signal.aborted) return;
      const unique = new Map<string, Row>();
      for (const row of lists.flatMap((list) => list ?? [])) {
        if (!unique.has(row.name) || row.scope === 'project') unique.set(row.name, row);
      }
      setRows([...unique.values()].sort((first, second) => first.name.localeCompare(second.name)));
      setFailed(targets.flatMap(({ label }, index) => lists[index] === null ? [label] : []));
    });
    return () => controller.abort();
  }, [targets, blocked, revision]);

  const shown = rows.filter(({ name, description }) => matchesRankQuery([name, description ?? ''], query));
  return <div className="flex h-full flex-col bg-background">
    <div className="border-b px-3 pt-4 pb-3">
      <h2 className={`${SETTINGS_SECTION_TITLE_CLASS} mb-3`}>{t('settings.skills.sidebar.title')}</h2>
      <div className="flex items-center justify-between gap-2">
        <span className="typography-meta text-muted-foreground">{t('settings.skills.sidebar.total', { count: rows.length })}</span>
        <Button size="sm" data-settings-item="skills.create" variant="ghost" disabled aria-label={t('settings.skills.page.actions.createSkill')}><Icon name="add" className="size-3.5" /></Button>
      </div>
      <p className="typography-meta text-muted-foreground">{t('settings.skills.scoped.singleEnvironment')}</p>
      {rows.length > 0 && <SettingsSidebarSearch value={query} onChange={setQuery} />}
      <ScopedMcpSkills scope={scope} onSaved={reload} dirty={dirty} />
    </div>
    <ScrollableOverlay outerClassName="min-h-0 flex-1" className="space-y-1 overflow-x-hidden px-3 py-2">
      {failed.length > 0 && <div role="status" className="space-y-1 typography-meta text-muted-foreground">
        {failed.map((label, index) => <p key={index}><bdi>{label}</bdi>: {t('common.unavailable')}</p>)}
        <Button size="sm" variant="outline" onClick={reload} disabled={blocked || dirty}>{t('settings.machines.retry')}</Button>
      </div>}
      {!rows.length && !blocked && !failed.length && <p className="typography-meta text-muted-foreground">{t('settings.skills.sidebar.empty.title')}</p>}
      {rows.length > 0 && !shown.length && <SettingsSidebarNoMatches query={query} />}
      {(['project', 'user'] as const).map((type) => {
        const group = shown.filter((row) => row.scope === type);
        return group.length > 0 && <React.Fragment key={type}>
          <div className="px-2 pb-1.5 pt-2 typography-micro font-semibold uppercase tracking-wide text-muted-foreground">{t(`settings.skills.sidebar.section.${type}`)}</div>
          {group.map(({ name }) => <button key={name} type="button" disabled={dirty} aria-current={selected === name || undefined}
            className={cn('min-h-7 w-full truncate rounded-md px-1.5 py-1 text-start typography-ui-label pointer-coarse:min-h-11', selected === name ? 'bg-interactive-selection' : 'hover:bg-interactive-hover')}
            onClick={() => {
              if (useUIStore.getState().libraryDraftDirty) return;
              useSkillsStore.getState().setSelectedSkill(name);
              onItemSelect?.();
            }}><bdi>{name}</bdi></button>)}
        </React.Fragment>;
      })}
    </ScrollableOverlay>
  </div>;
}

function ScopedMcpSkills({ scope, dirty, onSaved }: { scope: Scope; dirty: boolean; onSaved: () => void }) {
  const { t } = useI18n();
  const [flags, setFlags] = React.useState<TargetFlag[]>([]);
  const [pending, setPending] = React.useState(false);
  const inFlight = React.useRef(false);
  const [retry, setRetry] = React.useState<{ next: boolean; flags: TargetFlag[] }>();
  const [revision, reload] = React.useReducer((n: number) => n + 1, 0);
  const { targets, blocked, setFieldDirty, assertCurrent } = scope;
  const project = targets.some((target) => target.projectId !== null || (target.directory && !target.directory.endsWith('@settings')));
  React.useEffect(() => {
    if (blocked || project) return;
    const controller = new AbortController();
    void Promise.all(targets.map(async (target): Promise<TargetFlag> => {
      try {
        const enabled = await readScopedMcpSkills(target, controller.signal);
        return { target, available: enabled !== null, enabled: enabled ?? false };
      } catch {
        return { target, available: null, enabled: false };
      }
    })).then((next) => { if (!controller.signal.aborted) setFlags(next); });
    return () => controller.abort();
  }, [targets, blocked, project, revision]);

  const field = resolveScopedField(flags.map(({ target, available, enabled }): ScopedFieldEntry<boolean> => {
    const base = { id: target.machine ?? 'local', label: target.label };
    return available === true ? { ...base, status: 'ready', value: enabled, source: enabled ? 'environment' : 'default' }
      : { ...base, status: 'unavailable' };
  }));
  const save = async (next: boolean, failed?: TargetFlag[]) => {
    if (blocked || inFlight.current || (!failed && (!field.writable || dirty))) return;
    inFlight.current = true;
    setPending(true);
    setFieldDirty('skills.mcp', true);
    const failures = [];
    for (const flag of failed ?? flags) {
      if (flag.enabled === next) continue;
      try {
        await writeScopedMcpSkills(flag.target, flag.enabled, next, assertCurrent);
      } catch {
        failures.push(flag);
      }
    }
    inFlight.current = false;
    setPending(false);
    setRetry(failures.length ? { next, flags: failures } : undefined);
    setFieldDirty('skills.mcp', failures.length > 0);
    reload();
    onSaved();
  };

  if (project || !flags.some(({ available }) => available !== false)) return null;
  const label = t('settings.skills.sidebar.mcpSkills');
  return <>
    <SettingsFieldRow settingsItem="skills.mcp" className="group/scoped-field" info={t('settings.skills.sidebar.mcpSkillsInfo')}
      label={<span className="inline-flex items-center gap-1.5">{label}<ScopedFieldLayers field={field} format={(enabled) => t(enabled ? 'settings.skills.page.use.auto' : 'settings.skills.page.use.off')} /></span>}>
      <Checkbox ariaLabel={label} checked={field.state.kind === 'same' && field.state.value} indeterminate={field.state.kind === 'mixed'}
        disabled={blocked || pending || dirty || !field.writable} onChange={(next) => void save(field.state.kind === 'mixed' || next)} />
    </SettingsFieldRow>
    {retry && <div role="status" className="typography-meta text-muted-foreground">
      {retry.flags.map(({ target }) => <p key={target.machine ?? 'local'}><bdi>{target.label}</bdi>: {t('settings.libraryText.failed')}</p>)}
      <Button size="sm" variant="outline" disabled={pending || blocked} onClick={() => void save(retry.next, retry.flags)}>{t('settings.machines.retry')}</Button>
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => { setRetry(undefined); setFieldDirty('skills.mcp', false); reload(); }}>{t('settings.libraryText.keep')}</Button>
    </div>}
  </>;
}

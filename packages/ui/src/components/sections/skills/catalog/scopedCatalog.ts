import { z } from 'zod';
import { remoteDirectoryHeaders } from '@/lib/locations/location';
import { readScopedSkillRows, scopedSkillFetch, skillScopeOf } from '@/lib/settings/library-bulk-skills';
import type { LibraryTarget } from '@/lib/settings/library-target';
import { resolveScopedField, type ScopedFieldEntry } from '@/lib/settings/scoped-field';

const route = '/api/config/skills';
const scope = z.enum(['user', 'project']);
const storage = z.enum(['opencode', 'agents', 'claude']);
const revision = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const source = z.object({ id: z.string().min(1), label: z.string(), source: z.string(), defaultSubpath: z.string().optional(),
  stars: z.number().nullish(), repoUpdatedAt: z.string().nullish() });
const catalog = z.object({ ok: z.literal(true), sources: z.array(source), scopedWrites: z.boolean().optional() });
const item = z.object({ sourceId: z.string(), repoSource: z.string(), repoSubpath: z.string().optional(), gitIdentityId: z.string().optional(),
  skillDir: z.string().min(1), skillName: z.string().min(1), frontmatterName: z.string().optional(), description: z.string().optional(),
  warnings: z.array(z.string()).optional(), installable: z.boolean(),
  installed: z.object({ isInstalled: z.boolean(), installationId: z.string().optional(), contentDigest: z.string().regex(/^[0-9a-f]{64}$/).optional(), scope: scope.optional(), source: storage.optional() }).optional() });
const scan = z.object({ ok: z.literal(true), commit: revision, items: z.array(item) });
const installedResult = z.object({ ok: z.literal(true), installed: z.array(z.object({ skillDir: z.string(), commit: revision })),
  skipped: z.array(z.object({ skillName: z.string(), reason: z.string() })) });

type Source = z.infer<typeof source>;
type Item = z.infer<typeof item>;
type Read = { source: Source; scan: z.infer<typeof scan>; skills: Awaited<ReturnType<typeof readScopedSkillRows>> | null; writable: boolean };
export type Destination = 'opencode' | 'agents';
type InstallStatus = 'ready' | 'installed' | 'conflict' | 'unavailable' | 'differentRevision' | 'failed' | 'auth';
const catalogKey = (entry: Source) => JSON.stringify([entry.source, entry.defaultSubpath ?? '']);
const portable = (entry: Source) => /^(?:https:\/\/[A-Za-z0-9.-]+(?::[0-9]+)?\/|git@[A-Za-z0-9.-]+:)?[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+(?:#[A-Za-z0-9._/-]+)?$/.test(entry.source) && !entry.source.includes('..');
export const scopedItemKey = ({ sourceId, skillDir }: Pick<Item, 'sourceId' | 'skillDir'>) => JSON.stringify([sourceId, skillDir]);

export async function readScopedCatalog(targets: readonly LibraryTarget[], assertCurrent: () => void, signal: AbortSignal, refresh: boolean) {
  const machines = await Promise.all(targets.map(async (target) => {
    try {
      assertCurrent();
      if (target.machine && !remoteDirectoryHeaders(target.directory)) throw new Error('Machine routing unavailable');
      const response = await scopedSkillFetch(target, `${route}/catalog/scoped`, { signal });
      if (!response.ok) throw new Error('Catalog unavailable');
      const value = catalog.parse(await response.json());
      return { target, sources: value.sources.filter(portable), writable: value.scopedWrites === true };
    } catch { return { target, sources: null, writable: false }; }
  }));
  const sources = new Map<string, Source>();
  for (const machine of machines) for (const entry of machine.sources ?? []) {
    const key = catalogKey(entry);
    if (!sources.has(key)) sources.set(key, { ...entry, id: key });
  }
  const results = await Promise.all(machines.map(async ({ target, sources, writable }) => {
    const reads = new Map<string, Read>();
    if (!sources) return reads;
    const skills = await readScopedSkillRows(target, signal).catch(() => null);
    for (const entry of sources) {
      if (signal.aborted) break;
      const key = catalogKey(entry);
      if (sources.filter((candidate) => catalogKey(candidate) === key || candidate.id === entry.id).length !== 1) continue;
      try {
        assertCurrent();
        const response = await scopedSkillFetch(target, `${route}/catalog/source`, { query: { sourceId: entry.id, scopedCatalog: '1', ...(refresh ? { refresh: 'true' } : {}) }, signal });
        if (!response.ok) continue;
        const result = scan.parse(await response.json());
        if (result.items.some((candidate) => candidate.sourceId !== entry.id)) continue;
        reads.set(key, { source: entry, scan: result, skills, writable });
      } catch { continue; }
    }
    return reads;
  }));
  const itemsBySource: Record<string, Item[]> = {};
  const rows = new Map<string, ScopedCatalogRow>();
  const sourceLayers = new Map<string, ReturnType<typeof resolveScopedField<string>>>();
  for (const [key] of sources) {
    const reads = results.map((result) => result.get(key));
    const choices = new Map<string, Item>();
    for (const read of reads) for (const candidate of read?.scan.items ?? []) {
      if (!choices.has(candidate.skillDir)) choices.set(candidate.skillDir, { ...candidate, sourceId: key, gitIdentityId: undefined, installed: undefined });
    }
    sourceLayers.set(key, resolveScopedField(machines.map(({ target, sources, writable }): ScopedFieldEntry<string> => {
      const id = target.machine ?? 'local';
      const matches = sources?.filter((candidate) => catalogKey(candidate) === key);
      return matches?.length === 1 ? { id, label: target.label, status: writable ? 'ready' : 'readOnly', source: 'environment',
        value: [matches[0].label, matches[0].source, matches[0].defaultSubpath].filter(Boolean).join('\n') }
        : { id, label: target.label, status: matches?.length === 0 ? 'missing' : 'unavailable' };
    })));
    itemsBySource[key] = [...choices.values()];
    for (const choice of choices.values()) {
      const entries = targets.map((target, index) => ({ target, read: reads[index], choice: reads[index]?.scan.items.find((entry) => entry.skillDir === choice.skillDir) }));
      rows.set(scopedItemKey(choice), { choice, entries });
    }
  }
  const customSourceIds = new Set(machines.flatMap(({ sources }) => (sources ?? []).filter(({ id }) => id.startsWith('custom:')).map(catalogKey)));
  const removals = new Map([...customSourceIds].map((key) => [key, machines.map(({ target, sources, writable }): InstallStep => {
    const step = { target, key: JSON.stringify([target.machine, key]), name: '' };
    if (!sources || !writable) return { ...step, status: 'unavailable' };
    const matches = sources.filter((candidate) => catalogKey(candidate) === key);
    const entry = matches[0];
    if (!entry) return { ...step, status: 'installed' };
    if (matches.length !== 1 || sources.filter(({ id }) => id === entry.id).length !== 1) return { ...step, status: 'unavailable' };
    if (!entry.id.startsWith('custom:')) return { ...step, status: 'conflict' };
    return { ...step, name: entry.label, status: 'ready', async apply(assertCurrent) {
      try {
        assertCurrent();
        const machineTarget = { ...target, directory: target.machine ? `/nodes/${target.machine}@settings` : null, projectId: null };
        const response = await scopedSkillFetch(machineTarget, `${route}/catalog/source`, {
          method: 'DELETE', headers: { 'Content-Type': 'application/json' },
          isCurrentVisit: () => { try { assertCurrent(); return true; } catch { return false; } },
          body: JSON.stringify({ id: entry.id, label: entry.label, source: entry.source, subpath: entry.defaultSubpath }),
        });
        if (response.status === 409) return 'conflict';
        return response.status === 204 ? 'installed' : 'failed';
      } catch { return 'failed'; }
    } };
  })]));
  return { sources: [...sources.values()], removals, sourceLayers, itemsBySource, rows,
    failed: machines.some(({ writable }) => !writable) || results.some((result, i) => result.size !== machines[i].sources?.length) };
}

export type ScopedCatalogRow = { choice: Item; entries: { target: LibraryTarget; read?: Read; choice?: Item }[] };
type Entry = ScopedCatalogRow['entries'][number];

function match(row: ScopedCatalogRow, entry: Entry) {
  const { read, choice } = entry;
  if (!read || !choice || choice.skillName !== row.choice.skillName || read.scan.items.filter((item) => item.skillDir === choice.skillDir).length !== 1) return null;
  return { read, choice, exact: read.skills?.filter(({ name }) => name === choice.skillName) };
}

// The general skills list resolves name precedence, not exact catalog locations.
function verifiedInstallation(choice: Item, target: LibraryTarget) {
  const installed = choice.installed;
  if (!installed?.isInstalled) return null;
  const { scope, source, installationId, contentDigest } = installed;
  return scope && scope === skillScopeOf(target) && source && installationId && !installationId.startsWith('root:') && contentDigest
    ? { scope, source, installationId, contentDigest } : null;
}

export function installBadge(row: ScopedCatalogRow | undefined) {
  return resolveScopedField(row?.entries.map((entry): ScopedFieldEntry<string> => {
    const { target } = entry;
    const id = target.machine ?? 'local';
    const known = match(row, entry);
    if (!known) return { id, label: target.label, status: 'unavailable' };
    const installed = known.choice.installed;
    const verified = verifiedInstallation(known.choice, target);
    if (!verified && !known.exact && !installed?.isInstalled) return { id, label: target.label, status: 'unavailable' };
    const value = verified ? `installed:${verified.source}` : known.exact?.length || installed?.isInstalled ? 'conflict' : 'missing';
    return { id, label: target.label, status: known.read.writable ? 'ready' : 'readOnly', source: skillScopeOf(target) === 'project' ? 'project' : 'environment', value };
  }) ?? []);
}

export type InstallStep = { target: LibraryTarget; name: string; key: string; status: InstallStatus; apply?: (assertCurrent: () => void) => Promise<InstallStatus> };

export function planScopedInstall(row: ScopedCatalogRow, destination: Destination): InstallStep[] {
  const commit = row.entries.find((entry) => match(row, entry))?.read?.scan.commit;
  const badge = installBadge(row);
  return row.entries.map((entry) => {
    const { target } = entry;
    const key = JSON.stringify([target.machine, row.choice.sourceId, row.choice.skillDir]);
    const step = { target, name: row.choice.skillName, key };
    const known = match(row, entry);
    if (!known || !known.choice.installable || known.choice.repoSource !== row.choice.repoSource || known.choice.repoSubpath !== row.choice.repoSubpath) return { ...step, status: 'unavailable' };
    const value = badge.groups.find(({ entries }) => entries.some(({ id }) => id === (target.machine ?? 'local')))?.value;
    if (value?.startsWith('installed:')) return { ...step, status: 'installed' };
    if (value === 'conflict') return { ...step, status: 'conflict' };
    if (!known.exact) return { ...step, status: 'unavailable' };
    if (!known.read.writable) return { ...step, status: 'unavailable' };
    if (!commit || known.read.scan.commit !== commit) return { ...step, status: 'differentRevision' };
    const { read, choice } = known;
    return { ...step, status: 'ready', async apply(assertCurrent) {
      try {
        assertCurrent();
        const response = await scopedSkillFetch(target, `${route}/catalog/install-pinned`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          isCurrentVisit: () => { try { assertCurrent(); return true; } catch { return false; } },
          body: JSON.stringify({ source: read.source.source, subpath: read.source.defaultSubpath, sourceId: read.source.id,
            gitIdentityId: choice.gitIdentityId, scope: skillScopeOf(target), targetSource: destination, commit, selections: [{ skillDir: choice.skillDir }] }),
        });
        if (response.status === 401) return 'auth';
        if (!response.ok) return 'failed';
        const result = installedResult.parse(await response.json());
        if (result.installed.some((item) => item.skillDir === choice.skillDir && item.commit === commit)) return 'installed';
        return result.skipped.some((item) => item.skillName === choice.skillName && item.reason === 'Already installed (skipped)') ? 'conflict' : 'failed';
      } catch { return 'failed'; }
    } };
  });
}

export function planScopedUninstall(row: ScopedCatalogRow): InstallStep[] {
  return row.entries.map((entry) => {
    const { target } = entry;
    const step = { target, name: row.choice.skillName, key: JSON.stringify([target.machine, row.choice.sourceId, row.choice.skillDir]) };
    const known = match(row, entry);
    if (!known) return { ...step, status: 'unavailable' };
    const badge = known.choice.installed;
    if (!badge?.isInstalled || badge.scope && badge.scope !== skillScopeOf(target)) return { ...step, status: known.exact ? 'installed' : 'unavailable' };
    if (!known.read.writable) return { ...step, status: 'unavailable' };
    const installation = verifiedInstallation(known.choice, target);
    if (!installation) return { ...step, status: 'conflict' };
    return { ...step, status: 'ready', async apply(assertCurrent) {
      try {
        assertCurrent();
        const response = await scopedSkillFetch(target, `${route}/catalog/installed/${encodeURIComponent(known.choice.skillName)}`, {
          method: 'DELETE', query: installation,
          isCurrentVisit: () => { try { assertCurrent(); return true; } catch { return false; } },
        });
        return response.ok ? 'installed' : 'failed';
      } catch { return 'failed'; }
    } };
  });
}

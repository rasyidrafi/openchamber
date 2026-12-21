import { z } from 'zod';
import { locationOf } from '@/lib/locations/location';
import { runtimeFetch } from '@/lib/runtime-fetch';
import type { LibraryTarget } from './library-target';

const path = '/api/config/snippets';
const canonical = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/i);
const list = z.array(z.object({ name: canonical, source: z.enum(['global', 'project']) }));
const fields = z.object({ status: z.literal('ok'), revision: z.string(), name: canonical, content: z.string(), description: z.string(), aliases: z.array(z.string()), metadataWritable: z.boolean(), filePath: z.string() });
const preview = z.object({ text: z.string() });

export type SnippetFields = z.infer<typeof fields>;
export type SnippetFieldPatch = { content?: string; description?: string; aliases?: { add: string[]; remove: string[] } };
export type SnippetFieldRow = { target: LibraryTarget } & (
  | { status: 'ready' | 'readOnly'; data: SnippetFields; scope: 'project' | 'global' }
  | { status: 'missing' | 'unavailable' }
);

export const snippetScopeOf = (target: LibraryTarget) =>
  target.directory !== null && target.directory !== `/nodes/${target.machine}@settings` ? 'project' : 'global';

const routeOf = (target: LibraryTarget, global = false) => {
  const location = locationOf(target.directory);
  if (location.kind === 'space' || (location.kind === 'node' ? location.nodeId !== target.machine : target.machine !== null)) throw new Error('invalid_snippet_target');
  const project = !global && snippetScopeOf(target) === 'project';
  return {
    directory: project ? target.directory : target.machine ? `/nodes/${target.machine}@settings` : null,
    query: { scope: project ? 'project' as const : 'global' as const, projectId: project ? target.projectId : null, directory: project && location.kind === 'local' ? target.directory : null },
  };
};

export async function listEnvironmentSnippets(target: LibraryTarget, signal: AbortSignal) {
  const response = await runtimeFetch(path, { ...routeOf(target), cache: 'no-store', signal });
  if (!response.ok) throw new Error('snippet_list_failed');
  return list.parse(await response.json());
}

export async function readEnvironmentSnippet(target: LibraryTarget, name: string, signal?: AbortSignal): Promise<SnippetFieldRow> {
  try {
    const url = `${path}/${encodeURIComponent(canonical.parse(name))}/fields`;
    const route = routeOf(target);
    const read = async (global: boolean) => {
      const response = await runtimeFetch(url, { ...routeOf(target, global), cache: 'no-store', signal });
      const value: unknown = await response.json();
      if (response.ok) return fields.parse(value);
      if (response.status === 404 && z.object({ code: z.literal('snippet_missing') }).safeParse(value).success) return null;
      throw new Error('snippet_read_failed');
    };
    const data = await read(false);
    if (data) return { target, status: 'ready', data, scope: route.query.scope };
    if (route.query.scope === 'project') {
      const inherited = await read(true);
      if (inherited) return { target, status: 'readOnly', data: inherited, scope: 'global' };
    }
    return { target, status: 'missing' };
  } catch {
    return { target, status: 'unavailable' };
  }
}

export async function saveEnvironmentSnippet(row: Extract<SnippetFieldRow, { data: SnippetFields }>, edit: SnippetFieldPatch, assertCurrent: () => void) {
  if (row.status !== 'ready') throw new Error('snippet_read_only');
  assertCurrent();
  const response = await runtimeFetch(`${path}/${encodeURIComponent(row.data.name)}/fields`, {
    ...routeOf(row.target), method: 'PUT', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
    body: JSON.stringify({ expectedRevision: row.data.revision, ...edit }),
    isCurrentVisit: () => { try { assertCurrent(); return true; } catch { return false; } },
  });
  if (!response.ok) throw new Error('snippet_save_failed');
  return fields.parse(await response.json());
}

export async function previewLocalSnippet(content: string, target: LibraryTarget | undefined, signal: AbortSignal) {
  const directory = target?.machine === null ? target.directory : null;
  const response = await runtimeFetch(`${path}/expand`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    query: { directory }, body: JSON.stringify({ content }), signal });
  if (!response.ok) throw new Error('snippet_preview_failed');
  return preview.parse(await response.json()).text;
}

export function aliasesAcross(rows: readonly SnippetFieldRow[]) {
  const aliases = new Map<string, { alias: string; count: number }>();
  for (const row of rows) {
    if (!('data' in row)) continue;
    const unique = new Map(row.data.aliases.map((alias) => [alias.toLowerCase(), alias]));
    for (const [key, alias] of unique) {
      const entry = aliases.get(key);
      if (entry) entry.count += 1;
      else aliases.set(key, { alias, count: 1 });
    }
  }
  return aliases;
}

import { z } from 'zod';
import { locationOf } from '@/lib/locations/location';
import { runtimeFetch, type RuntimeFetchOptions } from '@/lib/runtime-fetch';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import type { LibraryTarget } from './library-target';
import type { LibraryTextAdapter } from './library-bulk-text';

const scope = z.enum(['user', 'project']);
const source = z.enum(['opencode', 'agents', 'claude']);
const skillRow = z.object({ name: z.string().min(1), path: z.string(), scope, source });
const skillsList = z.object({ skills: z.array(skillRow), openCodeSkillsUnavailable: z.boolean().optional() });
const detail = z.object({ sources: z.object({ md: skillRow.omit({ name: true }).extend({ exists: z.literal(true), instructions: z.string() }) }) });
const baselineSchema = skillRow.extend({ instructions: z.string(), machine: z.string().nullable(), directory: z.string().nullable(), projectId: z.string().nullable() });

export const skillScopeOf = (target: LibraryTarget) => !target.directory || target.directory.endsWith('@settings') ? 'user' : 'project';
const skillId = ({ name, source }: z.infer<typeof skillRow>) => JSON.stringify([name, source]);
const isSkillFile = (path: string) => /^(?:[/\\]|[A-Za-z]:[/\\])/.test(path) && /[/\\]SKILL\.md$/.test(path);

export function scopedSkillFetch(target: LibraryTarget, route: string, options: Omit<RuntimeFetchOptions, 'query'> & { query?: Record<string, string> } = {}): Promise<Response> {
  const location = locationOf(target.directory);
  const machineMatches = target.machine === null ? location.kind === 'local' : location.kind === 'node' && location.nodeId === target.machine;
  const scope = skillScopeOf(target);
  if (!machineMatches || (target.projectId !== null && scope !== 'project')) {
    return Promise.reject(new Error('Invalid skill request scope'));
  }
  const query = { ...options.query };
  if (scope === 'user') query.machineOnly = '1';
  else {
    if (target.projectId !== null) query.projectId = target.projectId;
    if (location.kind === 'local' && target.directory !== null) query.directory = target.directory;
  }
  return runtimeFetch(route, {
    ...options,
    isCurrentVisit: options.isCurrentVisit ?? captureRuntimeInstance(),
    directory: target.directory,
    query,
  });
}

export async function readScopedSkillRows(target: LibraryTarget, signal?: AbortSignal) {
  const response = await scopedSkillFetch(target, '/api/config/skills', { signal });
  if (!response.ok) throw new Error('Could not read skill installations');
  const list = skillsList.parse(await response.json());
  if (list.openCodeSkillsUnavailable) throw new Error('Skill installations are incomplete');
  return list.skills.filter((row) => row.scope === skillScopeOf(target));
}

const detailRoute = (name: string) => `/api/config/skills/${encodeURIComponent(name)}`;

export const skillAdapter: LibraryTextAdapter = {
  async list(target) {
    const rows = (await readScopedSkillRows(target)).filter((row) => isSkillFile(row.path));
    const choices = new Map<string, string | null>();
    for (const row of rows) {
      const id = skillId(row);
      choices.set(id, choices.has(id) ? null : row.name);
    }
    return Array.from(choices).flatMap(([id, label]) => label === null ? [] : [{ id, label }]);
  },
  async read(target, id) {
    const matches = (await readScopedSkillRows(target)).filter((row) => skillId(row) === id && isSkillFile(row.path));
    const row = matches[0];
    if (!row || matches.length !== 1) throw new Error('No exact skill installation matches');
    const response = await scopedSkillFetch(target, detailRoute(row.name));
    if (!response.ok) throw new Error('Could not read the selected skill');
    const { sources: { md } } = detail.parse(await response.json());
    if (md.path !== row.path || md.scope !== row.scope || md.source !== row.source) throw new Error('Skill installation changed');
    const baseline = { ...row, instructions: md.instructions, machine: target.machine, directory: target.directory, projectId: target.projectId };
    return { text: md.instructions, baseline };
  },
  async write(target, id, baseline, text) {
    const initial = baselineSchema.parse(baseline);
    if (skillId(initial) !== id || initial.scope !== skillScopeOf(target) || !isSkillFile(initial.path)
      || initial.machine !== target.machine || initial.directory !== target.directory || initial.projectId !== target.projectId) {
      throw new Error('Skill edit no longer matches its target');
    }
    const response = await scopedSkillFetch(target, `${detailRoute(initial.name)}/instructions`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: initial.scope, targetPath: initial.path, expectedInstructions: initial.instructions, instructions: text }),
    });
    if (!response.ok) throw new Error('Could not update the selected skill');
  },
};

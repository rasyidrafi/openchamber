import { z } from 'zod';
import { locationOf } from '@/lib/locations/location';
import { runtimeFetch, type RuntimeFetchOptions } from '@/lib/runtime-fetch';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import type { LibraryTarget } from './library-target';
import type { LibraryTextAdapter } from './library-bulk-text';
import { opencodeClient } from '@/lib/opencode/client';
import { getSkillSwitchState, skillIdFromPath } from '@/stores/skillSwitch';
import { supportsMcpSkillsFlag } from '@/lib/opencode/mcp-flags';
import type { IntegrationPolicy } from '@/lib/opencode/projection';

const scope = z.enum(['user', 'project']);
const source = z.enum(['opencode', 'agents', 'claude']);
const skillRow = z.object({ name: z.string().min(1), id: z.string().optional(), description: z.string().optional(), renamable: z.boolean().optional(), path: z.string(), scope, source });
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
  return (await listSkillRows(target, signal)).filter((row) => row.scope === skillScopeOf(target));
}

export async function listSkillRows(target: LibraryTarget, signal?: AbortSignal) {
  const response = await scopedSkillFetch(target, '/api/config/skills', { signal });
  if (!response.ok) throw new Error('Could not read skill installations');
  const list = skillsList.parse(await response.json());
  if (list.openCodeSkillsUnavailable) throw new Error('Skill installations are incomplete');
  return list.skills;
}

const detailRoute = (name: string) => `/api/config/skills/${encodeURIComponent(name)}`;

const fields = detail.shape.sources.shape.md.extend({
  description: z.string(), disableModelInvocation: z.boolean(), supportingFiles: z.array(z.object({ path: z.string() })).default([]),
});

const scopedSwitchRoute = '/api/config/skill-switch/scoped';
export type ScopedSkill = z.infer<typeof fields> & { id: string; readOnly: boolean; policy: { enabled: boolean; switchable: boolean; rule: IntegrationPolicy | null; outsideScope?: boolean } | null };

export async function readScopedSkill(target: LibraryTarget, name: string, signal?: AbortSignal): Promise<ScopedSkill | null> {
  const rows = (await listSkillRows(target, signal)).filter((row) => row.name === name);
  const matchingScope = rows.filter((row) => row.scope === skillScopeOf(target));
  const matches = matchingScope.length ? matchingScope : rows;
  if (!matches.length) return null;
  if (matches.length !== 1) throw new Error('Ambiguous skill installation');
  const [row] = matches;
  const [response, policies] = await Promise.all([
    scopedSkillFetch(target, detailRoute(name), { signal }),
    opencodeClient.getIntegrationPolicies(target.directory).catch(() => null),
  ]);
  if (!response.ok) throw new Error('Could not read skill');
  const parsed = z.object({ sources: z.object({ md: fields }) }).parse(await response.json()).sources.md;
  if (parsed.path !== row.path || parsed.scope !== row.scope || parsed.source !== row.source) throw new Error('Skill installation changed');
  const id = row.id ?? skillIdFromPath(row.path, row.name);
  const readOnly = row.renamable !== true || !isSkillFile(row.path) || row.scope !== skillScopeOf(target);
  let policy: ScopedSkill['policy'] = policies && getSkillSwitchState(policies, id);
  if (!readOnly && policy?.switchable && !policy.enabled) {
    const check = await scopedSkillFetch(target, scopedSwitchRoute, {
      method: 'PUT', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, scope: row.scope, enabled: true, validateOnly: true, expectedDenyPath: policy.rule?.path }),
    }).catch(() => null);
    if (!check?.ok) policy = { ...policy, switchable: false, outsideScope: check?.status === 409 };
  }
  return { ...parsed, id, readOnly, policy };
}

export type ScopedSkillUse = 'auto' | 'manual' | 'off';
export function effectiveSkillUse(skill: ScopedSkill): ScopedSkillUse | undefined {
  return skill.policy ? !skill.policy.enabled ? 'off' : skill.disableModelInvocation ? 'manual' : 'auto' : undefined;
}

export type ScopedSkillEdit = { field: 'description' | 'instructions'; value: string } | { field: 'use'; value: ScopedSkillUse };

export async function writeScopedSkill(target: LibraryTarget, name: string, baseline: ScopedSkill, edit: ScopedSkillEdit, assertCurrent: () => void, onManualSaved: (value: boolean) => void) {
  assertCurrent();
  const current = await readScopedSkill(target, name);
  assertCurrent();
  if (!current || current.readOnly || baseline.readOnly || current.path !== baseline.path || current.id !== baseline.id || current.source !== baseline.source) {
    throw new Error('Skill installation changed');
  }
  const request = async (route: string, method: 'PATCH' | 'PUT', body: object, query?: Record<string, string>) => {
    assertCurrent();
    const response = await scopedSkillFetch(target, route, { method, query, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error('Could not save skill');
  };
  const patch = (body: object) => request(`${detailRoute(name)}/instructions`, 'PATCH', { scope: baseline.scope, targetPath: baseline.path, ...body });
  if (edit.field !== 'use') {
    if (current[edit.field] === edit.value) return;
    if (current[edit.field] !== baseline[edit.field]) throw new Error('Skill field changed');
    await patch(edit.field === 'instructions'
      ? { expectedInstructions: baseline.instructions, instructions: edit.value }
      : { field: 'description', expected: baseline.description, value: edit.value });
    return;
  }
  if (effectiveSkillUse(current) === edit.value) return;
  if (!current.policy?.switchable || !baseline.policy?.switchable ||
    JSON.stringify(current.policy) !== JSON.stringify(baseline.policy) || current.disableModelInvocation !== baseline.disableModelInvocation) {
    throw new Error('Skill policy changed');
  }
  const enabled = edit.value !== 'off';
  const changePermission = (validateOnly = false) => request(scopedSwitchRoute, 'PUT', {
    id: current.id, enabled, scope: current.scope, validateOnly,
    expectedDenyPath: current.policy?.enabled ? undefined : current.policy?.rule?.path ?? undefined,
  });
  const changesInvocation = enabled && current.disableModelInvocation !== (edit.value === 'manual');
  const changesPermission = current.policy.enabled !== enabled;
  if (changesInvocation && changesPermission) await changePermission(true);
  if (changesInvocation) {
    const value = edit.value === 'manual';
    await patch({ field: 'manual', expected: current.disableModelInvocation, value });
    onManualSaved(value);
  }
  if (changesPermission) await changePermission();
}

export async function readScopedSupportingFile(target: LibraryTarget, name: string, skill: ScopedSkill, path: string, signal?: AbortSignal) {
  const response = await scopedSkillFetch(target, `${detailRoute(name)}/files/${encodeURIComponent(path)}`, { signal, query: { targetPath: skill.path } });
  if (!response.ok) throw new Error('Could not read supporting file');
  return z.object({ content: z.string() }).parse(await response.json()).content;
}

export async function writeScopedSupportingFile(target: LibraryTarget, name: string, baseline: ScopedSkill, path: string, expected: string, value: string, assertCurrent: () => void) {
  assertCurrent();
  const skill = await readScopedSkill(target, name);
  if (!skill || skill.readOnly || baseline.readOnly || skill.path !== baseline.path || skill.scope !== baseline.scope || skill.source !== baseline.source ||
    !skill.supportingFiles.some((file) => file.path === path)) throw new Error('Supporting file changed');
  assertCurrent();
  const response = await scopedSkillFetch(target, `${detailRoute(name)}/instructions`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ field: 'supporting', path, expected, value, scope: skill.scope, targetPath: skill.path }),
  });
  if (!response.ok) throw new Error('Could not update supporting file');
}

export async function readScopedMcpSkills(target: LibraryTarget, signal?: AbortSignal) {
  if (skillScopeOf(target) !== 'user' || !await supportsMcpSkillsFlag(target.directory)) return null;
  const response = await scopedSkillFetch(target, '/api/config/skill-mcp', { signal });
  if (!response.ok) throw new Error('Could not read MCP skills setting');
  return z.object({ enabled: z.boolean() }).parse(await response.json()).enabled;
}

export async function writeScopedMcpSkills(target: LibraryTarget, expected: boolean, enabled: boolean, assertCurrent: () => void) {
  assertCurrent();
  const current = await readScopedMcpSkills(target);
  if (current === enabled) return;
  if (current !== expected) throw new Error('MCP skills setting changed');
  assertCurrent();
  const response = await scopedSkillFetch(target, '/api/config/skill-mcp', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled, expected }),
  });
  if (!response.ok) throw new Error('Could not update MCP skills setting');
}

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

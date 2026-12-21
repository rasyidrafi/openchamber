import { z } from 'zod';
import { locationOf } from '@/lib/locations/location';
import { getMagicPromptDefinition, type MagicPromptId } from '@/lib/magicPrompts';
import { normalizePath } from '@/lib/pathNormalization';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import type { LibraryTextAdapter } from './library-bulk-text';
import type { LibraryTarget } from './library-target';

const promptIds = [
  'git.commit.generate.visible', 'git.commit.generate.instructions', 'git.pr.generate.visible', 'git.pr.generate.instructions',
  'walkthrough.instructions', 'git.conflict.resolve.visible', 'git.conflict.resolve.instructions',
  'git.integrate.cherrypick.resolve.visible', 'git.integrate.cherrypick.resolve.instructions',
  'plan.todo.visible', 'plan.todo.instructions', 'plan.improve.visible', 'plan.improve.instructions',
  'plan.implement.visible', 'plan.implement.instructions', 'session.summary.visible', 'session.summary.instructions',
  'session.review.visible', 'session.review.instructions', 'session.reviewHandoff.visible', 'session.reviewHandoff.instructions',
  'session.reviewSession.visible', 'session.reviewSessionWithoutHandoff.visible',
  'session.reviewFeedbackToImplementer.visible', 'session.implementationResponseToReviewer.visible',
  'session.plan.visible', 'session.plan.instructions', 'session.craftGoal.visible', 'session.craftGoal.instructions',
  'session.scheduleTask.visible', 'session.scheduleTask.instructions', 'session.catchup.visible', 'session.catchup.instructions',
  'session.debug.visible', 'session.debug.instructions', 'session.weigh.visible', 'session.weigh.instructions',
  'session.explore.visible', 'session.explore.instructions', 'session.fusion.visible', 'session.fusion.instructions',
  'session.fusion.codeInstructions', 'memory.tidy.visible', 'memory.tidy.instructions', 'memory.toDocs.visible', 'memory.toDocs.instructions',
] as const satisfies readonly MagicPromptId[];
const list = promptIds.map((id) => ({ id, label: getMagicPromptDefinition(id).title }));
const overrideMap = z.record(z.string(), z.string());
const scope = z.discriminatedUnion('status', [
  z.object({ status: z.enum(['ok', 'missing']), overrides: overrideMap }),
  z.object({ status: z.literal('invalid') }),
]);
const globalView = z.object({ version: z.literal(1), overrides: overrideMap });
const projectView = z.object({ version: z.literal(1), project: z.object({ id: z.string(), path: z.string() }),
  scopes: z.object({ global: scope, project: scope }) });
const path = '/api/magic-prompts';
const isProject = (target: LibraryTarget) => target.directory !== null && target.directory !== `/nodes/${target.machine}@settings`;
const queryOf = (target: LibraryTarget) => ({
  scope: isProject(target) ? 'project' : 'global', projectId: target.projectId,
  directory: locationOf(target.directory).kind === 'local' ? target.directory : null,
});
const baselines = new WeakMap<object, {
  key: string; isCurrentVisit: () => boolean; expectedText: string | null; expectedEffectiveText?: string | null; projectPath?: string; projectId?: string;
}>();

const targetKey = (target: LibraryTarget, id: string) => {
  const location = locationOf(target.directory);
  if (location.kind === 'space' || (location.kind === 'node' ? location.nodeId !== target.machine : target.machine !== null)
    || (target.projectId !== null && !isProject(target))) {
    throw new Error('invalid_target');
  }
  return JSON.stringify([target.machine, target.directory, target.projectId, id]);
};
const ownText = (map: Record<string, string>, id: string) => Object.hasOwn(map, id) ? map[id] ?? null : null;
const effectiveText = (map: Record<string, string>, id: string) => {
  const explicit = ownText(map, id);
  if (explicit !== null) return explicit;
  const legacy = /^(git\.(?:commit|pr)\.generate)\.(visible|instructions)$/.exec(id);
  if (!legacy?.[1]) return null;
  const combined = ownText(map, legacy[1]);
  if (combined === null) return null;
  const [visible, ...instructions] = combined.split('\n');
  return (legacy[2] === 'visible' ? visible?.trim() : instructions.join('\n').trim()) || null;
};

async function updatePrompt(target: LibraryTarget, id: string, baseline: unknown, change: { text: string } | { reset: true }) {
  const current = typeof baseline === 'object' && baseline !== null ? baselines.get(baseline) : undefined;
  if (!current || current.key !== targetKey(target, id) || !current.isCurrentVisit()) throw new Error('stale_baseline');
  const inherited = 'text' in change && current.expectedEffectiveText !== undefined;
  const response = await runtimeFetch(`${path}/${encodeURIComponent(id)}/${inherited ? 'inherited-text' : 'text'}`, {
    method: 'PUT', directory: target.directory, query: { ...queryOf(target), projectId: current.projectId ?? target.projectId },
    headers: { 'Content-Type': 'application/json' }, cache: 'no-store', isCurrentVisit: current.isCurrentVisit,
    body: JSON.stringify(inherited
      ? { ...change, expectedEffectiveText: current.expectedEffectiveText, projectPath: current.projectPath }
      : { ...change, expectedText: current.expectedText, projectPath: current.projectPath }),
  });
  if (!response.ok || !current.isCurrentVisit()) throw new Error(`prompt_write_${response.status}`);
  (isProject(target) ? projectView : globalView).parse(await response.json());
}

async function readPromptPayload(target: LibraryTarget, id: string, isCurrentVisit: () => boolean): Promise<unknown> {
  const response = await runtimeFetch(`${path}/${encodeURIComponent(id)}/text`, { directory: target.directory, query: queryOf(target), cache: 'no-store', isCurrentVisit });
  if (!response.ok || !isCurrentVisit()) throw new Error(`prompt_read_${response.status}`);
  return response.json();
}

function readProjectPayload(payload: unknown, target: LibraryTarget) {
  const { project, scopes } = projectView.parse(payload);
  if ((target.projectId !== null && project.id !== target.projectId) || normalizePath(project.path) !== normalizePath(locationOf(target.directory).path)) {
    throw new Error('project_changed');
  }
  if (scopes.project.status === 'invalid') throw new Error('project_prompts_invalid');
  return { project, globalScope: scopes.global, overrides: scopes.project.overrides };
}

export async function preparePromptScopeReset(target: LibraryTarget, assertCurrent: () => void) {
  targetKey(target, 'scope/reset');
  assertCurrent();
  const isCurrentVisit = captureRuntimeInstance();
  const payload = await readPromptPayload(target, 'git.commit.generate.visible', isCurrentVisit);
  const view = isProject(target) ? readProjectPayload(payload, target) : { overrides: globalView.parse(payload).overrides, project: null };
  const apply = async () => {
    assertCurrent();
    const response = await runtimeFetch(`${path}/scope/reset`, {
      method: 'PUT', directory: target.directory, query: { ...queryOf(target), projectId: view.project?.id ?? target.projectId },
      headers: { 'Content-Type': 'application/json' }, cache: 'no-store', isCurrentVisit,
      body: JSON.stringify({ expectedOverrides: view.overrides, projectPath: view.project?.path }),
    });
    if (!response.ok || !isCurrentVisit()) throw new Error(`prompt_reset_${response.status}`);
    (isProject(target) ? projectView : globalView).parse(await response.json());
  };
  return { overrides: view.overrides, apply };
}

export const promptAdapter: LibraryTextAdapter = {
  list: async () => list,
  async read(target, id) {
    const key = targetKey(target, id);
    const definition = list.find((item) => item.id === id);
    if (!definition) throw new Error('invalid_prompt');
    const fallback = getMagicPromptDefinition(definition.id).template;
    const isCurrentVisit = captureRuntimeInstance();
    const payload = await readPromptPayload(target, id, isCurrentVisit);
    const baseline = {};
    if (isProject(target)) {
      const { project, globalScope, overrides } = readProjectPayload(payload, target);
      const expectedText = ownText(overrides, id);
      const text = effectiveText(overrides, id);
      if (text === null && globalScope.status === 'invalid') throw new Error('global_prompts_invalid');
      const global = globalScope.status === 'invalid' ? null : effectiveText(globalScope.overrides, id);
      baselines.set(baseline, { key, isCurrentVisit, expectedText, ...(expectedText === null ? { expectedEffectiveText: text ?? global } : {}),
        projectPath: project.path, projectId: project.id });
      return { text: text ?? global ?? fallback, baseline, canReset: expectedText !== null, source: text !== null ? 'project' : global !== null ? 'environment' : 'default' };
    }
    const { overrides } = globalView.parse(payload);
    const expectedText = ownText(overrides, id);
    baselines.set(baseline, { key, isCurrentVisit, expectedText });
    const text = effectiveText(overrides, id);
    return { text: text ?? fallback, baseline, canReset: expectedText !== null, source: text !== null ? 'environment' : 'default' };
  },
  write: (target, id, baseline, text) => updatePrompt(target, id, baseline, { text }),
  reset: (target, id, baseline) => updatePrompt(target, id, baseline, { reset: true }),
};

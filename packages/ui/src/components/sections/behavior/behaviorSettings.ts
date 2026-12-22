import { z } from 'zod';
import { remoteDirectoryHeaders } from '@/lib/locations/location';
import { updateDesktopSettings } from '@/lib/persistence';
import { isResponseStylePreset, loadResponseStyleSettings, type ResponseStylePreset } from '@/lib/responseStyle';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { resolveBehaviorPrompt } from './behaviorPrompt';

export type ResponseStyleValue = ResponseStylePreset | 'custom';
export type BehaviorSettingsState = {
  prompt: string;
  responseStyleEnabled: boolean;
  responseStylePreset: ResponseStyleValue;
  responseStyleCustomInstructions: string;
};

export const agentsMdResponseSchema = z.object({
  content: z.string(), exists: z.boolean(), path: z.string().min(1).optional(),
});

export const normalizeAgentsMdContent = (content: string) =>
  content.length > 0 && !content.endsWith('\n') ? `${content}\n` : content;

export async function readBehavior(directory: string | null, signal: AbortSignal) {
  const [style, response] = await Promise.all([
    loadResponseStyleSettings(directory, signal),
    runtimeFetch('/api/behavior/agents-md', { headers: { ...remoteDirectoryHeaders(directory), Accept: 'application/json' }, signal }),
  ]);
  if (!response.ok || !style) throw new Error('Could not read behavior settings.');
  const file = agentsMdResponseSchema.parse(await response.json());
  const preset = style.responseStylePreset;
  const values: BehaviorSettingsState = {
    prompt: resolveBehaviorPrompt(file.exists ? { kind: 'file', content: file.content } : { kind: 'missing' }, style.globalBehaviorPrompt),
    responseStyleEnabled: style.responseStyleEnabled === true,
    responseStylePreset: preset === 'custom' || isResponseStylePreset(preset) ? preset : 'concise',
    responseStyleCustomInstructions: style.responseStyleCustomInstructions ?? '',
  };
  return { directory, values, disk: file.exists ? file.content : null, path: file.path ?? 'AGENTS.md' };
}

export async function writeBehaviorSettings(directory: string | null, changes: Partial<Omit<BehaviorSettingsState, 'prompt'> & { globalBehaviorPrompt: string }>) {
  const headers = remoteDirectoryHeaders(directory);
  return headers
    ? runtimeFetch('/api/behavior/settings', { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(changes) })
    : updateDesktopSettings(changes);
}

export type BehaviorRow = Awaited<ReturnType<typeof readBehavior>> & { id: string; name: string };

export async function applyBehaviorEdit(row: BehaviorRow, edit: Partial<BehaviorSettingsState>, active: () => boolean) {
  const { prompt: content, ...style } = edit;
  for (const key of ['responseStyleEnabled', 'responseStylePreset', 'responseStyleCustomInstructions'] as const) {
    if (style[key] === row.values[key]) delete style[key];
  }
  const changes = content !== undefined && content !== row.values.prompt ? { ...style, globalBehaviorPrompt: content } : style;
  if (!Object.keys(changes).length) return { row, status: 'saved' } as const;
  let next = row;
  try {
    if (!active()) return { row, status: 'failed' } as const;
    if ('globalBehaviorPrompt' in changes && changes.globalBehaviorPrompt !== row.disk) {
      const response = await runtimeFetch('/api/behavior/agents-md', {
        method: 'PUT', headers: { ...remoteDirectoryHeaders(row.directory), 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, expectedContent: row.disk }),
      });
      if (response.status === 409) return { row, status: 'conflict' } as const;
      if (!response.ok) return { row, status: 'failed' } as const;
      next = { ...row, disk: changes.globalBehaviorPrompt };
    }
    if (active() && (await writeBehaviorSettings(row.directory, changes)).ok) {
      return { row: { ...next, values: { ...row.values, ...style, prompt: content ?? row.values.prompt } }, status: 'saved' } as const;
    }
  } catch {
    return { row: next, status: 'failed' } as const;
  }
  return { row: next, status: 'failed' } as const;
}

import { z } from 'zod';
import { runtimeFetch, type RuntimeFetchOptions } from '@/lib/runtime-fetch';
import { captureRuntimeCleanup, type RuntimeCleanup } from '@/lib/runtime-cleanup';
import { captureRuntimeInstance, getRuntimeKey } from '@/lib/runtime-switch';
import { voiceCallEventSchema, voiceCallTransportSchema, type VoiceCallEvent, type VoiceCallGateway } from './call';
import type { VoiceTranscriptItem } from './callTranscript';
import { routesToUpstream } from '@/lib/locations/location';

const configSchema = z.object({
  enabled: z.boolean(), baseUrl: z.string(), model: z.string(), voice: z.string(),
  hasApiKey: z.boolean(), configured: z.boolean(), canConfigure: z.boolean(), transport: voiceCallTransportSchema,
});
export type VoiceCallConfig = z.infer<typeof configSchema>;
type VoiceCallConfigUpdate = Pick<VoiceCallConfig, 'enabled' | 'baseUrl' | 'model' | 'voice'> & { apiKey?: string };
type VoiceCallRequestBody = VoiceCallConfigUpdate | { sessionId: string; directory: string; items: VoiceTranscriptItem[] }
  | { sdp: string; instructions: string } | { events: VoiceCallEvent[] };

const historyItemSchema = z.object({
  id: z.string(), callId: z.string(), role: z.enum(['user', 'assistant']), text: z.string(), createdAt: z.number(),
});
const historySchema = z.object({ items: z.array(z.unknown()) });
const answerSchema = z.object({ callId: z.string(), sdp: z.string(), transport: voiceCallTransportSchema });
const eventsSchema = z.object({ events: z.array(voiceCallEventSchema), cursor: z.int() });
const okSchema = z.object({ ok: z.literal(true) });
const errorSchema = z.object({ error: z.string() });

async function request<S extends z.ZodType>(path: string, schema: S, init?: RuntimeFetchOptions, invalid = 'Invalid voice call response'): Promise<z.output<S>> {
  const response = await runtimeFetch(`/api/voice-call${path}`, init);
  const value: unknown = await response.json();
  if (!response.ok) {
    const error = errorSchema.safeParse(value);
    throw new Error(error.success ? error.data.error : `Voice call request failed (${response.status})`);
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(invalid);
  return parsed.data;
}

const json = (method: 'PUT' | 'POST', value: VoiceCallRequestBody): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(value),
});

export async function getVoiceCallConfig(): Promise<VoiceCallConfig> {
  return request('/config', configSchema, undefined, 'Invalid voice call configuration');
}

export async function saveVoiceCallConfig(config: VoiceCallConfigUpdate): Promise<VoiceCallConfig> {
  return request('/config', configSchema, json('PUT', config), 'Invalid voice call configuration');
}

export async function getVoiceCallHistory(sessionId: string, directory: string): Promise<VoiceTranscriptItem[]> {
  if (!directory || !routesToUpstream(directory, 'host')) throw new Error('Voice calls are unavailable for this session');
  const query = new URLSearchParams({ sessionId, directory });
  const value = await request(`/history?${query}`, historySchema, undefined, 'Invalid voice call history');
  return value.items.map((item) => {
    const parsed = historyItemSchema.safeParse(item);
    if (!parsed.success) throw new Error('Invalid voice call history item');
    return parsed.data;
  });
}

export async function saveVoiceCallHistory(sessionId: string, directory: string, items: VoiceTranscriptItem[]): Promise<void> {
  if (!directory || !routesToUpstream(directory, 'host')) throw new Error('Voice calls are unavailable for this session');
  await request('/history', okSchema, json('POST', { sessionId, directory, items }), 'Voice call history was not saved');
}

const ignoredResponse = z.unknown().transform(() => undefined);

export function createVoiceCallGateway(): VoiceCallGateway {
  const runtimeKey = getRuntimeKey();
  const isCurrentVisit = captureRuntimeInstance();
  let cleanup: RuntimeCleanup | undefined;

  return {
    async start(sdp, instructions) {
      cleanup = await captureRuntimeCleanup(runtimeKey);
      return request('/calls', answerSchema, { ...json('POST', { sdp, instructions }), isCurrentVisit }, 'Invalid voice call answer');
    },
    async end(callId) {
      if (!cleanup) throw new Error('Voice call cleanup was not prepared');
      await cleanup(async (owner) => {
        const response = await owner.fetch(`/api/voice-call/calls/${encodeURIComponent(callId)}/hangup`, { method: 'POST', redirect: 'error' });
        if (!response.ok && response.status !== 404) throw new Error(`Voice call hangup failed (${response.status})`);
      });
    },
    async readEvents(callId, cursor, signal) {
      const value = await request(`/calls/${encodeURIComponent(callId)}/events?after=${cursor}`, eventsSchema, { signal, isCurrentVisit }, 'Invalid voice call events');
      if (value.cursor < cursor) throw new Error('Invalid voice call events');
      return value;
    },
    async sendEvents(callId, events) {
      await request(`/calls/${encodeURIComponent(callId)}/events`, ignoredResponse, { ...json('POST', { events }), isCurrentVisit });
    },
  };
}

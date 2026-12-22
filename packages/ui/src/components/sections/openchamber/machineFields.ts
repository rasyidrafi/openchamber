import { z } from 'zod';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { invalidateSettingsCache, syncDesktopSettings } from '@/lib/persistence';
import { opencodeClient } from '@/lib/opencode/client';
import { fetchRoutingState, saveRoutingConfig, saveClassifierSource, type RoutingState } from '@/lib/routing/routingApi';
import { routingStoreForMachine, useRoutingStore } from '@/stores/useRoutingStore';
import { sessionWarmingSnapshotSchema, useSessionWarmingStore } from '@/stores/useSessionWarmingStore';
import { useConfigStore } from '@/stores/useConfigStore';

export type Area = 'general' | 'sessions' | 'context' | 'chat' | 'voice' | 'connections' | 'routing';
export type Value = string | boolean | number;
export type Destination = { id: string; name: string; directory?: string };
export type MachineRow = Destination & { fields: Record<string, Value>; locked: boolean; routing?: RoutingState };
const snapshot = z.object({ area: z.string(), fields: z.record(z.string(), z.union([z.string(), z.boolean(), z.number()])), locked: z.boolean() });
const required = { general: 'terminalShell', sessions: 'defaultModel', chat: 'messageSearchEnabled', voice: 'sttProvider', connections: 'sttServerUrl' };

async function fieldsResponse(response: Response, area: keyof typeof required, target: Destination): Promise<MachineRow> {
  if (!response.ok) throw new Error(`Settings HTTP ${response.status}`);
  const data = snapshot.parse(await response.json());
  if (data.area !== area || !Object.hasOwn(data.fields, required[area])) throw new Error('Unsupported machine settings');
  return { ...target, fields: data.fields, locked: data.locked };
}

function routingRow(target: Destination, routing: RoutingState): MachineRow {
  const config = routing.config;
  if (!config || !routing.available) throw new Error('Routing unavailable');
  const fallback = config.fallback;
  return { ...target, routing, locked: false, fields: {
    enabled: config.enabled, preserveCache: config.preserveCache ?? false,
    fallback: fallback ? `${fallback.model.providerID}/${fallback.model.modelID}` : '',
    variant: fallback?.variant ?? '', classifier: routing.classifier?.selected ?? '',
  } };
}

export async function readMachineFields(area: Area, target: Destination, signal: AbortSignal): Promise<MachineRow> {
  const { directory } = target;
  if (area === 'routing') return routingRow(target, await fetchRoutingState(directory));
  if (area === 'context') {
    const [config, response] = await Promise.all([
      opencodeClient.getConfig(directory ?? null), runtimeFetch('/api/session-warming', { directory, signal }),
    ]);
    if (!response.ok) throw new Error('Warming unavailable');
    const warming = sessionWarmingSnapshotSchema.parse(await response.json());
    const duration = config.warming && config.warming !== true && config.warming.duration;
    return { ...target, locked: false, fields: {
      mode: config.warming ? 'all' : warming.enabled ? 'session' : 'off',
      minutes: config.warming ? (duration ? durationMinutes(duration) : 30) : warming.minutes,
      auto: config.compaction?.auto !== false, background: config.compaction?.background !== false,
      keepTokens: String(config.compaction?.keep?.tokens ?? ''), buffer: String(config.compaction?.buffer ?? ''),
    } };
  }
  return fieldsResponse(await runtimeFetch(`/api/config/machine-fields/${area}`, { directory, signal, cache: 'no-store' }), area, target);
}

function durationMinutes(duration: string) {
  const match = /^(\d+(?:\.\d+)?)\s*(ms|millis|milliseconds|s|second|seconds|m|minute|minutes|h|hour|hours)$/i.exec(duration.trim());
  if (!match) return duration;
  const unit = match[2].toLowerCase();
  return Math.round(Number(match[1]) * (unit.startsWith('h') ? 60 : unit.startsWith('s') ? 1 / 60 : unit === 'ms' || unit.startsWith('milli') ? 1 / 60000 : 1));
}

async function saveAutomatic(row: MachineRow, field: string, value: Value, active: () => boolean) {
  const { directory } = row;
  const latest = await fetchRoutingState(directory);
  if (!active() || !latest.config || routingRow(row, latest).fields[field] !== row.fields[field]) throw new Error('Routing changed');
  const config = latest.config;
  let state: RoutingState;
  if (field === 'classifier') {
    const source = latest.classifier?.sources.find(item => item.id === value && item.usable);
    if (!source || latest.enterpriseMode) throw new Error('Classifier unavailable');
    state = await saveClassifierSource(source.id, directory);
  } else {
    if (field === 'fallback') {
      const model = z.string().parse(value);
      const split = model.indexOf('/');
      config.fallback = split > 0 ? { model: { providerID: model.slice(0, split), modelID: model.slice(split + 1) }, variant: null } : null;
    } else if (field === 'variant' && config.fallback) config.fallback.variant = z.string().parse(value) || null;
    else if (field === 'enabled' || field === 'preserveCache') config[field] = z.boolean().parse(value);
    else throw new Error('Invalid routing change');
    state = await saveRoutingConfig(config, directory);
  }
  const saved = routingRow(row, state);
  if (active()) (directory ? routingStoreForMachine(row.id) : useRoutingStore).getState().applyState(state);
  return saved;
}

export async function saveMachineField(area: Area, row: MachineRow, field: string, value: Value, active: () => boolean): Promise<MachineRow> {
  if (!active() || row.locked || !Object.hasOwn(row.fields, field)) throw new Error('Settings target unavailable');
  if (row.fields[field] === value) return row;
  if (area === 'routing') return saveAutomatic(row, field, value, active);
  const { directory } = row;
  const put = (path: string, body: Record<string, Value | null>) => runtimeFetch(path, {
    directory, method: 'PUT', isCurrentVisit: active, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (area === 'context') {
    const warming = field === 'mode' || field === 'minutes';
    const tokenCount = /^\d+$/.test(String(value)) ? Number(value) : value;
    const response = warming ? await put(`/api/session-warming/${field === 'mode' ? 'mode' : 'duration'}`,
      field === 'mode' ? { mode: value } : { scope: row.fields.mode, minutes: value })
      : await put('/api/config/compaction', { [field]: tokenCount === '' ? null : tokenCount });
    if (!response.ok || !active()) throw new Error('Context save failed');
    if (warming && !directory) useSessionWarmingStore.getState().applySnapshot(sessionWarmingSnapshotSchema.parse(await response.json()));
    opencodeClient.clearConfigCache();
    return readMachineFields(area, row, new AbortController().signal);
  }
  const next = await fieldsResponse(await put(`/api/config/machine-fields/${area}`, {
    field, value, expected: row.fields[field], ...(field === 'terminalLogin' && { shell: row.fields.terminalShell }),
  }), area, row);
  if (!directory && active()) {
    invalidateSettingsCache();
    await syncDesktopSettings();
    if (active() && area === 'sessions') await useConfigStore.getState().loadSessionDefaults();
  }
  return next;
}

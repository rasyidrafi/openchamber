import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { isRecord } from '../shared/guards.js';
import { isEnterpriseMode } from '../enterprise-mode.js';
import { patchConfig, readConfigLayers } from '../opencode/config-files.js';
import { toProviderEntity } from '../opencode/config-v2.js';
import { machineModelFields, patchMachineModelFields, projectMachineModelFields } from '../opencode/machine-model-fields.js';
import type { JsonObject, JsonValue } from '../shared/json-values.js';
import { SyncError, type Adapter, type Fields, type Item, type Scope } from './contract.js';

const safeKey = (id: string) => !Object.hasOwn(Object.prototype, id) && id !== 'prototype';
const providerId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,127}$/).refine(safeKey);
const modelId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_:@./-]{0,199}$/)
  .refine((id) => id.split('/').every((part) => part && part !== '.' && part !== '..' && safeKey(part)));
const label = z.string().trim().min(1).max(200).refine((text) => !/[\p{Cc}{}]/u.test(text));
const providerPackage = z.enum([
  'aisdk:@ai-sdk/openai-compatible', 'aisdk:@ai-sdk/openai', 'aisdk:@ai-sdk/anthropic',
  '@opencode/ai/providers/openai-compatible', '@opencode/ai/providers/openai-compatible/responses',
  '@opencode/ai/providers/openai-compatible-responses', '@opencode/ai/providers/openai',
  '@opencode/ai/providers/openai/chat', '@opencode/ai/providers/openai/responses',
  '@opencode/ai/providers/anthropic', '@opencode/ai/providers/anthropic-compatible',
]);
const endpoint = z.string().max(512).regex(/^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?(?:\/(?:v1|v1beta|api|api\/v1|openai\/v1)?)?\/?$/i)
  .refine((text) => URL.canParse(text));
export const providerFields = z.strictObject({ name: label.optional(), package: providerPackage.optional(), baseURL: endpoint.optional() });
const tokens = z.number().int().positive();
const limitFields = z.strictObject({ context: tokens.optional(), input: tokens.optional(), output: tokens.optional() });
const price = z.number().nonnegative().optional();
export const modelFields = machineModelFields.omit({ variants: true }).extend({
  name: label.optional(), limit: limitFields.optional(),
  inputPrice: price, outputPrice: price, cacheRead: price, cacheWrite: price,
});

const object = (value: JsonValue | undefined): JsonObject | undefined =>
  isRecord(value) ? value : undefined;

function overlay(lower: JsonObject, upper: JsonObject): JsonObject {
  return Object.fromEntries([...new Set([...Object.keys(lower), ...Object.keys(upper)])].map((key) => {
    const a = Object.hasOwn(lower, key) ? lower[key] : undefined;
    const b = Object.hasOwn(upper, key) ? upper[key] : undefined;
    const left = object(a);
    const right = object(b);
    return [key, left && right ? overlay(left, right) : b === undefined ? a : b];
  }));
}

function entry(config: JsonObject, id: string) {
  for (const key of ['providers', 'provider'] as const) {
    const section = object(config[key]);
    if (section && Object.hasOwn(section, id)) {
      const row = object(section[id]);
      if (!row) throw new SyncError('unavailable');
      return { row, key };
    }
  }
}

function load() {
  const layers = readConfigLayers(null);
  if (layers.layerErrors.length) throw new SyncError('unavailable');
  for (const config of [layers.userConfig, layers.userOverrideConfig, layers.customConfig]) {
    for (const key of ['providers', 'provider']) {
      if (Object.hasOwn(config, key) && !object(config[key])) throw new SyncError('unavailable');
    }
  }
  return layers;
}

function provider(layers: ReturnType<typeof load>, id: string) {
  const primary = entry(layers.userConfig, id);
  const override = entry(layers.userOverrideConfig, id);
  const target = override ?? primary;
  if (!target) return undefined;
  const lower = primary && override ? primary.row : {};
  return {
    target, lower, row: overlay(lower, target.row),
    path: override ? layers.paths.userOverridePath ?? layers.paths.userPath : layers.paths.userPath,
    blocked: entry(layers.customConfig, id) || primary?.key === 'provider' || override?.key === 'provider' ? 'unsupported' : undefined,
  };
}

function providerItem(id: string, row: JsonObject, blocked?: string): Item {
  const { models: _models, ...settings } = row;
  const raw = toProviderEntity(settings);
  const name = label.safeParse(raw.name).data;
  const pkg = providerPackage.safeParse(raw.package).data;
  const baseURL = endpoint.safeParse(raw.settings?.baseURL).data;
  const fields: Fields = {};
  if (name !== undefined) fields.name = name;
  if (pkg !== undefined) fields.package = pkg;
  if (baseURL !== undefined) fields.baseURL = baseURL;
  const reason = blocked ?? (raw.package && !pkg || raw.settings?.baseURL !== undefined && !baseURL ? 'unsupported' : undefined);
  return reason ? { id, fields, blocked: reason } : { id, fields };
}

function modelItem(id: string, row: JsonObject, blocked?: string): Item {
  const { variants: _variants, ...fields } = projectMachineModelFields(row);
  const name = label.safeParse(row.name).data;
  const savedLimit = object(row.limit);
  const limit = Object.fromEntries(limitFields.keyof().options.flatMap((key) => {
    const value = tokens.safeParse(savedLimit?.[key]).data;
    return value === undefined ? [] : [[key, value]];
  }));
  const connectionOverride = (row.modelID ?? row.id ?? id) !== id || object(row.settings)?.baseURL !== undefined
    || object(row.options)?.baseURL !== undefined || row.provider !== undefined || row.package !== undefined;
  const reason = blocked ?? (connectionOverride ? 'unsupported' : undefined);
  const item: Item = { id, fields: Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null)) };
  if (name) item.fields.name = name;
  if (Object.keys(limit).length) item.fields.limit = limit;
  if (reason) item.blocked = reason;
  return item;
}

function models(row: JsonObject) {
  const entries = object(row.models);
  if (row.models !== undefined && !entries) throw new SyncError('unavailable');
  return entries ?? {};
}

function modelRow(row: JsonObject, id: string) {
  const entries = models(row);
  if (!Object.hasOwn(entries, id)) return undefined;
  const model = object(entries[id]);
  if (!model) throw new SyncError('unavailable');
  return model;
}

function validateScope(scope: Scope) {
  if (scope.collection === 'providers' && scope.providerId === undefined) return;
  if (scope.collection === 'models' && providerId.safeParse(scope.providerId).success) return;
  throw new SyncError('invalid');
}

function sanitize<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof SyncError) throw error;
    throw new SyncError('unavailable');
  }
}

function projectItem(id: string, project: () => Item | undefined): Item[] {
  try {
    const item = project();
    return item ? [item] : [];
  } catch (error) {
    if (!(error instanceof SyncError) || error.code !== 'unavailable') throw error;
    return [{ id, fields: {}, blocked: 'unavailable' }];
  }
}

export function createProviderAdapter(): Adapter {
  return {
    async read(scope) {
      return sanitize(() => {
        validateScope(scope);
        const layers = load();
        if (scope.providerId !== undefined) {
          const owner = provider(layers, scope.providerId);
          if (!owner) return [];
          return Object.keys(models(owner.row)).filter((id) => modelId.safeParse(id).success).flatMap((id) => projectItem(id, () => {
            const row = modelRow(owner.row, id);
            return row ? modelItem(id, row, owner.blocked) : undefined;
          }));
        }
        const ids = new Set([layers.userConfig, layers.userOverrideConfig].flatMap((config) =>
          [...Object.keys(object(config.providers) ?? {}), ...Object.keys(object(config.provider) ?? {})]));
        return [...ids].filter((id) => providerId.safeParse(id).success).flatMap((id) => projectItem(id, () => {
          const owner = provider(layers, id);
          return owner ? providerItem(id, owner.row, owner.blocked) : undefined;
        }));
      });
    },
    async write({ scope, id, before, fields }) {
      return sanitize(() => {
        validateScope(scope);
        if (isEnterpriseMode()) throw new SyncError('forbidden');
        const providerWrite = scope.collection === 'providers';
        if (!(providerWrite ? providerId : modelId).safeParse(id).success) throw new SyncError('invalid');
        const candidate = (providerWrite ? providerFields : modelFields).safeParse(fields);
        if (!candidate.success || !Object.keys(candidate.data).length) throw new SyncError('invalid');
        const ownerId = scope.providerId ?? id;
        const owner = provider(load(), ownerId);
        if (!owner) throw new SyncError(before ? 'conflict' : 'needsSetup');
        const currentModel = providerWrite ? undefined : modelRow(owner.row, id);
        const current = providerWrite ? providerItem(id, owner.row, owner.blocked)
          : currentModel ? modelItem(id, currentModel, owner.blocked) : null;
        if (!isDeepStrictEqual(current, before)) throw new SyncError('conflict');
        if (owner.blocked || current?.blocked) throw new SyncError('unsupported');
        if (!providerWrite && !current && providerItem(ownerId, owner.row).blocked) throw new SyncError('needsSetup');

        const row = { ...owner.target.row };
        if (providerWrite) {
          const update = providerFields.parse(fields);
          if ((update.package !== undefined && update.package !== current?.fields.package)
            || (update.baseURL !== undefined && update.baseURL !== current?.fields.baseURL)) throw new SyncError('needsSetup');
          if (update.name !== undefined) row.name = update.name;
        } else {
          const { name, limit, type, ...update } = modelFields.parse(fields);
          if (type !== undefined && type !== (current?.fields.type ?? 'chat')) throw new SyncError('needsSetup');
          const next = { ...modelRow(row, id) };
          if (name !== undefined) next.name = name;
          if (type !== undefined) next.type = type;
          if (limit !== undefined) {
            if (currentModel?.limit !== undefined && !object(currentModel.limit)) throw new SyncError('unsupported');
            next.limit = { ...object(currentModel?.limit), ...limit };
          }
          const effective = { ...currentModel };
          if (!patchMachineModelFields(effective, update)) throw new SyncError('unsupported');
          for (const key of ['capabilities', 'cost']) {
            if (!isDeepStrictEqual(effective[key], currentModel?.[key])) next[key] = effective[key];
          }
          row.models = { ...models(row), [id]: next };
        }
        const effective = overlay(owner.lower, row);
        const result = providerWrite ? providerItem(id, effective) : modelItem(id, modelRow(effective, id) ?? {});

        return patchConfig(owner.path, (config) => {
          if (!isDeepStrictEqual(entry(config, ownerId), owner.target)) throw new SyncError('conflict');
          if (isDeepStrictEqual(row, owner.target.row)) return { result };
          return { result, patch: { providers: { ...object(config.providers), [ownerId]: row } } };
        });
      });
    },
  };
}

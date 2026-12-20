import { z } from 'zod';
import { getConfigSourcePaths, getProjectConfigCandidates, readConfigLayer } from './config-files.js';
import { readSectionEntry } from './config-v2.js';
import { isRecord } from '../shared/guards.js';
import { projectMachineModelFields } from './machine-model-fields.js';

const limit = z.number().int().positive().safe();
const limits = z.strictObject({ context: limit.optional(), output: limit.optional() });

export function machineProviderLabels(id: string, checkout: string | null) {
  let name = id;
  const names = new Map<string, string>();
  const disabled = new Set<string>();
  const modelLimits = new Map<string, z.infer<typeof limits>>();
  const sources = getConfigSourcePaths(checkout).flatMap((path) => {
    if (!path) return [];
    const { config, error } = readConfigLayer(path);
    if (error) return [];
    const { key, legacy } = readSectionEntry(config, 'providers', id);
    const section = key && config[key];
    if (!isRecord(section) || !Object.hasOwn(section, id)) return [];
    const provider = section[id];
    if (!isRecord(provider)) return [];
    if (Object.hasOwn(provider, 'name')) name = z.string().safeParse(provider.name).data || id;
    if (isRecord(provider.models)) {
      for (const [mid, value] of Object.entries(provider.models)) {
        if (isRecord(value)) {
          if (isRecord(value.limit)) {
            const current = { ...modelLimits.get(mid) };
            for (const field of ['context', 'output'] as const) {
              if (Object.hasOwn(value.limit, field)) current[field] = limit.safeParse(value.limit[field]).data;
            }
            modelLimits.set(mid, current);
          }
          const off = legacy ? (value.status === 'deprecated' ? true : undefined) : value.disabled;
          if (off === true) disabled.add(mid);
          if (off === false) disabled.delete(mid);
        }
        if (!names.has(mid) || (isRecord(value) && Object.hasOwn(value, 'name'))) {
          names.set(mid, (isRecord(value) && z.string().safeParse(value.name).data) || mid);
        }
      }
    }
    return [{ path, config, provider, legacy }];
  });
  const source = sources.at(-1);
  if (!source) return null;
  const writable = !checkout || getProjectConfigCandidates(checkout).includes(source.path);
  const metadata = source.legacy ? undefined : Object.fromEntries(Object.entries(isRecord(source.provider.models) ? source.provider.models : {})
    .flatMap(([key, value]) => isRecord(value) ? [[key, projectMachineModelFields(value)]] : []));
  const inheritedIds = new Set(sources.slice(0, -1).flatMap(({ provider }) => isRecord(provider.models) ? Object.keys(provider.models) : []));
  const labels = Array.from(names, ([id, name]) => ({ id, name, removable: !inheritedIds.has(id) && !disabled.has(id), enabled: !disabled.has(id) }));
  return { name, models: labels, metadata, limits: Object.fromEntries(modelLimits), path: source.path, writable };
}

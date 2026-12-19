import type { Model } from '@/lib/opencode/model';
import { storedCostSchema, type StoredProviderSource } from './stored-provider-entry';
import {
  createModelRow,
  type CustomProviderModelConfig,
  type ModelRow,
  type ModelVariantOverlay,
} from './custom-provider-form';
import { modelNumberConfig, modelNumberErrors, readStoredPrices, type ModelNumberErrors } from './model-numbers';
import { editableCapabilities } from './model-capabilities';
import type { I18nKey } from '@/lib/i18n';

export type ProviderModelOverrideRow = ModelRow & {
  origin: 'catalog' | 'added';
  storedModelID?: string;
  catalogType?: Model['type'];
};

export type ProviderModelOverrides = {
  models: Record<string, CustomProviderModelConfig>;
  removedModels?: string[];
};

const variantOverlayOf = (variant: Model['variants'][number]): ModelVariantOverlay => {
  const { id: _id, ...overlay } = variant;
  return overlay;
};

const readSavedVariantOverlays = (variants: readonly Model['variants'][number][] | undefined): Record<string, ModelVariantOverlay> | undefined => (
  variants ? Object.fromEntries(variants.map((variant) => [variant.id, variantOverlayOf(variant)])) : undefined
);

const readStoredNumber = (value: number | undefined): string => (value ? String(value) : '');

export const providerModelOverrideRows = (
  liveProvider: { id: string; models: readonly Model[] },
  stored: StoredProviderSource | null,
): ProviderModelOverrideRow[] => {
  const storedModels = stored?.models ?? {};
  const rows: ProviderModelOverrideRow[] = liveProvider.models.map((model) => {
    const storedEntry = storedModels[model.id];
    return {
      ...createModelRow(),
      id: model.id,
      name: storedEntry?.name ?? '',
      contextWindow: readStoredNumber(storedEntry?.limit?.context),
      maxOutputTokens: readStoredNumber(storedEntry?.limit?.output),
      inputCapabilities: storedEntry?.capabilities?.input ?? model.capabilities.input.filter((value) => ['text', 'image', 'audio', 'video', 'pdf'].includes(value)),
      outputCapabilities: storedEntry?.capabilities?.output ?? model.capabilities.output.filter((value) => ['text', 'image', 'audio', 'video', 'pdf'].includes(value)),
      tools: storedEntry?.capabilities?.tools ?? model.capabilities.tools,
      type: storedEntry?.type ?? model.type,
      catalogType: model.type,
      capabilitiesKnown: {
        tools: storedEntry?.capabilities?.tools !== undefined,
        input: storedEntry?.capabilities?.input !== undefined,
        output: storedEntry?.capabilities?.output !== undefined,
      },
      variants: storedEntry?.variants ? storedEntry.variants.map((variant) => variant.id).join(', ') : '',
      savedVariants: readSavedVariantOverlays(storedEntry?.variants),
      ...readStoredPrices(storedCostSchema.safeParse(storedEntry?.cost).data, model.id),
      origin: 'catalog' as const,
      storedModelID: model.id,
    } satisfies ProviderModelOverrideRow;
  });

  const liveIds = new Set(liveProvider.models.map((model) => model.id));
  for (const [key, entry] of Object.entries(storedModels)) {
    if (liveIds.has(key)) continue;
    const modelID = entry.modelID ?? key;
    rows.push({
      ...createModelRow(),
      id: modelID,
      name: entry.name ?? modelID,
      contextWindow: readStoredNumber(entry.limit?.context),
      maxOutputTokens: readStoredNumber(entry.limit?.output),
      ...editableCapabilities({ input: entry.capabilities?.input, output: entry.capabilities?.output }),
      tools: entry.capabilities?.tools ?? true,
      type: entry.type,
      capabilitiesKnown: {
        tools: entry.capabilities?.tools !== undefined,
        input: entry.capabilities?.input !== undefined,
        output: entry.capabilities?.output !== undefined,
      },
      variants: entry.variants ? entry.variants.map((variant) => variant.id).join(', ') : '',
      savedVariants: readSavedVariantOverlays(entry.variants),
      ...readStoredPrices(storedCostSchema.safeParse(entry.cost).data, modelID),
      origin: 'added' as const,
      storedModelID: key,
    } satisfies ProviderModelOverrideRow);
  }

  return rows;
};

export const createAddedModelRow = (): ProviderModelOverrideRow => ({
  ...createModelRow(),
  origin: 'added',
});

const parseVariantIDs = (value: string): string[] => {
  const ids = value.split(/[,\s]+/).map((id) => id.trim()).filter(Boolean);
  return ids.filter((id, index) => ids.indexOf(id) === index);
};

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean => {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((value, index) => value === right[index]);
};

type StoredModelEntry = NonNullable<StoredProviderSource['models']>[string];

export const hasModelOverride = (entry: StoredModelEntry | undefined): boolean => Boolean(entry && (
  entry.name?.trim() || (entry.type && entry.type !== 'chat') || entry.variants?.length
  || entry.limit?.context || entry.limit?.output || entry.capabilities?.tools !== undefined
  || entry.capabilities?.input || entry.capabilities?.output
  || (entry.cost && Object.keys(entry.cost).length)
));

export const modelDetailAction = (
  row: ProviderModelOverrideRow,
  stored: StoredProviderSource | null,
  inCatalog: boolean | undefined,
  resetting: boolean,
) => {
  if (resetting) return null;
  if (row.origin === 'added') return 'remove';
  const entry = row.storedModelID && stored?.models?.[row.storedModelID];
  if (!entry || inCatalog === undefined) return null;
  if (!inCatalog) return 'remove';
  return hasModelOverride(entry) ? 'reset' : null;
};

const sameCapabilities = (
  row: ProviderModelOverrideRow,
  stored: StoredModelEntry['capabilities'],
): boolean => {
  if (stored === undefined) {
    return !row.capabilitiesKnown.tools && !row.capabilitiesKnown.input && !row.capabilitiesKnown.output;
  }
  if (row.capabilitiesKnown.tools && row.tools !== stored.tools) return false;
  if (row.capabilitiesKnown.input && !sameList(row.inputCapabilities, stored.input)) return false;
  if (row.capabilitiesKnown.output && !sameList(row.outputCapabilities, stored.output)) return false;
  return true;
};

const sameVariants = (
  row: ProviderModelOverrideRow,
  stored: StoredModelEntry['variants'],
): boolean => {
  const ids = parseVariantIDs(row.variants);
  const storedIDs = (stored ?? []).map((variant) => variant.id);
  if (!sameList(ids, storedIDs)) return false;
  return ids.every((id) => {
    const saved = row.savedVariants?.[id];
    const storedVariant = (stored ?? []).find((variant) => variant.id === id);
    // SAFETY: stored variants come from storedVariantsSchema, whose shape matches Model['variants'] entries.
    const storedOverlay = storedVariant ? variantOverlayOf(storedVariant as Model['variants'][number]) : undefined;
    return JSON.stringify(saved ?? {}) === JSON.stringify(storedOverlay ?? {});
  });
};

export const buildProviderModelOverrides = (
  rows: readonly ProviderModelOverrideRow[],
  stored: StoredProviderSource | null,
): ProviderModelOverrides => {
  const storedModels = stored?.models ?? {};
  const models: Record<string, CustomProviderModelConfig> = {};
  const presentKeys = new Set(rows.flatMap((row) => (row.storedModelID ? [row.storedModelID] : [])));
  const removedModels = Object.keys(storedModels).filter((key) => !presentKeys.has(key));

  for (const row of rows) {
    const id = row.id.trim();
    if (!id) continue;
    const key = row.origin === 'catalog' ? id : (row.storedModelID ?? id);
    const storedEntry = storedModels[key];

    const numbers = modelNumberConfig(row);
    const variantIDs = parseVariantIDs(row.variants);
    const variantsChanged = !sameVariants(row, storedEntry?.variants);
    const capabilitiesChanged = !sameCapabilities(row, storedEntry?.capabilities);
    const typeChanged = row.type !== (storedEntry?.type ?? row.catalogType);
    const nameChanged = row.name.trim() !== (storedEntry?.name ?? '');
    const desiredLimit = numbers.limit ?? {};
    const limitChanged = desiredLimit.context !== storedEntry?.limit?.context
      || desiredLimit.output !== storedEntry?.limit?.output;

    const hasChange = numbers.cost !== undefined
      || variantsChanged
      || capabilitiesChanged
      || typeChanged
      || nameChanged
      || limitChanged
      || (storedEntry === undefined && row.origin === 'added');

    if (!hasChange && row.origin === 'catalog') continue;

    const entry: CustomProviderModelConfig = { modelID: id };
    if (row.name.trim()) entry.name = row.name.trim();
    if (numbers.cost !== undefined) entry.cost = numbers.cost;
    if (limitChanged) entry.limit = desiredLimit;
    if (capabilitiesChanged) {
      const capabilities: NonNullable<CustomProviderModelConfig['capabilities']> = {};
      if (row.capabilitiesKnown.tools && row.tools !== storedEntry?.capabilities?.tools) capabilities.tools = row.tools;
      if (row.capabilitiesKnown.input && !sameList(row.inputCapabilities, storedEntry?.capabilities?.input)) capabilities.input = row.inputCapabilities;
      if (row.capabilitiesKnown.output && !sameList(row.outputCapabilities, storedEntry?.capabilities?.output)) capabilities.output = row.outputCapabilities;
      if (Object.keys(capabilities).length > 0) entry.capabilities = capabilities;
    }
    if (variantsChanged) {
      entry.variants = variantIDs.map((variantId) => ({
        id: variantId,
        ...(row.savedVariants?.[variantId] ?? {}),
      }));
    }
    if (typeChanged) entry.type = row.type;
    if (row.origin === 'added' && entry.name === undefined) entry.name = id;
    models[key] = entry;
  }

  return removedModels.length > 0 ? { models, removedModels } : { models };
};

type ProviderModelOverrideErrors = ModelNumberErrors & { id?: string; name?: string };

export const providerModelOverrideErrors = (
  rows: readonly ProviderModelOverrideRow[],
  t: (key: I18nKey) => string,
): ProviderModelOverrideErrors[] => {
  const seen = new Set<string>();
  return rows.map((row) => {
    const id = row.id.trim();
    const idError = !id
      ? t('settings.providers.page.custom.error.required')
      : seen.has(id)
        ? t('settings.providers.page.custom.error.duplicate')
        : (() => { seen.add(id); return undefined; })();
    const nameError = row.origin === 'added' && !row.name.trim()
      ? t('settings.providers.page.custom.error.required')
      : undefined;
    return { id: idError, name: nameError, ...modelNumberErrors(row, t) };
  });
};

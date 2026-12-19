import { describe, expect, test } from 'bun:test';
import type { Model } from '@/lib/opencode/model';
import type { StoredProviderSource } from './stored-provider-entry';
import {
  buildProviderModelOverrides,
  createAddedModelRow,
  hasModelOverride,
  modelDetailAction,
  providerModelOverrideRows,
} from './provider-model-overrides';

// SAFETY: the literal carries every ModelInfo field the rows code reads.
const liveModel = (overrides: Partial<Model> = {}): Model => ({
  id: 'gpt-test',
  modelID: 'gpt-test',
  providerID: 'openai',
  name: 'GPT Test',
  capabilities: { tools: true, input: ['text', 'image'], output: ['text'] },
  variants: [{ id: 'low' }, { id: 'high' }],
  time: { released: 0 },
  cost: [{ input: 1, output: 2, cache: { read: 0.1, write: 0.2 } }],
  status: 'active',
  enabled: true,
  limit: { context: 128000, output: 16384 },
  ...overrides,
} as Model);

const storedWith = (models: StoredProviderSource['models']): StoredProviderSource => ({
  name: 'OpenAI',
  models,
});

describe('provider model overrides', () => {
  test('a saved custom model remains removable after it appears in the live list', () => {
    const stored = storedWith({ 'gpt-test': { name: 'My model' } });
    const [row] = providerModelOverrideRows({ id: 'openai', models: [liveModel()] }, stored);
    expect(modelDetailAction(row, stored, undefined, false)).toBeNull();
    expect(modelDetailAction(row, null, false, false)).toBeNull();
    expect(modelDetailAction(row, stored, false, false)).toBe('remove');
    expect(modelDetailAction(row, stored, true, false)).toBe('reset');
    expect(modelDetailAction(row, stored, true, true)).toBeNull();
    expect(buildProviderModelOverrides([], stored)).toEqual({ models: {}, removedModels: ['gpt-test'] });
  });

  test('reset requires a saved override, not just an ID or the default chat type', () => {
    expect(hasModelOverride({ modelID: 'm' })).toBe(false);
    expect(hasModelOverride({ modelID: 'm', type: 'chat', limit: {}, capabilities: {} })).toBe(false);
    expect(hasModelOverride({ capabilities: { tools: false } })).toBe(true);
    expect(hasModelOverride({ cost: { input: 0, output: 0 } })).toBe(true);
    expect(hasModelOverride({ limit: { context: 128000 } })).toBe(true);
  });

  test('untouched catalog models send nothing', () => {
    const rows = providerModelOverrideRows({ id: 'openai', models: [liveModel({ type: 'chat' })] }, null);
    expect(buildProviderModelOverrides(rows, null)).toEqual({ models: {} });
  });

  test('a changed context window sends only that field', () => {
    const rows = providerModelOverrideRows({ id: 'openai', models: [liveModel()] }, null);
    rows[0] = { ...rows[0], contextWindow: '999999' };
    expect(buildProviderModelOverrides(rows, null).models['gpt-test']).toEqual({
      modelID: 'gpt-test',
      limit: { context: 999999 },
    });
  });

  test('clearing a stored override sends an empty diff against the stored baseline', () => {
    const stored = storedWith({
      'gpt-test': { modelID: 'gpt-test', limit: { context: 555 } },
    });
    const rows = providerModelOverrideRows({ id: 'openai', models: [liveModel()] }, stored);
    expect(rows[0].contextWindow).toBe('555');
    rows[0] = { ...rows[0], contextWindow: '' };
    const overrides = buildProviderModelOverrides(rows, stored);
    expect(overrides.models['gpt-test'].limit).toEqual({});
  });

  test('an added model sends a full row and a changed reasoning level keeps its saved overlay', () => {
    const stored = storedWith({
      'gpt-test': {
        modelID: 'gpt-test',
        variants: [{ id: 'low', settings: { reasoningEffort: 'low' } }, { id: 'high', settings: { reasoningEffort: 'high' } }],
      },
    });
    const rows = providerModelOverrideRows({ id: 'openai', models: [liveModel()] }, stored);
    rows[0] = { ...rows[0], variants: 'low, medium' };
    const added = { ...createAddedModelRow(), id: 'my-model', name: 'My Model', contextWindow: '64000' };
    const overrides = buildProviderModelOverrides([...rows, added], stored);
    expect(overrides.models['gpt-test'].variants).toEqual([
      { id: 'low', settings: { reasoningEffort: 'low' } },
      { id: 'medium' },
    ]);
    expect(overrides.models['my-model']).toMatchObject({
      modelID: 'my-model',
      name: 'My Model',
      limit: { context: 64000 },
    });
  });

  test('toggling image generation on a catalog model without a stored type sends the type override', () => {
    const rows = providerModelOverrideRows({ id: 'openai', models: [liveModel()] }, null);
    rows[0] = { ...rows[0], type: 'image' };
    expect(buildProviderModelOverrides(rows, null).models['gpt-test'].type).toBe('image');
  });

  test('toggling tools alone does not freeze the catalog input and output modalities', () => {
    const rows = providerModelOverrideRows({ id: 'openai', models: [liveModel()] }, null);
    rows[0] = { ...rows[0], tools: false, capabilitiesKnown: { ...rows[0].capabilitiesKnown, tools: true } };
    expect(buildProviderModelOverrides(rows, null).models['gpt-test'].capabilities).toEqual({ tools: false });
  });

  test('removing an added row sends a deletion marker for its stored key', () => {
    const stored = storedWith({
      'my-model': { modelID: 'my-model', name: 'My Model' },
    });
    const rows = providerModelOverrideRows({ id: 'openai', models: [liveModel()] }, stored)
      .filter((row) => row.id !== 'my-model');
    expect(buildProviderModelOverrides(rows, stored).removedModels).toEqual(['my-model']);
  });

  test('a stored model the catalog no longer lists stays as an added row', () => {
    const stored = storedWith({
      'gone-model': { modelID: 'gone-model', name: 'Gone', limit: { context: 1000 } },
    });
    const rows = providerModelOverrideRows({ id: 'openai', models: [liveModel()] }, stored);
    const added = rows.find((row) => row.id === 'gone-model');
    expect(added?.origin).toBe('added');
    expect(added?.name).toBe('Gone');
    expect(buildProviderModelOverrides(rows, stored).models['gone-model']).toMatchObject({ name: 'Gone' });
  });
});

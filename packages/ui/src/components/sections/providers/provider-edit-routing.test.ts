import { describe, expect, test } from 'bun:test';
import { providerEditRouting } from './providerEditRouting';
import type { ProviderWithModelList } from '@/stores/config/types';
import type { StoredProviderSource } from './stored-provider-entry';

const provider = ({ id = 'openai' } = {}): ProviderWithModelList => ({
  id,
  name: 'OpenAI',
  activation: 'auto',
  package: '',
  models: [],
});

const base = {
  provider: provider(),
  // SAFETY: null is the no-stored-config case the predicate checks with optional chaining
  stored: null as StoredProviderSource | null,
  sourcesLoaded: true,
  isEditableCustomProvider: false,
  isSettingsOnly: false,
  enterpriseLocked: false,
  remoteBlocked: false,
};

const storedWithBaseURL: StoredProviderSource = {
  name: 'Custom',
  settings: { baseURL: 'https://example.com/v1' },
  models: {},
};

describe('providerEditRouting', () => {
  test('a built-in provider can edit its models', () => {
    expect(providerEditRouting(base)).toEqual({ canEditModels: true, editKind: 'models' });
  });

  test('Zen, settings-only providers, enterprise mode and a blocked remote cannot edit models', () => {
    expect(providerEditRouting({ ...base, provider: provider({ id: 'opencode' }) }).canEditModels).toBe(false);
    expect(providerEditRouting({ ...base, isSettingsOnly: true }).canEditModels).toBe(false);
    expect(providerEditRouting({ ...base, enterpriseLocked: true }).canEditModels).toBe(false);
    expect(providerEditRouting({ ...base, remoteBlocked: true }).canEditModels).toBe(false);
  });

  test('a stored baseURL routes Edit to the custom form', () => {
    expect(providerEditRouting({ ...base, stored: storedWithBaseURL, isEditableCustomProvider: true }))
      .toEqual({ canEditModels: false, editKind: 'custom' });
  });

  test('a built-in provider routes Edit to the model overlay even after an override entry exists', () => {
    const stored: StoredProviderSource = { name: 'OpenAI', models: { 'gpt-test': { modelID: 'gpt-test' } } };
    expect(providerEditRouting({ ...base, stored, isEditableCustomProvider: true }))
      .toEqual({ canEditModels: true, editKind: 'models' });
  });

  test('while the stored config is still loading there is no Edit', () => {
    expect(providerEditRouting({ ...base, sourcesLoaded: false })).toEqual({ canEditModels: false, editKind: null });
  });

  test('without either route there is no Edit', () => {
    expect(providerEditRouting({ ...base, stored: storedWithBaseURL, isEditableCustomProvider: false }).editKind).toBeNull();
    expect(providerEditRouting({ ...base, provider: provider({ id: 'opencode' }) }).editKind).toBeNull();
  });
});

import type { ProviderWithModelList } from '@/stores/config/types';
import type { StoredProviderSource } from './stored-provider-entry';

type ProviderEditRouting = {
  canEditModels: boolean;
  editKind: 'custom' | 'models' | null;
};

export const providerEditRouting = (input: {
  provider: ProviderWithModelList;
  stored: StoredProviderSource | null;
  sourcesLoaded: boolean;
  isEditableCustomProvider: boolean;
  isSettingsOnly: boolean;
  enterpriseLocked: boolean;
  remoteBlocked: boolean;
}): ProviderEditRouting => {
  const hasStoredBaseURL = Boolean(input.stored?.settings?.baseURL);
  const canEditModels = input.sourcesLoaded
    && !hasStoredBaseURL
    && input.provider.id !== 'opencode'
    && !input.isSettingsOnly
    && !input.enterpriseLocked
    && !input.remoteBlocked;
  const editKind = hasStoredBaseURL && input.isEditableCustomProvider ? 'custom' : canEditModels ? 'models' : null;
  return { canEditModels, editKind };
};

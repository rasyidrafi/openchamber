import type { StoredProviderSource } from './stored-provider-entry';

type ProviderEditRouting = {
  canEditModels: boolean;
  editKind: 'custom' | 'models' | null;
};

export const providerEditRouting = (input: {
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
    && !input.isSettingsOnly
    && !input.enterpriseLocked
    && !input.remoteBlocked;
  const editKind = hasStoredBaseURL && input.isEditableCustomProvider ? 'custom' : canEditModels ? 'models' : null;
  return { canEditModels, editKind };
};

import React from 'react';
import {
  isConfigDefinedCustomProvider,
  providerToEditFormState,
  resolveProviderConfigScope,
} from './custom-provider-form';
import type { CustomProviderFormState, ProviderConfigScope, ProviderConfigSourcesLike } from './custom-provider-form';
import { providerEditRouting } from './providerEditRouting';
import type { ProviderWithModelList } from '@/stores/config/types';
import type { CustomProviderIcon } from '@/lib/customProviderIcons';
import type { StoredProviderSource } from './stored-provider-entry';

const ADD_PROVIDER_ID = '__add_provider__';

type Input = {
  providers: ProviderWithModelList[];
  settingsOnlyProviders: ProviderWithModelList[];
  selectedProviderId: string;
  storedByProvider: Record<string, StoredProviderSource | null>;
  sourcesByProvider: Record<string, ProviderConfigSourcesLike>;
  enterpriseLocked: boolean;
  remoteBlocked: boolean;
  customProviderIcons: Record<string, CustomProviderIcon | undefined>;
  sourcesLoaded: boolean;
};

export const useProviderEdit = (input: Input) => {
  const [editingCustomProviderId, setEditingCustomProviderId] = React.useState<string | null>(null);
  const [editingCustomFormInitial, setEditingCustomFormInitial] = React.useState<CustomProviderFormState | null>(null);
  const [editingCustomScope, setEditingCustomScope] = React.useState<ProviderConfigScope | null>(null);
  const [customAuthFailureHint, setCustomAuthFailureHint] = React.useState<string | null>(null);
  const [lastCustomPersistId, setLastCustomPersistId] = React.useState<string | null>(null);
  const [editingModelsProviderId, setEditingModelsProviderId] = React.useState<string | null>(null);

  const provider = input.providers.find((item) => item.id === input.selectedProviderId);
  const stored = provider ? (input.storedByProvider[provider.id] ?? null) : null;
  const sources = provider ? input.sourcesByProvider[provider.id] : undefined;
  const isSettingsOnly = provider ? input.settingsOnlyProviders.includes(provider) : false;
  const isEditableCustomProvider = provider ? isConfigDefinedCustomProvider(provider, sources) : false;
  const routing = provider ? providerEditRouting({
    provider,
    stored,
    sourcesLoaded: input.sourcesLoaded,
    isEditableCustomProvider,
    isSettingsOnly,
    enterpriseLocked: input.enterpriseLocked,
    remoteBlocked: input.remoteBlocked,
  }) : null;
  const canEditModels = routing?.canEditModels ?? false;
  const editKind = routing?.editKind ?? null;

  const openEdit = () => {
    if (!provider) return;
    if (editKind === 'custom') {
      setCustomAuthFailureHint(null);
      setEditingCustomFormInitial(providerToEditFormState(provider, stored, input.customProviderIcons[provider.id] ?? null));
      setEditingCustomScope(resolveProviderConfigScope(sources ?? null));
      setEditingCustomProviderId(provider.id);
    } else if (editKind === 'models') {
      setEditingModelsProviderId(provider.id);
    }
  };

  const closeCustomEdit = () => {
    setEditingCustomProviderId(null);
    setEditingCustomFormInitial(null);
    setEditingCustomScope(null);
    setCustomAuthFailureHint(null);
    setLastCustomPersistId(null);
  };

  const isAddMode = input.selectedProviderId === ADD_PROVIDER_ID;
  const isCustomEditMode = Boolean(
    editingCustomProviderId
    && input.selectedProviderId
    && editingCustomProviderId === input.selectedProviderId
    && !isAddMode,
  );
  const isModelOverridesEditMode = Boolean(
    editingModelsProviderId
    && input.selectedProviderId
    && editingModelsProviderId === input.selectedProviderId
    && !isAddMode,
  );

  const clearForSelection = (selectedProviderId: string, addMode: boolean) => {
    if (addMode) {
      closeCustomEdit();
      setEditingModelsProviderId(null);
      return;
    }
    if (editingCustomProviderId && editingCustomProviderId !== selectedProviderId) closeCustomEdit();
    if (editingModelsProviderId && editingModelsProviderId !== selectedProviderId) setEditingModelsProviderId(null);
  };

  return {
    editingCustomProviderId,
    editingCustomFormInitial,
    editingCustomScope,
    customAuthFailureHint,
    lastCustomPersistId,
    setCustomAuthFailureHint,
    setLastCustomPersistId,
    editingModelsProviderId,
    setEditingModelsProviderId,
    canEditModels,
    editKind,
    openEdit,
    closeCustomEdit,
    clearForSelection,
    isCustomEditMode,
    isModelOverridesEditMode,
    setEditingCustomProviderId,
    setEditingCustomFormInitial,
    setEditingCustomScope,
  };
};



import React from 'react';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import { toast } from '@/components/ui';
import { resolveProviderConfigScope, type ProviderConfigSourcesLike } from './custom-provider-form';
import { ProviderModelOverridesForm } from './ProviderModelOverridesForm';
import type { ProviderModelOverrides } from './provider-model-overrides';
import type { ProviderWithModelList } from '@/stores/config/types';
import type { StoredProviderSource } from './stored-provider-entry';

type Props = Pick<React.ComponentProps<typeof ProviderModelOverridesForm>, 'catalogModel' | 'visibilityAction'> & {
  provider: ProviderWithModelList;
  stored: StoredProviderSource | null;
  hiddenModelIds: ReadonlySet<string> | null;
  titleLeading: React.ReactNode;
  description: React.ReactNode;
  directory: string | null;
  sources: ProviderConfigSourcesLike | null | undefined;
  onClose: () => void;
  onSaved: () => void;
};

export const ProviderModelsEditPage: React.FC<Props> = ({
  provider,
  stored,
  hiddenModelIds,
  catalogModel,
  visibilityAction,
  titleLeading,
  description,
  directory,
  sources,
  onClose,
  onSaved,
}) => (
  <SettingsPageLayout
    title={provider.name || provider.id}
    titleLeading={titleLeading}
    description={description}
    showSaveStatus={false}
  >
    <ProviderModelOverridesForm
      provider={provider}
      stored={stored}
      hiddenModelIds={hiddenModelIds}
      catalogModel={catalogModel}
      visibilityAction={visibilityAction}
      onCancel={onClose}
      onSubmit={async (overrides: ProviderModelOverrides) => {
        const current = captureRuntimeInstance();
        try {
          const response = await runtimeFetch('/api/provider', {
            directory,
            query: directory ? { directory } : { machineOnly: '1' },
            method: 'PUT',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({
              providerID: provider.id,
              config: overrides,
              scope: resolveProviderConfigScope(sources),
              modelOverrides: true,
            }),
          });
          const payload = await response.json().catch(() => null);
          if (!response.ok) throw new Error(payload?.error || 'Failed to save provider config');
          if (!current()) return;
          onClose();
          onSaved();
        } catch (error) {
          console.error('Failed to save provider model overrides:', error);
          if (current()) toast.error(error instanceof Error && error.message ? error.message : 'Failed to save provider config');
        }
      }}
    />
  </SettingsPageLayout>
);

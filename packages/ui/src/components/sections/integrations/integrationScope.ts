import React from 'react';
import { getRegisteredRuntimeAPIs } from '@/contexts/runtimeAPIRegistry';
import type { RuntimeAPIs, TrackerDescriptor } from '@/lib/api/types';
import { createSourceControlAuthStore, useSourceControlAuthStore } from '@/stores/useSourceControlAuthStore';
import { createTrackerAuthStore, useTrackerAuthStore } from '@/stores/useTrackerAuthStore';

export function machineAccounts(machine: string) {
  const api = getRegisteredRuntimeAPIs()?.machineIntegrations?.(machine);
  if (!api) return null;
  return { api, source: createSourceControlAuthStore(), tracker: createTrackerAuthStore() };
}

export const IntegrationScope = React.createContext<{
  api: Pick<RuntimeAPIs, 'sourceControl' | 'trackers'>;
  source: typeof useSourceControlAuthStore;
  tracker: typeof useTrackerAuthStore;
  descriptors: readonly TrackerDescriptor[];
} | null>(null);

export function useIntegrationAccounts() {
  const remote = React.useContext(IntegrationScope);
  return remote ?? { api: getRegisteredRuntimeAPIs(), source: useSourceControlAuthStore, tracker: useTrackerAuthStore };
}

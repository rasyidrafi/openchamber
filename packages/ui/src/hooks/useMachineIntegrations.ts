import React from 'react';
import { useStore } from 'zustand';
import { ExtensionScope } from '@/components/sections/extensions/extensionScope';
import { machineAccounts } from '@/components/sections/integrations/integrationScope';
import type { SourceControlProviderDescriptor } from '@/lib/source-control/providers/descriptor';
import type { TrackerDescriptor } from '@/lib/api/types';

export function useMachineIntegrations() {
  const { machine, catalog, load } = React.useContext(ExtensionScope);
  const [accounts] = React.useState(() => machineAccounts(machine));
  const status = useStore(catalog, state => state.status);
  const [lists, setLists] = React.useState<{ providers: SourceControlProviderDescriptor[]; trackers: TrackerDescriptor[]; failed: boolean }>();
  const [attempt, retry] = React.useReducer(n => n + 1, 0);
  React.useEffect(() => {
    if (!accounts) return;
    let current = true;
    void load();
    void Promise.allSettled([accounts.api.sourceControl.providers(), accounts.api.trackers.providers()]).then(async ([sources, trackers]) => {
      if (!current) return;
      const providers = sources.status === 'fulfilled' ? sources.value : [];
      const descriptors = trackers.status === 'fulfilled' ? trackers.value.filter(item => !providers.some(source => source.id === item.id)) : [];
      if (providers.length) await accounts.source.getState().refreshAll(accounts.api.sourceControl, { force: true });
      if (current) setLists({ providers, trackers: descriptors, failed: sources.status === 'rejected' || trackers.status === 'rejected' || !!accounts.source.getState().identitiesError });
    });
    return () => { current = false; };
  }, [accounts, attempt, load]);
  return { accounts, status, lists, retry: () => { setLists(undefined); retry(); } };
}

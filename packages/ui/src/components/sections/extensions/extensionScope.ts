import React from 'react';
import { loadGuestCatalog, loadGuestCatalogOnce, reloadGuestCatalog } from '@/lib/guests/load-catalog';
import { createGuestOauthStore, useGuestOauthStore } from '@/lib/guests/oauth-store';
import { createGuestsStore, useGuestsStore } from '@/lib/guests/store';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { captureRuntimeInstance, getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { guestPackageIconSrc, isGuestPackageSvgIcon } from '@/lib/guests/icon';
import { useMachineIcon } from '@/hooks/useExtensionMachine';
import { getRuntimeUrlResolver } from '@/lib/runtime-url';
import type { InstalledGuest } from '@/lib/guests/types';
import { closeGuestTabsById, closeGuestTabsEverywhere } from '@/lib/guests/tabs';
import { machinePluginMode } from '@/lib/surfaces/modes';

const hub = {
  machine: 'local', directory: undefined, send: runtimeFetch,
  catalog: useGuestsStore, settings: useGuestOauthStore, load: loadGuestCatalog, reload: reloadGuestCatalog,
};

type Scope = Omit<typeof hub, 'directory'> & { directory?: string };
export const ExtensionScope = React.createContext<Scope>(hub);

export function useExtensionScope(machine: string) {
  const runtime = React.useSyncExternalStore(subscribeRuntimeEndpointChanged, getRuntimeKey, getRuntimeKey);
  return React.useMemo(() => extensionScope(machine, runtime), [machine, runtime]);
}

export function closeExtensionTabs(machine: string, id: string) {
  if (machine === 'local') return closeGuestTabsById(id);
  closeGuestTabsEverywhere(machinePluginMode(machine, id));
}

export function useGuestIconSrc(guest?: InstalledGuest | null) {
  const { machine } = React.useContext(ExtensionScope);
  const id = guest?.id;
  const name = guest?.icon;
  const icon = useMachineIcon(machine, id, name && isGuestPackageSvgIcon(name) ? name : undefined, guest?.revision);
  if (!id || !name || !isGuestPackageSvgIcon(name)) return undefined;
  return machine === 'local' ? guestPackageIconSrc(id, name, getRuntimeUrlResolver().authenticatedAsset) : icon;
}

export function extensionScope(machine: string, runtime = getRuntimeKey()): Scope {
  if (machine === 'local') return hub;
  const directory = `/nodes/${machine}@settings`;
  const isCurrentVisit = captureRuntimeInstance();
  const send: typeof runtimeFetch = async (path, options) => {
    if (!/^[a-f0-9]{12}$/.test(machine) || path instanceof URL || path instanceof Request || !/^\/api\/(guests|notifications\/channels)(?:\/[a-z0-9_-]+)*$/.test(path)) {
      throw new Error('Invalid machine extension request');
    }
    const route = path.replace('/api/guests', '/api/machine-extensions').replace('/api/notifications/channels', '/api/machine-channels');
    return runtimeFetch(route, {
      ...options, directory, isCurrentVisit, cache: 'no-store',
    });
  };
  const catalog = createGuestsStore(runtime);
  const settings = createGuestOauthStore(send, machine);
  let pending: Promise<void> | undefined;
  const load = () => {
    const read = () => loadGuestCatalogOnce(runtime, catalog, send);
    pending = pending ? pending.then(read) : read();
    return pending;
  };
  return { machine, directory, send, catalog, settings, load, reload: load };
}

import React from 'react';
import { create } from 'zustand';
import { MachineRequestError, readHub, readThisMachine, renameHub, type Hub } from '@/lib/locations/nodes-api';
import { captureRuntimeInstance, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { isVSCodeRuntime } from '@/lib/desktop';

type State = { hub: Hub | null; name: string; failed: boolean; legacy: boolean };
const initial: State = { hub: null, name: '', failed: false, legacy: false };
const useIdentity = create<State>(() => initial);
let loading: AbortController | undefined;

export async function refreshHub() {
  loading?.abort();
  const request = new AbortController();
  loading = request;
  const { signal } = request;
  try {
    const hub = await readHub(signal);
    if (!signal.aborted) useIdentity.setState({ hub, name: hub.name, failed: false, legacy: false });
  } catch (error) {
    if (signal.aborted) return;
    const legacy = error instanceof MachineRequestError && error.status === 404;
    const status = legacy ? await readThisMachine(signal).catch(() => null) : null;
    if (!signal.aborted) useIdentity.setState(state => ({ failed: true, legacy, name: state.name || status?.name || '' }));
  } finally {
    if (loading === request) loading = undefined;
  }
}

subscribeRuntimeEndpointChanged(() => {
  loading?.abort();
  loading = undefined;
  useIdentity.setState(initial);
});

export async function saveHubName(value: string) {
  const active = captureRuntimeInstance();
  const { name } = await renameHub(value);
  if (!active()) return;
  loading?.abort();
  useIdentity.setState(({ hub }) => ({ name, hub: hub && { ...hub, name } }));
}

const formatName = (name: string) => name ? `${name} (Hub)` : 'Hub';
export const currentHubName = () => formatName(useIdentity.getState().name);

export function useHubName() {
  const name = useIdentity(state => state.name);
  const failed = useIdentity(state => state.failed);
  React.useEffect(() => {
    if (!name && !failed && !loading && !isVSCodeRuntime()) void refreshHub();
  }, [failed, name]);
  return formatName(name);
}

export const useHub = () => useIdentity();

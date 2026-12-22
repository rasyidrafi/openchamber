import { create } from 'zustand';

import { captureRuntimeInstance } from '@/lib/runtime-switch';
import { useUIStore } from '@/stores/useUIStore';

type GuestInstallRequest = { source: string; confirmed: boolean };

type GuestInstallRequestState = {
  destination: (() => string | null) | null;
  request: (GuestInstallRequest & { isCurrent: () => boolean }) | null;
  take: () => GuestInstallRequest | null;
};

export const useGuestInstallRequestStore = create<GuestInstallRequestState>((set, get) => ({
  destination: null,
  request: null,
  take: () => {
    const { request } = get();
    if (!request) return null;
    set({ request: null });
    return request.isCurrent() ? { source: request.source, confirmed: request.confirmed } : null;
  },
}));

export const openMachineExtensions = (machine: string): void => {
  const current = captureRuntimeInstance();
  useGuestInstallRequestStore.setState({ destination: () => current() ? machine : null });
  useUIStore.getState().requestSettingsJump('extensions');
};

export const requestGuestInstall = (request: GuestInstallRequest): void => {
  useGuestInstallRequestStore.setState({ destination: null, request: { ...request, isCurrent: captureRuntimeInstance() } });
  const ui = useUIStore.getState();
  ui.setSettingsPage('extensions');
  ui.setSettingsDialogOpen(true);
};

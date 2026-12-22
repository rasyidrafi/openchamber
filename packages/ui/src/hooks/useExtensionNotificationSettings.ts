import React from 'react';

import { guestMay } from '@/lib/guests/capabilities';
import { setGuestNotifyEnabled } from '@/lib/guests/install';
import { useExtensionScope } from '@/components/sections/extensions/extensionScope';
import { reportSettingsSaveState } from '@/lib/persistence';

export function useExtensionNotificationSettings(machine: string) {
  const { catalog, send, reload } = useExtensionScope(machine);
  const guests = catalog(state => state.guests);
  const status = catalog(state => state.status);
  const failure = catalog(state => state.failure);
  React.useEffect(() => { if (machine !== 'local' || catalog.getState().status === 'idle') void reload(); }, [catalog, machine, reload]);
  const [busyGuestId, setBusyGuestId] = React.useState<string | null>(null);

  const notifyGuests = React.useMemo(
    () => guests.filter((guest) => guest.capabilities.requested.includes('notify') && guestMay(guest, 'notify')),
    [guests],
  );

  const toggleGuestNotify = React.useCallback(async (guestId: string, checked: boolean) => {
    setBusyGuestId(guestId);
    reportSettingsSaveState('saving');
    try {
      const saved = await setGuestNotifyEnabled(guestId, checked, send);
      if (!saved) {
        reportSettingsSaveState('error');
        return;
      }
      await reload();
      reportSettingsSaveState('saved');
    } catch {
      reportSettingsSaveState('error');
    } finally {
      setBusyGuestId((current) => (current === guestId ? null : current));
    }
  }, [reload, send]);

  return { notifyGuests, busyGuestId, toggleGuestNotify, status, failure, reload };
}

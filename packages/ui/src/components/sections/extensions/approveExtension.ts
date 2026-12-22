import { toast } from '@/components/ui';
import { guestNeedsApproval } from '@/lib/guests/capabilities';
import { approveGuestCapabilities } from '@/lib/guests/install';
import type { extensionScope } from './extensionScope';
import type { InstalledGuest } from '@/lib/guests/types';
import type { useI18n } from '@/lib/i18n';

type ApproveExtensionOptions = {
  scope: ReturnType<typeof extensionScope>;
  t: ReturnType<typeof useI18n>['t'];
  setApproval: (guest: InstalledGuest | null) => void;
  settle: () => void;
};

export const approveExtension = async (guest: InstalledGuest, { t, setApproval, settle, scope }: ApproveExtensionOptions): Promise<void> => {
  const result = await approveGuestCapabilities(guest, guest.capabilities.requested, scope.send);
  settle();
  if (result === 'stale') {
    await scope.reload();
    const current = scope.catalog.getState().guests.find((entry) => entry.id === guest.id);
    setApproval(current && guestNeedsApproval(current) ? current : null);
    toast.error(t('settings.extensions.toast.approvalStale'));
    return;
  }
  if (result !== 'ok') {
    toast.error(t('settings.extensions.toast.approveFailed'));
    return;
  }
  setApproval(null);
  toast.success(t('settings.extensions.toast.approved', { name: guest.name }));
  await scope.load();
};

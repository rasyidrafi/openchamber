import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { MachineCardActions } from './MachineCardActions';
import { Input } from '@/components/ui/input';
import { refreshHub, saveHubName, useHub, useHubName } from '@/hooks/useHub';
import { useI18n } from '@/lib/i18n';

export function HubCard() {
  const { t } = useI18n();
  const { hub, failed } = useHub();
  const label = useHubName();
  const [draft, edit] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(false);
  const save = async () => {
    if (!draft?.trim() || busy) return;
    setBusy(true);
    try { await saveHubName(draft.trim()); edit(null); }
    catch { setError(true); }
    finally { setBusy(false); }
  };
  return <div className="group/machine oc-tile flex min-w-0 flex-col gap-3 rounded-xl p-3.5">
    <div className="flex min-h-7 items-center gap-1.5">
      <Icon name="computer" className="size-4 shrink-0 text-muted-foreground" />
      <bdi className="truncate typography-ui-label font-medium" title={label}>{label}</bdi>
      {hub && !failed && <span className="size-1.5 shrink-0 rounded-full bg-[var(--status-success)]" />}
      <MachineCardActions name={label} disabled={!hub || failed || busy} rename={() => { edit(hub?.name ?? ''); setError(false); }} />
    </div>
    {failed ? <div role="status">{t('common.unavailable')} <Button variant="outline" size="sm" onClick={() => void refreshHub()}>{t('settings.machines.retry')}</Button></div> : hub && <>
      <div className="typography-meta text-muted-foreground">{hub.hostname} · {hub.version}</div>
      <div className="typography-meta text-muted-foreground">{hub.busy ? t('settings.machines.slots.running', { busy: hub.busy, total: hub.nodeAgentSlots }) : t('settings.machines.slots.idle', { total: hub.nodeAgentSlots })}</div>
    </>}
    <Dialog open={draft !== null} onOpenChange={open => { if (!open && !busy) edit(null); }}>
      <DialogContent className="max-w-sm"><DialogTitle>{t('settings.scope.rename')}</DialogTitle>
        <DialogDescription>{t('settings.scope.hostname', { name: hub?.hostname ?? '' })}</DialogDescription>
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); void save(); }}>
          <label className="block space-y-2 typography-ui-label">{t('settings.machines.name')}<Input required maxLength={80} value={draft ?? ''} disabled={busy} onChange={event => edit(event.target.value)} /></label>
          {error && <p role="alert">{t('settings.common.status.saveFailed')}</p>}
          <DialogFooter><Button variant="outline" type="button" disabled={busy} onClick={() => edit(null)}>{t('settings.common.actions.cancel')}</Button><Button type="submit" disabled={busy || !draft?.trim() || /\(hub\)$/i.test(draft.trim())}>{t('settings.common.actions.saveChanges')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}

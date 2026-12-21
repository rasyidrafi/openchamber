import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { refreshHub, saveHubName, useHub, useHubName } from '@/hooks/useHub';
import { useI18n } from '@/lib/i18n';
import { locationOf } from '@/lib/locations/location';
import { useProjectsStore } from '@/stores/useProjectsStore';

export function HubCard() {
  const { t } = useI18n();
  const { hub, failed } = useHub();
  const label = useHubName();
  const projects = useProjectsStore(state => state.projects);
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
  return <div className="oc-tile flex min-w-0 flex-col gap-3 rounded-xl p-3.5">
    <div className="flex items-center gap-1.5">
      <Icon name="computer" className="size-4 shrink-0 text-muted-foreground" />
      <bdi className="truncate typography-ui-label font-medium" title={label}>{label}</bdi>
      {hub && !failed && <span className="size-1.5 shrink-0 rounded-full bg-[var(--status-success)]" />}
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button className="ms-auto -me-1.5" size="xs" variant="ghost" disabled={!hub || failed} aria-label={t('settings.machines.actions', { name: label })}><Icon name="more" className="size-4" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end"><DropdownMenuItem onClick={() => { edit(hub?.name ?? ''); setError(false); }}><Icon name="edit" className="size-4" />{t('settings.scope.rename')}</DropdownMenuItem></DropdownMenuContent>
      </DropdownMenu>
    </div>
    {failed ? <div role="status">{t('common.unavailable')} <Button variant="outline" size="sm" onClick={() => void refreshHub()}>{t('settings.machines.retry')}</Button></div> : hub && <>
      <div className="typography-meta text-muted-foreground">{hub.hostname} · {hub.version}</div>
      <div className="typography-meta text-muted-foreground">{hub.busy ? t('settings.machines.slots.running', { busy: hub.busy, total: hub.nodeAgentSlots }) : t('settings.machines.slots.idle', { total: hub.nodeAgentSlots })}</div>
      <div className="flex flex-wrap gap-1.5">{projects.filter(p => locationOf(p.path).kind === 'local').map(p => <span key={p.id} title={p.path} className="oc-tile-inset inline-flex h-6 max-w-full items-center gap-1.5 rounded-md px-2 typography-meta"><Icon name="folder" className="size-3.5 shrink-0" /><bdi className="truncate">{p.label || p.path.split('/').pop() || p.path}</bdi></span>)}</div>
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

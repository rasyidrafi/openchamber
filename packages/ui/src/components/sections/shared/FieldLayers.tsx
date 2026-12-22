import React from 'react';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';

export function FieldLayers({ label, entries, apply, disabled }: {
  label: string;
  entries: { id: string; name: string; raw: string | number | boolean; value: string }[];
  apply: () => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const [confirm, setConfirm] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const hub = entries.find(entry => entry.id === 'local');
  const changed = entries.filter(entry => entry.raw !== hub?.raw);
  if (!hub || !changed.length) return null;
  const groups = new Map<typeof hub.raw, typeof entries>();
  for (const entry of entries) {
    const group = groups.get(entry.raw);
    if (group) group.push(entry);
    else groups.set(entry.raw, [entry]);
  }
  const hint = t('settings.scope.hint');
  return <>
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip disabled={open}><TooltipTrigger asChild><DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-5 shrink-0" aria-label={`${label}: ${hint}`}>
          <Icon name="stack" className="size-3.5 text-[var(--status-warning)]" />
        </Button>
      </DropdownMenuTrigger></TooltipTrigger><TooltipContent side="top">{hint}</TooltipContent></Tooltip>
      <DropdownMenuContent align="start" className="w-80 max-w-[calc(100vw-2rem)]">
        {[...groups].map(([raw, group]) => <div key={String(raw)} className="px-2 py-1.5">
          <div dir="auto" className="typography-ui-label whitespace-pre-wrap break-all">{group[0].value}</div>
          {group.map(entry => <div key={entry.id} className="flex items-center gap-1.5 typography-meta text-muted-foreground">
            <Icon name={entry.id === 'local' ? 'computer' : 'server'} className="size-3.5 shrink-0" /><bdi className="truncate">{entry.name}</bdi>
          </div>)}
        </div>)}
        <DropdownMenuItem disabled={disabled} onClick={() => setConfirm(true)} className="justify-center font-medium">{t('settings.scope.useHub')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <Dialog open={confirm} onOpenChange={setConfirm}><DialogContent className="max-w-md">
      <DialogTitle>{t('settings.scope.useHub')}</DialogTitle>
      <DialogDescription>{label} · <bdi>{hub.name}</bdi></DialogDescription>
      <div className="space-y-2 typography-ui-label whitespace-pre-wrap break-all">{changed.map(entry => <div key={entry.id}><bdi>{entry.name}</bdi>: <bdi>{entry.value}</bdi> → <bdi>{hub.value}</bdi></div>)}</div>
      <DialogFooter><Button variant="outline" onClick={() => setConfirm(false)}>{t('settings.common.actions.cancel')}</Button>
        <Button disabled={disabled} onClick={() => { setConfirm(false); apply(); }}>{t('settings.scope.useHub')}</Button>
      </DialogFooter>
    </DialogContent></Dialog>
  </>;
}

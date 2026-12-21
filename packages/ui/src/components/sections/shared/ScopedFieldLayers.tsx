import React from 'react';
import { Popover } from '@base-ui/react/popover';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { dropdownMenuPopupClass } from '@/components/ui/dropdown-menu.styles';
import { GlassRedrawGuard } from '@/components/ui/glass-redraw-guard';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import { useHeightMorphRef } from '@/lib/motion/useSizeMorph';
import { resolveScopedField } from '@/lib/settings/scoped-field';
import { cn } from '@/lib/utils';

export function ScopedFieldLayers<T>({ field, format }: { field: ReturnType<typeof resolveScopedField<T>>; format: (value: T) => string }) {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [container, setContainer] = React.useState<HTMLElement | null>(null);
  const popup = useHeightMorphRef();
  const mixed = field.state.kind === 'mixed';
  const label = t(mixed ? 'settings.library.scope.mixedHint' : 'settings.library.scope.layers');
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tooltip disabled={open}>
        <TooltipTrigger asChild>
          <Popover.Trigger aria-label={label}
            onPointerDownCapture={(event) => setContainer(event.currentTarget.closest('[data-slot="dialog-content"], [role="dialog"]'))}
            onFocusCapture={(event) => setContainer(event.currentTarget.closest('[data-slot="dialog-content"], [role="dialog"]'))}
            render={<Button variant="ghost" size="icon" className={cn('size-5 shrink-0 pointer-coarse:size-9', !mixed && !field.projectOverride && 'opacity-0 group-hover/scoped-field:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100')} />}>
            <Icon name="stack" className={cn('size-3.5', mixed ? 'text-[var(--status-warning)]' : field.projectOverride && 'text-[var(--primary-text)]')} />
          </Popover.Trigger>
        </TooltipTrigger>
        <TooltipContent side="top">{label}</TooltipContent>
      </Tooltip>
      <Popover.Portal container={container ?? undefined}>
        <Popover.Positioner align="start" sideOffset={4} className="z-[120]">
          <Popover.Popup ref={popup} aria-label={label} className={cn(dropdownMenuPopupClass, 'w-85 max-w-[calc(100vw-2rem)]')}>
            <div className="max-h-[min(24rem,var(--available-height))] overflow-y-auto">
              {field.groups.map(({ value, entries }) => {
                const text = format(value) || t('settings.libraryText.empty');
                return <details key={entries[0].id} className="group/layer">
                  <summary className="list-none rounded-lg px-2 py-1.5 hover:bg-interactive-hover focus-visible:bg-interactive-hover">
                    <span className="flex items-center gap-2 typography-ui-label"><span className="min-w-0 flex-1 truncate" dir="auto">{text}</span><Icon name="arrow-right-s" className="size-3 shrink-0 group-open/layer:rotate-90 rtl:group-open/layer:-rotate-90" /></span>
                    {entries.map((entry) => entry.status === 'ready' || entry.status === 'readOnly' ? (
                      <span className="flex items-center justify-between gap-2 typography-meta text-muted-foreground" key={entry.id}>
                        <span className="flex min-w-0 items-center gap-1.5"><Icon name={entry.id === 'local' ? 'computer' : 'server'} className="size-3.5 shrink-0" /><bdi className="truncate">{entry.label}</bdi></span>
                        <span>{t(entry.source === 'project' ? 'settings.common.scope.project' : entry.source === 'environment' ? 'settings.library.scope.environment' : 'settings.library.scope.default')}{entry.status === 'readOnly' && ` · ${t('settings.library.scope.readOnly')}`}</span>
                      </span>
                    ) : null)}
                  </summary>
                  <div dir="auto" className="oc-ui-start-align max-h-32 overflow-y-auto whitespace-pre-wrap break-words px-2 py-1.5 typography-meta">{text}</div>
                </details>;
              })}
              {field.unavailable.map((entry) => <p className="px-2 py-1.5 typography-meta text-muted-foreground" key={entry.id}><bdi>{entry.label}</bdi>: {t(entry.status === 'missing' ? 'settings.libraryText.missing' : 'common.unavailable')}</p>)}
            </div>
            <GlassRedrawGuard />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

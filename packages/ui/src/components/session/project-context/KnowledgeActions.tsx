import React from 'react';

import { Icon } from '@/components/icon/Icon';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu';
import { useI18n } from '@/lib/i18n';
import { usePinAttachLabel } from './useSessionKnowledgePins';
import { cn } from '@/lib/utils';
import { KNOWLEDGE_ICON_BUTTON_CLASS, useKnowledgeRevealClass } from './knowledgeRowStyle';

export const KnowledgePinToggle: React.FC<{
  pinned: boolean;
  onToggle: () => void;
  alwaysVisible?: boolean;
}> = ({ pinned, onToggle, alwaysVisible = false }) => {
  const { t } = useI18n();
  const hoverReveal = useKnowledgeRevealClass();
  const reveal = alwaysVisible ? '' : hoverReveal;
  const attach = usePinAttachLabel();
  const label = pinned
    ? t('rightSidebar.contextNotesTodo.pin.detach')
    : attach;
  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(KNOWLEDGE_ICON_BUTTON_CLASS, reveal)}
      aria-pressed={pinned}
      aria-label={label}
      data-row-tooltip={label}
    >
      <Icon name={pinned ? 'pushpin-2-fill' : 'pushpin-2'} className="h-3.5 w-3.5" />
    </button>
  );
};

export type KnowledgeMenuItem = {
  id: string;
  label: string;
  hint?: string;
  destructive?: boolean;
  disabled?: boolean;
  onSelect: () => void;
};

export const KnowledgeRowActions: React.FC<{
  items: KnowledgeMenuItem[];
  disabled?: boolean;
}> = ({ items, disabled }) => {
  const reveal = useKnowledgeRevealClass();
  if (!reveal) return <KnowledgeMenu items={items} disabled={disabled} alwaysVisible />;
  const more = items.some(({ id }) => id !== 'edit' && id !== 'delete');
  return (
    <>
      {items.map(({ id, label, onSelect, disabled: unavailable }) => id === 'edit' || id === 'delete' ? (
        <button
          key={id}
          type="button"
          disabled={disabled || unavailable}
          onClick={onSelect}
          aria-label={label}
          data-row-tooltip={label}
          className={cn(KNOWLEDGE_ICON_BUTTON_CLASS, reveal, 'hidden pointer-fine:inline-flex',
            id === 'delete' && 'hover:text-destructive focus-visible:text-destructive')}
        >
          <Icon name={id === 'edit' ? 'edit-2' : 'delete-bin'} className="size-3.5" />
        </button>
      ) : null)}
      <KnowledgeMenu items={items} disabled={disabled} showOnHover={more} />
    </>
  );
};

export const KnowledgeMenu: React.FC<{
  items: KnowledgeMenuItem[];
  disabled?: boolean;
  alwaysVisible?: boolean;
  showOnHover?: boolean;
}> = ({ items, disabled, alwaysVisible = false, showOnHover = false }) => {
  const { t } = useI18n();
  const hoverReveal = useKnowledgeRevealClass();
  const reveal = alwaysVisible ? '' : cn(hoverReveal, !showOnHover && 'pointer-fine:hidden');
  const label = t('rightSidebar.contextNotesTodo.actions.more');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={cn(KNOWLEDGE_ICON_BUTTON_CLASS, reveal)}
          aria-label={label}
          data-row-tooltip={label}
        >
          <Icon name="more" className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {items.map((item) => (
          <DropdownMenuItem
            key={item.id}
            variant={item.destructive ? 'destructive' : 'default'}
            disabled={item.disabled}
            title={item.hint}
            onClick={item.onSelect}
          >
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export const KnowledgeRowContextMenu: React.FC<{
  items: KnowledgeMenuItem[];
  disabled?: boolean;
  render: React.ReactElement;
  children: React.ReactNode;
}> = ({ items, disabled, render, children }) => (
  <ContextMenu disabled={disabled}>
    <ContextMenuTrigger render={render}>{children}</ContextMenuTrigger>
    <ContextMenuContent className="min-w-48">
      {items.map((item) => (
        <ContextMenuItem
          key={item.id}
          className={item.destructive ? 'text-destructive focus:text-destructive' : undefined}
          disabled={item.disabled}
          title={item.hint}
          onClick={item.onSelect}
        >
          {item.label}
        </ContextMenuItem>
      ))}
    </ContextMenuContent>
  </ContextMenu>
);

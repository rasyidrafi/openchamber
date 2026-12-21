import React from 'react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu';
import { useSettingsSnippetsStore } from '@/stores/useSnippetsStore';
import { useShallow } from 'zustand/react/shallow';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { cn } from '@/lib/utils';
import type { Snippet } from '@/types/snippet';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { SETTINGS_SECTION_TITLE_CLASS } from '@/components/sections/shared/SettingsSection';
import { uniqueSnippetName } from '@/lib/snippetNames';
import { LibraryPageTargets } from '@/hooks/useLibraryBulkScope';
import { listEnvironmentSnippets } from '@/lib/settings/library-snippet-fields';
import { useLibraryRead } from '@/hooks/useLibraryRead';
import { useUIStore } from '@/stores/useUIStore';
import { selectScopedSnippet, useScopedSnippetSelection } from './scopedSnippetSelection';

interface SnippetsSidebarProps {
  onItemSelect?: () => void;
}

export const SnippetsSidebar: React.FC<SnippetsSidebarProps> = ({ onItemSelect }) => {
  const scope = React.useContext(LibraryPageTargets);
  return scope ? <ScopedSnippetsSidebar scope={scope} onItemSelect={onItemSelect} /> : <SingleSnippetsSidebar onItemSelect={onItemSelect} />;
};

function ScopedSnippetsSidebar({ scope, onItemSelect }: SnippetsSidebarProps & { scope: NonNullable<React.ContextType<typeof LibraryPageTargets>> }) {
  const { t } = useI18n();
  const selection = useScopedSnippetSelection(scope.setFieldDirty);
  const dirty = useUIStore((s) => s.libraryDraftDirty);
  const { targets } = scope;
  const read = React.useCallback((signal: AbortSignal) => Promise.all(targets.map(async (target) => {
    try { return { target, items: await listEnvironmentSnippets(target, signal) }; }
    catch { return { target, items: null }; }
  })), [targets]);
  const { value, reload } = useLibraryRead(targets.length ? read : null);
  const items = new Map<string, { name: string; source: 'project' | 'global' }>();
  for (const result of value ?? []) {
    for (const item of result.items ?? []) {
      const key = item.name.toLowerCase();
      if (!items.has(key) || item.source === 'project') items.set(key, item);
    }
  }
  const sorted = [...items.values()].sort((a, b) => a.name.localeCompare(b.name));
  return <div className="flex h-full flex-col bg-background">
    <div className="border-b px-3 pt-4 pb-3">
      <h2 className={`${SETTINGS_SECTION_TITLE_CLASS} mb-3`}>{t('settings.snippets.sidebar.title')}</h2>
      <div className="flex items-center justify-between gap-2">
        <span className="typography-meta text-muted-foreground">{t('settings.snippets.sidebar.total', { count: items.size })}</span>
        <Button disabled size="sm" variant="ghost" data-settings-item="snippets.create" aria-label={t('settings.snippets.sidebar.actions.create')}><Icon name="add" className="size-3.5" /></Button>
      </div>
      <p className="typography-meta text-muted-foreground">{t('settings.snippets.scope.identityLocked')}</p>
    </div>
    <ScrollableOverlay outerClassName="flex-1 min-h-0" className="space-y-3 px-3 py-2">
      {(['project', 'global'] as const).map((source) => {
        const group = sorted.filter((item) => item.source === source);
        return group.length > 0 && <div key={source} className="space-y-1">
          <div className="oc-group-label px-1.5 pt-1 typography-micro">{t(source === 'project' ? 'settings.common.scope.project' : 'settings.common.scope.global')}</div>
          {group.map(({ name }) => <button key={name} type="button" disabled={dirty && selection !== name.toLowerCase()} onClick={() => {
            if (useUIStore.getState().libraryDraftDirty && selection !== name.toLowerCase()) return;
            selectScopedSnippet(scope.setFieldDirty, name.toLowerCase());
            onItemSelect?.();
          }} className={cn('flex w-full items-center rounded-md px-1.5 py-1 text-start typography-ui-label', selection === name.toLowerCase() ? 'bg-interactive-selection' : 'hover:bg-interactive-hover')}><bdi>#{name}</bdi></button>)}
        </div>;
      })}
      {value?.some(({ items }) => items === null) && <div role="status" className="space-y-1 typography-meta text-muted-foreground">
        {value.filter(({ items }) => items === null).map(({ target }) => <p key={target.machine ?? 'local'}><bdi>{target.label}</bdi>: {t('common.unavailable')}</p>)}
        <Button size="sm" variant="outline" onClick={reload}>{t('settings.machines.retry')}</Button>
      </div>}
    </ScrollableOverlay>
  </div>;
}

const SingleSnippetsSidebar: React.FC<SnippetsSidebarProps> = ({ onItemSelect }) => {
  const useSnippetsStore = useSettingsSnippetsStore();
  const { t } = useI18n();
  const [confirmDeleteSnippet, setConfirmDeleteSnippet] = React.useState<Snippet | null>(null);
  const [openMenuName, setOpenMenuName] = React.useState<string | null>(null);
  const [rightClickMenuName, setRightClickMenuName] = React.useState<string | null>(null);
  const [pendingSwitch, setPendingSwitch] = React.useState<(() => void) | null>(null);
  const { selectedSnippetName, snippets, hasUnsavedChanges, setSelectedSnippet, setSnippetDraft, deleteSnippet, loadSnippets } = useSnippetsStore(useShallow((s) => ({
    selectedSnippetName: s.selectedSnippetName,
    snippets: s.snippets,
    hasUnsavedChanges: Boolean(s.editorDraft) || s.hasUnsavedChanges,
    setSelectedSnippet: s.setSelectedSnippet,
    setSnippetDraft: s.setSnippetDraft,
    deleteSnippet: s.deleteSnippet,
    loadSnippets: s.loadSnippets,
  })));

  const switchTo = (open: () => void) => {
    if (hasUnsavedChanges) {
      setPendingSwitch(() => open);
      return;
    }
    open();
  };

  React.useEffect(() => {
    loadSnippets();
  }, [loadSnippets]);

  const handleCreateNew = () => switchTo(() => {
    const name = uniqueSnippetName('new-snippet', snippets);
    setSnippetDraft({ name, scope: 'global' });
    setSelectedSnippet(name);
    onItemSelect?.();
  });

  const handleSelect = (name: string) => {
    if (name === selectedSnippetName) {
      onItemSelect?.();
      return;
    }
    switchTo(() => {
      setSnippetDraft(null);
      setSelectedSnippet(name);
      onItemSelect?.();
    });
  };

  const handleDelete = async () => {
    if (!confirmDeleteSnippet) return;
    const success = await deleteSnippet(confirmDeleteSnippet.name);
    if (success) {
      toast.success(t('settings.snippets.sidebar.toast.deleted'));
      setConfirmDeleteSnippet(null);
    } else {
      toast.error(t('settings.snippets.sidebar.toast.deleteFailed'));
    }
  };

  const groups = React.useMemo(() => {
    const sorted = [...snippets].sort((a, b) => a.name.localeCompare(b.name));
    return [
      { scope: 'project' as const, snippets: sorted.filter((snippet) => snippet.source === 'project') },
      { scope: 'global' as const, snippets: sorted.filter((snippet) => snippet.source === 'global') },
    ].filter((group) => group.snippets.length > 0);
  }, [snippets]);

  return (
    <div className={cn('flex h-full flex-col', 'bg-background')}>
      <div className="border-b px-3 pt-4 pb-3">
        <h2 className={`${SETTINGS_SECTION_TITLE_CLASS} mb-3`}>{t('settings.snippets.sidebar.title')}</h2>
        <div className="flex items-center justify-between gap-2">
          <span className="typography-meta text-muted-foreground">{t('settings.snippets.sidebar.total', { count: snippets.length })}</span>
          <Button size="sm" data-settings-item="snippets.create" variant="ghost" className="h-7 w-7 px-0 -my-1 text-muted-foreground" onClick={handleCreateNew} aria-label={t('settings.snippets.sidebar.actions.create')}>
            <Icon name="add" className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <ScrollableOverlay outerClassName="flex-1 min-h-0" className="space-y-3 px-3 py-2">
        {groups.map((group) => (
          <div key={group.scope} className="space-y-1">
            <div className="oc-group-label px-1.5 pt-1 typography-micro">
              {group.scope === 'project' ? t('settings.common.scope.project') : t('settings.common.scope.global')}
            </div>
            {group.snippets.map((snippet) => (
              <ContextMenu key={`${snippet.source}:${snippet.filePath}`} open={rightClickMenuName === snippet.name} onOpenChange={(open) => setRightClickMenuName(open ? snippet.name : null)}>
                <ContextMenuTrigger render={<div className={cn('group relative flex items-center rounded-md px-1.5 py-1 transition-all duration-200 select-none', selectedSnippetName === snippet.name ? 'bg-interactive-selection' : 'hover:bg-interactive-hover')} onContextMenu={(event) => { event.preventDefault(); setRightClickMenuName(snippet.name); }} />}>
                <button onClick={() => handleSelect(snippet.name)} className="flex min-w-0 flex-1 flex-col gap-0 rounded-sm text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="typography-ui-label font-normal truncate text-foreground">#{snippet.name}</span>
                  <div className="typography-micro text-muted-foreground oc-truncate leading-tight">
                    {snippet.description || snippet.content.replace(/\s+/g, ' ').substring(0, 80)}
                  </div>
                </button>
                <DropdownMenu open={openMenuName === snippet.name} onOpenChange={(open) => { if (open) setRightClickMenuName(null); setOpenMenuName(open ? snippet.name : null); }}>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="ghost" className="h-6 w-6 px-0 flex-shrink-0 -me-1 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 pointer-fine:hidden" aria-label={t('settings.snippets.sidebar.actions.more', { name: snippet.name })}>
                      <Icon name="more" className="h-3.5 w-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-fit min-w-20">
                    <DropdownMenuItem onClick={(e) => { e.stopPropagation(); setConfirmDeleteSnippet(snippet); }} className="text-destructive focus:text-destructive">
                      <Icon name="delete-bin" className="h-4 w-4 me-px" />
                      {t('settings.common.actions.delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                </ContextMenuTrigger>
                <ContextMenuContent className="w-fit min-w-20">
                  <ContextMenuItem onClick={(e) => { e.stopPropagation(); setConfirmDeleteSnippet(snippet); }} className="text-destructive focus:text-destructive">
                    <Icon name="delete-bin" className="h-4 w-4 me-px" />
                    {t('settings.common.actions.delete')}
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            ))}
          </div>
        ))}
      </ScrollableOverlay>

      <Dialog open={pendingSwitch !== null} onOpenChange={(open) => { if (!open) setPendingSwitch(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('settings.snippets.sidebar.dialog.discardTitle')}</DialogTitle>
            <DialogDescription>{t('settings.snippets.sidebar.dialog.discardDescription', { name: selectedSnippetName ?? '' })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button size="sm" variant="ghost" onClick={() => setPendingSwitch(null)}>{t('settings.common.actions.cancel')}</Button>
            <Button
              size="sm"
              onClick={() => {
                const open = pendingSwitch;
                setPendingSwitch(null);
                open?.();
              }}
            >
              {t('settings.snippets.sidebar.dialog.discard')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmDeleteSnippet !== null} onOpenChange={(open) => { if (!open) setConfirmDeleteSnippet(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('settings.snippets.sidebar.dialog.deleteTitle')}</DialogTitle>
            <DialogDescription>{t('settings.snippets.sidebar.dialog.deleteDescription', { name: confirmDeleteSnippet?.name ?? '' })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button size="sm" variant="ghost" onClick={() => setConfirmDeleteSnippet(null)}>{t('settings.common.actions.cancel')}</Button>
            <Button size="sm" onClick={handleDelete}>{t('settings.common.actions.delete')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

import React from 'react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useConfirmSnippetReplacement } from '@/components/sections/snippets/useConfirmSnippetReplacement';
import { useI18n } from '@/lib/i18n';
import { locationOf } from '@/lib/locations/location';
import { useNodesStore } from '@/lib/locations/nodes-store';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import type { LibraryBulkProps, LibraryPage } from '@/lib/settings/library-target';
import { captureSettingsTarget, selectSettingsTarget, SettingsTargetAreaContext, SettingsTargetSelection, useSettingsTarget } from '@/lib/settings/machine-target';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { SettingsProjectSelector } from './SettingsProjectSelector';
import { LibraryPageTargets, useLibraryBulkEditorGuard, useLibraryBulkScope } from '@/hooks/useLibraryBulkScope';

const ALL = 'all';
const LOCAL = 'local';
const GLOBAL = 'global';

export function LibrarySettingsScope({ page, bulk, bulkProject, dirty, setBulk, setBulkProject, setDirty, children }: {
  page: LibraryPage;
  bulk: boolean;
  bulkProject: string | null;
  dirty: boolean;
  setBulk: (bulk: boolean) => void;
  setBulkProject: (path: string | null) => void;
  setDirty: (dirty: boolean) => void;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  const target = useSettingsTarget('library');
  const nodes = useNodesStore((state) => state.nodes);
  const select = React.useContext(SettingsTargetSelection);
  const { confirmReplacement, dialog } = useConfirmSnippetReplacement();
  const projects = useProjectsStore((state) => state.projects);
  const localProjects = projects.filter((project) => locationOf(project.path).kind === 'local');
  const selected = localProjects.find((project) => project.path === bulkProject);
  const changeMachine = async (value: string | null) => {
    if (!value || dirty) return;
    const current = captureSettingsTarget('library');
    const runtimeActive = captureRuntimeInstance();
    if (value === ALL) {
      if (bulk || !await confirmReplacement() || !current() || !runtimeActive()) return;
      const source = target.machine && target.directory
        ? useNodesStore.getState().nodes.get(target.machine)?.projects.find((project) => project.directory === target.directory)
        : undefined;
      const links = source ? localProjects.filter(({ path }) => source.hubProjectDirectory === path || source.hubProjectDirectories.includes(path)) : [];
      setBulkProject(links.length === 1 ? links[0].path : target.directory);
      selectSettingsTarget('library', target.machine, target.directory);
      setBulk(true);
      return;
    }
    const machine = value === LOCAL ? null : value;
    if (bulk) {
      setBulk(false);
      selectSettingsTarget('library', machine, machine === null && selected ? selected.path : null);
      return;
    }
    if (machine !== target.machine) select?.('library', machine, null);
  };
  const localLabel = t('settings.machines.thisComputer');
  const allProjectsLabel = t('sessions.sidebar.header.projectDisplay.all');
  const machineLabel = bulk ? t('settings.library.scope.allEnvironments') : target.machine ? nodes.get(target.machine)?.name || target.machine : localLabel;
  return (
    <div className="flex h-full w-full min-h-0 min-w-0 flex-1 flex-col">
      <div className="@container shrink-0 space-y-2 px-4 py-3">
        <div className="grid grid-cols-2 items-end gap-x-3 @md:flex @md:items-center">
        <div className="flex min-w-0 flex-col gap-1 @md:flex-row @md:items-center @md:gap-2">
          <span className="typography-meta text-muted-foreground @md:hidden">{t('settings.common.scope.project')}</span>
          <span className="hidden shrink-0 typography-ui-label text-muted-foreground @md:inline">{t('settings.library.scope.applying')}</span>
          {bulk ? (
            <Select value={bulkProject ?? GLOBAL} onValueChange={(value) => { if (value && !dirty) setBulkProject(value === GLOBAL ? null : value); }}>
              <SelectTrigger disabled={dirty} aria-label={t('settings.common.scope.project')} className="w-full min-w-0 @md:w-fit @md:max-w-48 pointer-coarse:min-h-11">
                <SelectValue>{selected?.label || selected?.path || bulkProject || allProjectsLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent fitContent>
                <SelectItem value={GLOBAL}>{allProjectsLabel}</SelectItem>
                {localProjects.map((project) => <SelectItem key={project.path} value={project.path}><span dir="auto">{project.label || project.path}</span></SelectItem>)}
              </SelectContent>
            </Select>
          ) : target.directories.length || target.directory ? <SettingsTargetAreaContext.Provider value="library"><SettingsProjectSelector className="min-w-0 @md:max-w-48" globalLabel={allProjectsLabel} /></SettingsTargetAreaContext.Provider> : (
            <Select value={GLOBAL}>
              <SelectTrigger aria-label={t('settings.common.scope.project')} className="w-full min-w-0 @md:w-fit pointer-coarse:min-h-11"><SelectValue>{allProjectsLabel}</SelectValue></SelectTrigger>
              <SelectContent><SelectItem value={GLOBAL}>{allProjectsLabel}</SelectItem></SelectContent>
            </Select>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-1 @md:flex-row @md:items-center @md:gap-2">
          <span className="typography-meta text-muted-foreground @md:hidden">{t('settings.library.scope.environment')}</span>
          <span className="hidden shrink-0 typography-ui-label text-muted-foreground @md:inline">{t('settings.library.scope.across')}</span>
          <Select value={bulk ? ALL : target.machine ?? LOCAL} onValueChange={(value) => { void changeMachine(value); }}>
            <SelectTrigger aria-label={t('settings.library.scope.environment')} disabled={dirty} className="w-full min-w-0 @md:w-fit @md:max-w-48 pointer-coarse:min-h-11">
              <SelectValue>{machineLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent fitContent>
              {nodes.size > 0 || bulk ? <SelectItem value={ALL}>{t('settings.library.scope.allEnvironments')}</SelectItem> : null}
              <SelectItem value={LOCAL}>{localLabel}</SelectItem>
              {[...nodes.values()].map((node) => <SelectItem key={node.id} value={node.id} disabled={node.reach !== 'online'}><span dir="auto">{node.name || node.id}</span></SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        {bulk ? <BulkScope key={JSON.stringify([page, bulkProject])} projectPath={bulkProject} projectId={selected?.id ?? null} dirty={dirty} setDirty={setDirty}>{children}</BulkScope> : children}
      </div>
      {dialog}
    </div>
  );
}

function BulkScope({ projectPath, projectId, dirty, setDirty, children }: {
  projectPath: string | null;
  projectId: string | null;
  dirty: boolean;
  setDirty: (dirty: boolean) => void;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  const { snapshot, blocked, missingProject, showUnknown, problems, retry, assertCurrent } = useLibraryBulkScope({
    projectPath, projectId, dirty, localLabel: t('settings.machines.thisComputer'),
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      {blocked && <div role="status" className="shrink-0 space-y-2 px-4 py-2 typography-ui text-muted-foreground">
        {missingProject ? <p>{t('settings.library.scope.projectUnknown')}</p> : showUnknown ? <p>{t('settings.library.scope.unknown')}</p> : problems.map(({ machine, label, reason }) => (
          <p key={machine}><bdi>{label}</bdi>{': '}{t(`settings.library.scope.${reason}`)}</p>
        ))}
        <Button variant="outline" size="sm" onClick={retry}>{t('settings.machines.retry')}</Button>
      </div>}
      <InlineBulkEditor key={snapshot?.key} targets={snapshot?.targets ?? []} blocked={blocked} setDirty={setDirty} assertCurrent={assertCurrent}>{children}</InlineBulkEditor>
    </div>
  );
}

function InlineBulkEditor({ targets, blocked, setDirty, assertCurrent, children }: LibraryBulkProps & { children: React.ReactNode }) {
  const { setDirty: setMountedDirty, assertCurrent: assertMounted } = useLibraryBulkEditorGuard(setDirty, assertCurrent);
  const editing = React.useRef(new Set<string>());
  const setFieldDirty = React.useCallback((field: string, dirty: boolean) => {
    if (dirty) editing.current.add(field);
    else editing.current.delete(field);
    setMountedDirty(editing.current.size > 0);
  }, [setMountedDirty]);
  return <LibraryPageTargets.Provider value={{ targets, blocked, assertCurrent: assertMounted, setFieldDirty }}>{children}</LibraryPageTargets.Provider>;
}

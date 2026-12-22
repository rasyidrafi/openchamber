import React from 'react';
import { Button } from '@/components/ui/button';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Select, SelectContent, SelectItem } from '@/components/ui/select';
import { Icon } from '@/components/icon/Icon';
import { useConfirmSnippetReplacement } from '@/components/sections/snippets/useConfirmSnippetReplacement';
import { LibraryBulkCatalog } from '@/components/sections/skills/catalog/LibraryBulkCatalog';
import { useI18n } from '@/lib/i18n';
import { locationOf } from '@/lib/locations/location';
import { useNodesStore } from '@/lib/locations/nodes-store';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import type { LibraryPage, LibraryTarget } from '@/lib/settings/library-target';
import { captureSettingsTarget, selectSettingsTarget, SettingsTargetAreaContext, SettingsTargetSelection, useSettingsTarget } from '@/lib/settings/machine-target';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { SettingsProjectSelector } from './SettingsProjectSelector';
import { SettingsPageLayout, SettingsScopeLayout } from './SettingsPageLayout';
import { SettingsGridScope } from './SettingsGridScope';
import { MachineSelect, SettingsScopeBar, SettingsScopeControls, SettingsScopeLabel, SettingsScopeTrigger } from './SettingsScopeBar';
import { useHubName } from '@/hooks/useHub';
import { LibraryBulkText } from './LibraryBulkText';
import { useLibraryBulkEditorGuard, useLibraryBulkScope } from '@/hooks/useLibraryBulkScope';

const ALL = 'all';
const LOCAL = 'local';
const GLOBAL = 'global';

export function LibrarySettingsScope({ page, layout, bulk, bulkProject, dirty, setBulk, setBulkProject, setDirty, children }: {
  page: LibraryPage;
  layout: 'form' | 'split';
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
  const allProjectsLabel = t('settings.common.scope.global');
  const projectLabel = (name: string) => <SettingsScopeLabel icon={<Icon name="folder" className="h-3.5 w-3.5 shrink-0" />}>{name}</SettingsScopeLabel>;
  const projectScoped = Boolean(bulk ? bulkProject : target.directory);
  const catalog = page === 'skills.catalog';
  const preferred = target.preferredProject;
  const checkout = bulk ? selected?.path ?? localProjects.find(project => project.path === preferred)?.path ?? localProjects[0]?.path
    : preferred && target.directories.includes(preferred) ? preferred : target.directories[0];
  const toggle = () => {
    if (dirty) return;
    const next = projectScoped ? null : checkout ?? null;
    if (bulk) setBulkProject(next);
    else select?.('library', target.machine, next);
  };
  const header = (
    <SettingsScopeControls edge={!catalog} project={projectScoped} disabled={dirty} onToggle={projectScoped || checkout ? toggle : undefined}>
        <SettingsScopeBar project={!projectScoped ? null : bulk ? (
            <Select value={bulkProject ?? GLOBAL} onValueChange={(value) => { if (value && !dirty) setBulkProject(value === GLOBAL ? null : value); }}>
              <SettingsScopeTrigger disabled={dirty} aria-label={t('settings.common.scope.project')}>
                {projectLabel(selected?.label || selected?.path || bulkProject || allProjectsLabel)}
              </SettingsScopeTrigger>
              <SelectContent fitContent>
                <SelectItem value={GLOBAL}>{projectLabel(allProjectsLabel)}</SelectItem>
                {localProjects.map((project) => <SelectItem key={project.path} value={project.path}>{projectLabel(project.label || project.path)}</SelectItem>)}
              </SelectContent>
            </Select>
          ) : <SettingsTargetAreaContext.Provider value="library"><SettingsProjectSelector className="min-w-0 max-w-48" /></SettingsTargetAreaContext.Provider>}
          machine={nodes.size || target.machine || bulk ? <MachineSelect bulk nodes={[...nodes.values()]} value={bulk ? ALL : target.machine ?? LOCAL} disabled={dirty} onChange={changeMachine} /> : null} />
    </SettingsScopeControls>
  );
  const content = bulk ? <BulkScope key={JSON.stringify([page, bulkProject])} page={page} projectPath={bulkProject} projectId={selected?.id ?? null} dirty={dirty} setDirty={setDirty} /> : children;
  return <>
    {catalog ? <SettingsGridScope.Provider value={header}>
      {bulk ? <SettingsPageLayout title={t('settings.skills.catalog.page.title')} namedBySidebar>{header}{content}</SettingsPageLayout> : content}
    </SettingsGridScope.Provider> : <SettingsScopeLayout layout={bulk ? 'bulk' : layout} header={header}>{content}</SettingsScopeLayout>}
    {dialog}
  </>;
}

function BulkScope({ page, projectPath, projectId, dirty, setDirty }: {
  page: LibraryPage;
  projectPath: string | null;
  projectId: string | null;
  dirty: boolean;
  setDirty: (dirty: boolean) => void;
}) {
  const { t } = useI18n();
  const { snapshot, blocked, missingProject, showUnknown, problems, retry, assertCurrent } = useLibraryBulkScope({
    projectPath, projectId, dirty, localLabel: useHubName(),
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      {blocked && <div role="status" className="shrink-0 space-y-2 px-4 py-2 typography-ui text-muted-foreground">
        {missingProject ? <p>{t('settings.library.scope.projectUnknown')}</p> : showUnknown ? <p>{t('settings.library.scope.unknown')}</p> : problems.map(({ machine, label, reason }) => (
          <p key={machine}><bdi>{label}</bdi>{': '}{t(`settings.library.scope.${reason}`)}</p>
        ))}
        <Button variant="outline" size="sm" onClick={retry}>{t('settings.machines.retry')}</Button>
      </div>}
      {snapshot && <BulkEditor key={snapshot.key} page={page} snapshot={snapshot} blocked={blocked} setDirty={setDirty} assertCurrent={assertCurrent} />}
    </div>
  );
}

function BulkEditor({ page, snapshot, blocked, setDirty, assertCurrent }: {
  page: LibraryPage;
  snapshot: { targets: readonly LibraryTarget[] };
  blocked: boolean;
  setDirty: (dirty: boolean) => void;
  assertCurrent: () => void;
}) {
  const guard = useLibraryBulkEditorGuard(setDirty, assertCurrent);
  const props = { targets: snapshot.targets, blocked, ...guard };
  if (page === 'skills.catalog') return <LibraryBulkCatalog {...props} />;
  return (
    <ScrollableOverlay outerClassName="min-h-0 min-w-0 flex-1" disableHorizontal>
      <div className="px-4 py-3">
        <LibraryBulkText {...props} kind={page === 'skills.installed' ? 'skills' : page} />
      </div>
    </ScrollableOverlay>
  );
}

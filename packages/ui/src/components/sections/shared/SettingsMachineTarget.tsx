import React from 'react';
import { useHubName } from '@/hooks/useHub';
import { useMachines } from '@/hooks/useMachines';
import { SettingsProjectSelector } from './SettingsProjectSelector';
import { SettingsGridScope } from './SettingsGridScope';
import { SettingsScopeLayout } from './SettingsPageLayout';
import { MachineSelect, SettingsScopeBar, SettingsScopeControls } from './SettingsScopeBar';
import { MachineCredentialLock, useMachineSettingsSupport } from '@/hooks/useMachineSettingsSupport';
import { SettingsDirectoryContext, useSettingsDirectory } from '@/hooks/useSettingsDirectory';
import { clearSettingsEditor, useSettingsEditorCatalog, type EditorCatalog } from '@/hooks/useSettingsPageTarget';
import { GuestMachine } from '@/lib/guests/GuestMachine';
import { useNodesStore } from '@/lib/locations/nodes-store';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { SettingsTargetSelection, SettingsTargetAreaContext, type SettingsTargetArea, useSettingsTarget } from '@/lib/settings/machine-target';
import { retryMachine } from '@/lib/locations/nodes-api';
import { refreshRecentGlobalSessions } from '@/stores/useGlobalSessionsStore';
import { type MachineUnavailableReason, SettingsMachineUnavailable } from './SettingsMachineUnavailable';

type BulkEditor = { all: boolean; setAll: (all: boolean) => void; busy: boolean; editor: React.ReactNode };

export function SettingsMachineTarget({ area, children, scope, layout, bulk, initialProject }: { area: SettingsTargetArea | null; children: React.ReactNode; scope: 'checkout' | 'machine' | 'grid' | EditorCatalog; layout: 'form' | 'split'; bulk?: BulkEditor; initialProject?: boolean }) {
  if (!area) return children;
  if (area === 'library') return <SettingsTargetAreaContext.Provider value={area}>
    <LibraryScope grid={scope === 'grid'} layout={layout}>
      <MachineTargetGate area={area} scope="checkout">{children}</MachineTargetGate>
    </LibraryScope>
  </SettingsTargetAreaContext.Provider>;
  if (scope !== 'checkout' && scope !== 'machine') return <GlobalFirstTarget key={scope} initialProject={initialProject} catalog={scope === 'grid' ? undefined : scope} layout={layout}>{children}</GlobalFirstTarget>;
  if (area === 'usage') return <SettingsPageScope area={area} layout={layout}>{children}</SettingsPageScope>;
  const checkout = area !== 'git' && scope === 'checkout';
  const content = <MachineTargetGate area={area} scope={checkout ? 'checkout' : 'machine'}>{children}</MachineTargetGate>;
  return <SettingsTargetAreaContext.Provider value={area}>
    <SettingsPageScope area={area} layout={layout} checkout={checkout} bulk={bulk}>{content}</SettingsPageScope>
  </SettingsTargetAreaContext.Provider>;
}

function LibraryScope({ grid, layout, children }: { grid: boolean; layout: 'form' | 'split'; children: React.ReactNode }) {
  const target = useSettingsTarget('library');
  const select = React.useContext(SettingsTargetSelection);
  const project = !!target.directory;
  const bar = useScopeBar('library', project, target);
  const preferred = target.preferredProject;
  const checkout = preferred && target.directories.includes(preferred) ? preferred : target.directories[0];
  const toggle = project || checkout ? () => select?.('library', target.machine, project ? null : checkout) : undefined;
  if (!bar && !toggle) return children;
  const header = <SettingsScopeControls edge={!grid} project={project} onToggle={toggle}>{bar}</SettingsScopeControls>;
  return grid ? <SettingsGridScope.Provider value={header}>{children}</SettingsGridScope.Provider>
    : <SettingsScopeLayout layout={layout} header={header}>{children}</SettingsScopeLayout>;
}

function SettingsEditorContent({ catalog, children }: { catalog: EditorCatalog; children: React.ReactNode }) {
  useSettingsEditorCatalog(catalog);
  return children;
}

function GlobalFirstTarget({ children, catalog, layout, initialProject = false }: { children: React.ReactNode; catalog?: EditorCatalog; layout: 'form' | 'split'; initialProject?: boolean }) {
  const [showProject, setShowProject] = React.useState(initialProject);
  const target = useSettingsTarget('opencode');
  const select = React.useContext(SettingsTargetSelection);
  const checkout = showProject && !!target.directory;
  const active = useSettingsDirectory();
  const directory = target.directory ?? (active && target.directories.includes(active) ? active : target.directories[0]);
  const bar = useScopeBar('opencode', checkout, target);
  const toggle = directory ? () => {
    if (catalog) clearSettingsEditor(catalog);
    if (!checkout && !target.directory) select?.('opencode', target.machine, directory);
    setShowProject(!checkout);
  } : undefined;
  const grid = !catalog || catalog === 'mcp';
  const controls = bar || toggle ? <SettingsScopeControls edge={!grid} project={checkout} onToggle={toggle}>{bar}</SettingsScopeControls> : null;
  const content = <MachineTargetGate area="opencode" scope={checkout ? 'checkout' : 'machine'}>
    {catalog ? <SettingsEditorContent catalog={catalog}>{children}</SettingsEditorContent> : children}
  </MachineTargetGate>;
  if (grid) return <SettingsGridScope.Provider value={controls}>{content}</SettingsGridScope.Provider>;
  return controls ? <SettingsScopeLayout layout={layout} header={controls}>{content}</SettingsScopeLayout> : content;
}

function useScopeBar(area: SettingsTargetArea, checkout: boolean, target: ReturnType<typeof useSettingsTarget>, bulk?: BulkEditor) {
  const select = React.useContext(SettingsTargetSelection);
  const nodes = useMachines();
  const project = checkout && (target.directories.length > 0 || target.directory) ? <SettingsProjectSelector className="min-w-0 max-w-48" /> : null;
  const machine = nodes.length || target.machine || bulk?.all ? <MachineSelect nodes={nodes} bulk={!!bulk} disabled={bulk?.busy} value={bulk?.all ? 'all' : target.machine ?? 'local'}
    onChange={id => {
      bulk?.setAll(id === 'all');
      if (id !== 'all' && id !== (target.machine ?? 'local')) select?.(area, id === 'local' ? null : id, null);
    }} /> : null;
  return machine || project ? <SettingsScopeBar project={project} machine={machine} /> : null;
}

function SettingsPageScope({ area, checkout, children, layout, bulk }: { area: SettingsTargetArea; checkout?: boolean; children: React.ReactNode; layout: 'form' | 'split'; bulk?: BulkEditor }) {
  const target = useSettingsTarget(area, checkout ? 'checkout' : 'machine');
  const bar = useScopeBar(area, !!checkout, target, bulk);
  if (!bar) return children;
  return <SettingsScopeLayout layout={layout} header={bar}>
    {bulk?.all ? bulk.editor : children}
  </SettingsScopeLayout>;
}

function MachineTargetGate({ area, children, scope }: { area: SettingsTargetArea; children: React.ReactNode; scope: 'checkout' | 'machine' }) {
  const controls = React.useContext(SettingsGridScope);
  const hubName = useHubName();
  const target = useSettingsTarget(area, scope);
  const { machine } = target;
  const node = useNodesStore((state) => machine ? state.nodes.get(machine) : undefined);
  const machineName = machine ? node?.name || machine : null;
  const { support, retry } = useMachineSettingsSupport(machine, target.available);
  const unavailable = (reason: MachineUnavailableReason) => <>
    {controls && <div className="px-6 pt-6">{controls}</div>}
    <SettingsMachineUnavailable area={area} machine={machine} name={machineName ?? hubName} reason={reason} onRetry={() => {
      if (machine) void retryMachine(machine).catch(() => undefined).then(() => refreshRecentGlobalSessions());
      else if (!target.available) void refreshRecentGlobalSessions();
      retry();
    }} />
  </>;
  if (!target.available) {
    if (target.pending || (machine && node?.reach === 'checking')) return null;
    if (machine && node?.reach !== 'online') return unavailable(node?.reach === 'needs_update' ? 'outdated' : node?.reach === 'refused' ? 'forbidden' : 'offline');
    return unavailable(machine && node?.projectsKnown === false ? 'failed' : 'checkout');
  }
  if (machine && support?.machine !== machine) return null;
  if (machine && support?.status === 'failed') return unavailable('failed');
  if (machine && support?.status === 'forbidden') return unavailable('forbidden');
  if (machine && support?.status === 'unsupported') return unavailable('outdated');
  return (
    <MachineCredentialLock.Provider key={JSON.stringify([getRuntimeKey(), target.routeDirectory])} value={machine && support?.enterpriseMode !== false ? machineName : null}>
      <SettingsDirectoryContext.Provider value={target.routeDirectory}><GuestMachine nodeId={machine}>{children}</GuestMachine></SettingsDirectoryContext.Provider>
    </MachineCredentialLock.Provider>
  );
}

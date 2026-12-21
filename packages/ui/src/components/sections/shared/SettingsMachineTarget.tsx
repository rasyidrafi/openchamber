import React from 'react';
import { useHubName } from '@/hooks/useHub';
import { useMachines } from '@/hooks/useMachines';
import { SettingsProjectSelector } from './SettingsProjectSelector';
import { SettingsScopeLayout } from './SettingsPageLayout';
import { MachineSelect, SettingsScopeBar } from './SettingsScopeBar';
import { MachineCredentialLock, useMachineSettingsSupport } from '@/hooks/useMachineSettingsSupport';
import { SettingsDirectoryContext } from '@/hooks/useSettingsDirectory';
import { GuestMachine } from '@/lib/guests/GuestMachine';
import { useNodesStore } from '@/lib/locations/nodes-store';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { SettingsTargetSelection, SettingsTargetAreaContext, type SettingsTargetArea, useSettingsTarget } from '@/lib/settings/machine-target';
import { retryMachine } from '@/lib/locations/nodes-api';
import { refreshRecentGlobalSessions } from '@/stores/useGlobalSessionsStore';
import { type MachineUnavailableReason, SettingsMachineUnavailable } from './SettingsMachineUnavailable';

export function SettingsMachineTarget({ area, children, scope, layout }: { area: SettingsTargetArea | null; children: React.ReactNode; scope: 'checkout' | 'machine'; layout: 'form' | 'split' }) {
  if (!area) return children;
  if (area === 'usage') return <SettingsPageScope area={area} layout={layout}>{children}</SettingsPageScope>;
  const checkout = area !== 'git' && scope === 'checkout';
  const content = <MachineTargetGate area={area} scope={checkout ? 'checkout' : 'machine'}>{children}</MachineTargetGate>;
  return <SettingsTargetAreaContext.Provider value={area}>{area === 'library' ? content :
    <SettingsPageScope area={area} layout={layout} checkout={checkout}>{content}</SettingsPageScope>}</SettingsTargetAreaContext.Provider>;
}

function SettingsPageScope({ area, checkout, children, layout }: { area: SettingsTargetArea; checkout?: boolean; children: React.ReactNode; layout: 'form' | 'split' }) {
  const target = useSettingsTarget(area, checkout ? 'checkout' : 'machine');
  const select = React.useContext(SettingsTargetSelection);
  const nodes = useMachines();
  const project = checkout && (target.directories.length > 0 || target.directory) ? <SettingsProjectSelector className="min-w-0 max-w-48" /> : null;
  const machine = nodes.length || target.machine ? <MachineSelect nodes={nodes} value={target.machine ?? 'local'}
    onChange={id => select?.(area, id === 'local' ? null : id, null)} /> : null;
  if (!machine && !project) return children;
  return <SettingsScopeLayout layout={layout} header={<SettingsScopeBar project={project} machine={machine} />}>
    {children}
  </SettingsScopeLayout>;
}

function MachineTargetGate({ area, children, scope }: { area: SettingsTargetArea; children: React.ReactNode; scope: 'checkout' | 'machine' }) {
  const hubName = useHubName();
  const target = useSettingsTarget(area, scope);
  const { machine } = target;
  const node = useNodesStore((state) => machine ? state.nodes.get(machine) : undefined);
  const machineName = machine ? node?.name || machine : null;
  const { support, retry } = useMachineSettingsSupport(machine, target.available);
  const unavailable = (reason: MachineUnavailableReason) => (
    <SettingsMachineUnavailable area={area} machine={machine} name={machineName ?? hubName} reason={reason} onRetry={() => {
      if (machine) void retryMachine(machine).catch(() => undefined).then(() => refreshRecentGlobalSessions());
      else if (!target.available) void refreshRecentGlobalSessions();
      retry();
    }} />
  );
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

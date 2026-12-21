import React from 'react';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { useHubName } from '@/hooks/useHub';
import { useMachines } from '@/hooks/useMachines';
import { SettingsProjectSelector } from './SettingsProjectSelector';
import { ProviderScopeControls } from './providerScopeControls';
import { SettingsScopeLayout } from './SettingsPageLayout';
import { MachineSelect, SettingsScopeBar } from './SettingsScopeBar';
import { MachineCredentialLock, useMachineSettingsSupport } from '@/hooks/useMachineSettingsSupport';
import { SettingsDirectoryContext, useSettingsDirectory } from '@/hooks/useSettingsDirectory';
import { GuestMachine } from '@/lib/guests/GuestMachine';
import { useNodesStore } from '@/lib/locations/nodes-store';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { SettingsTargetSelection, SettingsTargetAreaContext, type SettingsTargetArea, useSettingsTarget } from '@/lib/settings/machine-target';
import { retryMachine } from '@/lib/locations/nodes-api';
import { refreshRecentGlobalSessions } from '@/stores/useGlobalSessionsStore';
import { type MachineUnavailableReason, SettingsMachineUnavailable } from './SettingsMachineUnavailable';

export function SettingsMachineTarget({ area, children, scope, layout }: { area: SettingsTargetArea | null; children: React.ReactNode; scope: 'checkout' | 'machine' | 'providers'; layout: 'form' | 'split' }) {
  if (!area) return children;
  if (scope === 'providers') return <ProviderSettingsTarget>{children}</ProviderSettingsTarget>;
  if (area === 'usage') return <SettingsPageScope area={area} layout={layout}>{children}</SettingsPageScope>;
  const checkout = area !== 'git' && scope === 'checkout';
  const content = <MachineTargetGate area={area} scope={checkout ? 'checkout' : 'machine'}>{children}</MachineTargetGate>;
  return <SettingsTargetAreaContext.Provider value={area}>{area === 'library' ? content :
    <SettingsPageScope area={area} layout={layout} checkout={checkout}>{content}</SettingsPageScope>}</SettingsTargetAreaContext.Provider>;
}

function ProviderSettingsTarget({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const [showProject, setShowProject] = React.useState(false);
  const target = useSettingsTarget('opencode');
  const select = React.useContext(SettingsTargetSelection);
  const checkout = showProject && !!target.directory;
  const active = useSettingsDirectory();
  const directory = target.directory ?? (active && target.directories.includes(active) ? active : target.directories[0]);
  const bar = useScopeBar('opencode', checkout, target);
  const toggle = directory && (
    <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={() => {
      if (!checkout && !target.directory) select?.('opencode', target.machine, directory);
      setShowProject(!checkout);
    }}>
      <Icon name={checkout ? 'close' : 'box-3'} className="size-4" />
      {checkout ? t('settings.providers.scope.global') : t('settings.providers.scope.project')}
    </Button>
  );
  const controls = bar || toggle ? <div className="mb-5 flex flex-wrap items-center justify-between gap-2">{bar}{toggle}</div> : null;
  return <ProviderScopeControls.Provider value={controls}>
    <MachineTargetGate area="opencode" scope={checkout ? 'checkout' : 'machine'}>{children}</MachineTargetGate>
  </ProviderScopeControls.Provider>;
}

function useScopeBar(area: SettingsTargetArea, checkout: boolean, target: ReturnType<typeof useSettingsTarget>) {
  const select = React.useContext(SettingsTargetSelection);
  const nodes = useMachines();
  const project = checkout && (target.directories.length > 0 || target.directory) ? <SettingsProjectSelector className="min-w-0 max-w-48" /> : null;
  const machine = nodes.length || target.machine ? <MachineSelect nodes={nodes} value={target.machine ?? 'local'}
    onChange={id => select?.(area, id === 'local' ? null : id, null)} /> : null;
  return machine || project ? <SettingsScopeBar project={project} machine={machine} /> : null;
}

function SettingsPageScope({ area, checkout, children, layout }: { area: SettingsTargetArea; checkout?: boolean; children: React.ReactNode; layout: 'form' | 'split' }) {
  const target = useSettingsTarget(area, checkout ? 'checkout' : 'machine');
  const bar = useScopeBar(area, !!checkout, target);
  if (!bar) return children;
  return <SettingsScopeLayout layout={layout} header={bar}>
    {children}
  </SettingsScopeLayout>;
}

function MachineTargetGate({ area, children, scope }: { area: SettingsTargetArea; children: React.ReactNode; scope: 'checkout' | 'machine' }) {
  const controls = React.useContext(ProviderScopeControls);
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

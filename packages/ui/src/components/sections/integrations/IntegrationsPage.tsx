import React from 'react';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsSection, SettingsLoading } from '@/components/sections/shared/SettingsSection';
import { MachineSelect, SettingsScopeBar } from '../shared/SettingsScopeBar';
import { useMachines } from '@/hooks/useMachines';
import { useStore } from 'zustand';
import { ExtensionScope, useExtensionScope } from '../extensions/extensionScope';
import { useMachineIntegrations } from '@/hooks/useMachineIntegrations';
import { IntegrationScope } from './integrationScope';
import { getRuntimeKey } from '@/lib/runtime-switch';
import type { SourceControlProviderDescriptor } from '@/lib/source-control/providers/descriptor';
import type { TrackerDescriptor } from '@/lib/api/types';
import { useI18n } from '@/lib/i18n';
import { isVSCodeRuntime } from '@/lib/desktop';
import { getRegisteredRuntimeAPIs } from '@/contexts/runtimeAPIRegistry';
import { GuestIntegrationCard, GuestIntegrationsSection } from './GuestIntegrationsSection';
import { isGuestActive } from '@/lib/guests/capabilities';
import { isMobileSurfaceRuntime } from '@/lib/runtimeSurface';
import { useEnterpriseMode } from '@/stores/useEnterprisePolicyStore';
import { useSourceControlProviders } from '@/lib/source-control/providers/registry';
import { useTrackerDescriptors } from '@/lib/trackers/registry';
import { isExtensionTrackerId } from '@/lib/trackers/extension';
import { SourceControlProviderCard } from './SourceControlProviderCard';
import { TrackerSettings } from './TrackerSettings';
import { CatalogExtensionsSection } from './CatalogExtensionsSection';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { useDeviceInfo } from '@/lib/device';
import { useUIStore } from '@/stores/useUIStore';

export const IntegrationsPage: React.FC = () => {
  const { t } = useI18n();
  const [machine, setMachine] = React.useState('local');
  const nodes = useMachines();
  const scope = useExtensionScope(machine);
  const selectable = !isVSCodeRuntime() && getRegisteredRuntimeAPIs()?.machineIntegrations && (nodes.length > 0 || scope.directory);
  const enterpriseMode = useEnterpriseMode();
  const { isMobile } = useDeviceInfo();
  const canBrowseCatalog = !enterpriseMode && !isMobile && !isVSCodeRuntime() && !isMobileSurfaceRuntime();
  const openCatalog = () => {
    const ui = useUIStore.getState();
    ui.setSettingsDialogOpen(false);
    ui.setIntegrationsCatalogOpen(true, machine);
  };

  return (
    <SettingsPageLayout
      title={t('settings.page.integrations.title')}
      namedBySidebar
      showSaveStatus
      headerEnd={canBrowseCatalog || selectable ? <>
        {selectable ? (
          <div className="me-auto flex min-w-0">
            <SettingsScopeBar machine={<MachineSelect nodes={nodes} value={machine} onChange={setMachine} />} />
          </div>
        ) : null}
        {canBrowseCatalog ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 shrink-0 gap-1.5"
          data-settings-item="integrations.browse"
          aria-label={t('settings.integrations.browse.label')}
          title={t('settings.integrations.browse.hint')}
          onClick={openCatalog}
        >
          <Icon name="apps-2-add" className="size-4" />
          <span className="hidden @xl:inline">{t('settings.integrations.browse.label')}</span>
        </Button>
        ) : null}
      </> : null}
    >
      <ExtensionScope.Provider value={scope} key={`${getRuntimeKey()}:${machine}`}>
        {scope.directory ? <RemoteIntegrations /> : <HubIntegrations />}
      </ExtensionScope.Provider>
    </SettingsPageLayout>
  );
};

function HubIntegrations() {
  const providers = useSourceControlProviders();
  const trackers = useTrackerDescriptors();
  return <IntegrationCards providers={isVSCodeRuntime() ? [] : providers} trackers={getRegisteredRuntimeAPIs()?.trackers ? trackers : []} />;
}

function RemoteIntegrations() {
  const { t } = useI18n();
  const { accounts, status, lists, retry } = useMachineIntegrations();
  if (accounts && (!lists || status === 'idle' || status === 'loading')) return <SettingsLoading />;
  return <>
    {(!accounts || lists?.failed || status === 'error') && <div className="flex items-center gap-2 typography-meta text-muted-foreground">
      {t('common.unavailable')}<Button size="sm" variant="outline" onClick={retry}>{t('settings.machines.retry')}</Button>
    </div>}
    {accounts && lists && <IntegrationScope.Provider value={{ ...accounts, descriptors: lists.trackers }}>
      <IntegrationCards providers={lists.providers} trackers={lists.trackers} />
    </IntegrationScope.Provider>}
  </>;
}

function IntegrationCards({ providers: servedSourceControl, trackers }: { providers: readonly SourceControlProviderDescriptor[]; trackers: readonly TrackerDescriptor[] }) {
  const { t } = useI18n();
  const { catalog, directory } = React.useContext(ExtensionScope);
  const guests = useStore(catalog, state => state.guests);
  const runtimeKey = useStore(catalog, state => state.runtimeKey);
  const available = useStore(catalog, state => !directory || state.status === 'ready');
  const servedTrackers = trackers.filter(descriptor => !isExtensionTrackerId(descriptor.id));
  const builtInGuests = isVSCodeRuntime() ? [] : guests.filter(guest => guest.source === 'bundled' && guest.integration && isGuestActive(guest));
  const hasBuiltIn = servedSourceControl.length > 0 || servedTrackers.length > 0 || builtInGuests.length > 0;
  return <>
      {hasBuiltIn ? (
        <SettingsSection
          title={t('settings.integrations.firstParty.title')}
          info={t('settings.integrations.firstParty.info')}
          settingsItem="integrations.first-party"
          contentClassName="space-y-3"
        >
          {servedSourceControl.map((descriptor) => (
            <SourceControlProviderCard key={descriptor.id} descriptor={descriptor} />
          ))}
          {servedTrackers.map((descriptor) => (
            <TrackerSettings key={descriptor.id} descriptor={descriptor} />
          ))}
          {builtInGuests.map((guest) => <GuestIntegrationCard key={`${runtimeKey}:${guest.id}`} guest={guest} />)}
        </SettingsSection>
      ) : null}
      {available && <CatalogExtensionsSection />}
      {available && <GuestIntegrationsSection />}
  </>;
}

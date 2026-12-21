import { Button } from '@/components/ui/button';
import { useDeviceAccess } from '@/hooks/useDeviceAccess';
import { useHubName } from '@/hooks/useHub';
import { useI18n } from '@/lib/i18n';
import type { Machine } from '@/lib/locations/nodes-api';
import { ConnectedDevicesList } from '../remote-instances/ConnectedDevicesList';
import { SettingsSection } from '../shared/SettingsSection';

export function MachineDevices({ machine }: { machine: Machine | undefined }) {
  const { t } = useI18n();
  const hub = useHubName();
  const { list, failure, saving, reload, change } = useDeviceAccess(machine?.id);
  if (!machine) return <SettingsSection title={t('settings.scope.devices')} settingsItem="remote-instances.client-auth">
    <p className="typography-meta text-muted-foreground">{t('settings.scope.chooseAccess')}</p>
  </SettingsSection>;
  return <SettingsSection title={t('settings.scope.access', { name: machine.name })} settingsItem="remote-instances.client-auth" contentClassName="space-y-2">
    {failure ? <div role="status" className="typography-meta text-muted-foreground">
      {failure === 'save' ? t('settings.common.status.saveFailed') : t(`settings.machineUnavailable.${failure}.description`, { machine: machine.name })}
      <Button variant="outline" size="sm" onClick={reload}>{t('settings.machines.retry')}</Button>
    </div> : !list ? <p className="typography-meta text-muted-foreground">{t('settings.remoteInstances.clientAuth.state.loading')}</p> : <>
      <fieldset disabled={saving} className="min-w-0" aria-busy={saving}>
        <ConnectedDevicesList clients={list.clients.map(client => client.current ? { ...client, label: hub } : client)}
          loading={false} onRevoke={client => void change([{ action: 'revoke', id: client.id }])}
          agents={(hubs, allowed) => void change(hubs.map(({ id }) => ({ action: 'agents', id, agentsOff: !allowed })))} />
      </fieldset>
      <p className="typography-meta text-muted-foreground">{t('settings.scope.disconnect', { name: machine.name, hub })}</p>
    </>}
  </SettingsSection>;
}

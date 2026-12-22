import React from 'react';
import { Button } from '@/components/ui/button';
import { useMachines } from '@/hooks/useMachines';
import { useI18n } from '@/lib/i18n';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { MachineSelect, SettingsScopeBar } from '../shared/SettingsScopeBar';
import { SettingsScopeLayout } from '../shared/SettingsPageLayout';
import { SettingsLoading } from '../shared/SettingsSection';
import { RemoteProjects, useRemoteList } from '@/hooks/useRemoteProjects';

export function MachineList({ machine, children, fallback }: { machine: string; children: React.ReactNode; fallback?: (status: React.ReactNode) => React.ReactNode }) {
  const { t } = useI18n();
  const list = useRemoteList(machine);
  if (list.failed || !list.projects) {
    const status = list.failed ? <div className="flex items-center gap-2 p-3 typography-meta text-muted-foreground">
      {t('common.unavailable')}<Button size="sm" variant="outline" onClick={() => void list.load()}>{t('settings.machines.retry')}</Button>
    </div> : <SettingsLoading />;
    return fallback ? fallback(status) : status;
  }
  return <RemoteProjects.Provider value={list}>{children}</RemoteProjects.Provider>;
}

export function ProjectMachineScope({ layout, children }: { layout: 'form' | 'split'; children: React.ReactNode }) {
  const nodes = useMachines();
  const [machine, setMachine] = React.useState('local');
  if (!nodes.length && machine === 'local') return children;
  const header = <SettingsScopeBar machine={<MachineSelect nodes={nodes} value={machine} onChange={setMachine} />} />;
  return <SettingsScopeLayout layout={layout} header={header}>
    {machine === 'local' ? children : <MachineList key={`${getRuntimeKey()}:${machine}`} machine={machine}>{children}</MachineList>}
  </SettingsScopeLayout>;
}

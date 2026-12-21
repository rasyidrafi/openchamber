import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useHubName } from '@/hooks/useHub';
import { useI18n } from '@/lib/i18n';

export function SettingsScopeBar({ project, machine }: { project?: React.ReactNode; machine?: React.ReactNode }) {
  const { t } = useI18n();
  if (!project && !machine) return null;
  return <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 typography-ui-label text-muted-foreground">
    <span>{t('settings.scope.applying')}</span>
    {project}
    {project && machine && <span>{t('settings.library.scope.across')}</span>}
    {machine}
  </div>;
}

export function MachineSelect({ nodes, value, onChange, disabled, bulk }: {
  nodes: readonly { id: string; name: string; reach: string }[];
  value: string; onChange: (id: string) => void; disabled?: boolean; bulk?: boolean;
}) {
  const { t } = useI18n();
  const local = useHubName();
  const options = [
    ...(bulk && (nodes.length || value === 'all') ? [{ id: 'all', name: t('settings.library.scope.allMachines'), reach: 'online' }] : []),
    { id: 'local', name: local, reach: 'online' }, ...nodes,
  ];
  const label = (id: string, name: string) => <span className="inline-flex min-w-0 items-center gap-2 text-foreground">
    <Icon name={id === 'all' ? 'stack' : id === 'local' ? 'computer' : 'server'} className="size-4 shrink-0 text-muted-foreground" />
    <bdi className="truncate">{name || id}</bdi>
  </span>;
  return <Select value={value} onValueChange={id => { if (id) onChange(id); }}>
    <SelectTrigger aria-label={t('settings.library.scope.machine')} disabled={disabled} className="min-w-0 max-w-48">
      <SelectValue>{label(value, options.find(item => item.id === value)?.name ?? value)}</SelectValue>
    </SelectTrigger>
    <SelectContent fitContent>{options.map(({ id, name, reach }) => <SelectItem key={id} value={id} disabled={reach !== 'online'}>
      {label(id, name)}{reach !== 'online' && t('settings.view.nav.machineOffline')}
    </SelectItem>)}</SelectContent>
  </Select>;
}

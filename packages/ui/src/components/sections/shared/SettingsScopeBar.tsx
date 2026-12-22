import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { useHubName } from '@/hooks/useHub';
import { useI18n } from '@/lib/i18n';

export function SettingsScopeTrigger({ children, wide, ...props }: Pick<React.ComponentProps<typeof SelectTrigger>, 'children' | 'aria-label' | 'title' | 'disabled'> & { wide?: boolean }) {
  return <SelectTrigger {...props} className={`h-8 min-w-0 text-foreground pointer-coarse:min-h-11 ${wide ? 'max-w-64' : 'max-w-48'}`}>
    <SelectValue className="flex items-center">{children}</SelectValue>
  </SelectTrigger>;
}

export function SettingsScopeLabel({ icon, children }: { icon: React.ReactNode; children: string }) {
  return <span className="flex min-w-0 items-center gap-2">
    {icon}
    <bdi className="truncate">{children}</bdi>
  </span>;
}

export function SettingsScopeBar({ project, machine }: { project?: React.ReactNode; machine?: React.ReactNode }) {
  const { t } = useI18n();
  if (!project && !machine) return null;
  return <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 typography-ui-label text-muted-foreground">
    <span>{t('settings.scope.applying')}</span>
    {project}
    {project && machine ? (
      <div className="flex min-w-0 items-center gap-3">
        <span>{t('settings.library.scope.across')}</span>
        {machine}
      </div>
    ) : machine}
  </div>;
}

export function SettingsScopeControls({ children, project, onToggle, edge }: {
  children: React.ReactNode;
  project: boolean;
  onToggle?: () => void;
  edge: boolean;
}) {
  const { t } = useI18n();
  return <div className={`flex flex-wrap items-center justify-between gap-2 ${edge ? 'pe-7' : 'mb-5'}`}>
    {children}
    {onToggle && <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={onToggle}>
      <Icon name={project ? 'close' : 'box-3'} className="size-4" />
      {project ? t('settings.providers.scope.global') : t('settings.providers.scope.project')}
    </Button>}
  </div>;
}

export function MachineSelect({ nodes, value, onChange, disabled, bulk, wide }: {
  nodes: readonly { id: string; name: string; reach: string }[];
  value: string; onChange: (id: string) => void; disabled?: boolean; bulk?: boolean;
  wide?: boolean;
}) {
  const { t } = useI18n();
  const local = useHubName();
  const options = [
    ...(bulk && (nodes.length || value === 'all') ? [{ id: 'all', name: t('settings.library.scope.allMachines'), reach: 'online' }] : []),
    { id: 'local', name: local, reach: 'online' }, ...nodes,
  ];
  const label = (id: string, name: string) => <SettingsScopeLabel icon={
    <Icon name={id === 'all' ? 'stack' : id === 'local' ? 'computer' : 'server'} className="h-3.5 w-3.5 shrink-0" />
  }>{name || id}</SettingsScopeLabel>;
  return <Select value={value} onValueChange={id => { if (id) onChange(id); }}>
    <SettingsScopeTrigger aria-label={t('settings.library.scope.machine')} disabled={disabled} wide={wide}>
      {label(value, options.find(item => item.id === value)?.name ?? value)}
    </SettingsScopeTrigger>
    <SelectContent fitContent>{options.map(({ id, name, reach }) => <SelectItem key={id} value={id} disabled={reach !== 'online'}>
      {label(id, name)}{reach !== 'online' && t('settings.view.nav.machineOffline')}
    </SelectItem>)}</SelectContent>
  </Select>;
}

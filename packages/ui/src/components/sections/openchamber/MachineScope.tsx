import React from 'react';
import { useMachines } from '@/hooks/useMachines';
import { useHubName } from '@/hooks/useHub';
import { useI18n } from '@/lib/i18n';
import { isVSCodeRuntime } from '@/lib/desktop';
import { getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { useMachineEditor } from '@/hooks/useMachineEditor';
import { Button } from '@/components/ui/button';
import { SortableTabsStrip } from '@/components/ui/sortable-tabs-strip';
import { useMachineTabs, type ScopePage } from './machineTabs';
import { MachineSelect, SettingsScopeBar } from '../shared/SettingsScopeBar';
import { SettingsLoading } from '../shared/SettingsSection';
import type { Area, Destination, MachineRow, Value } from './machineFields';

type Target = { machine: string; targets: Destination[]; busy: (value: boolean) => void };

export function ScopeTabs({ page, tabs }: { page: ScopePage; tabs: { label: string; content: React.ReactNode; hidden?: boolean }[] }) {
  const selected = useMachineTabs(state => state[page]);
  const index = tabs[selected]?.hidden ? 0 : selected;
  return <>
    <div className="mb-6"><SortableTabsStrip items={tabs.flatMap(({ label, hidden }, i) => hidden ? [] : [{ label, id: String(i) }])} activeId={String(index)}
      onSelect={id => useMachineTabs.setState({ [page]: Number(id) })} layoutMode="fit" variant="active-pill" pillSize="form" className="max-w-[32rem]" /></div>
    <React.Fragment key={index}>{tabs[index]?.content}</React.Fragment>
  </>;
}

export function MachineScope({ children, bulk = false, fallback, initialMachine }: {
  initialMachine?: string; bulk?: boolean; fallback?: React.ReactNode; children: (target: Target) => React.ReactNode;
}) {
  const runtime = React.useSyncExternalStore(subscribeRuntimeEndpointChanged, getRuntimeKey, getRuntimeKey);
  return <Selection key={runtime} initialMachine={initialMachine} bulk={bulk} fallback={fallback}>{children}</Selection>;
}

function Selection({ children, bulk, fallback, initialMachine }: React.ComponentProps<typeof MachineScope>) {
  const { t } = useI18n();
  const hub = useHubName();
  const machines = useMachines();
  const [machine, setMachine] = React.useState(initialMachine ?? 'local');
  const [busy, setBusy] = React.useState(false);
  const targets = React.useMemo(() => [
    { id: 'local', name: hub },
    ...machines.map(node => ({ id: node.id, name: node.name || node.id, directory: `/nodes/${node.id}@settings` })),
  ].filter(target => machine === 'all' || target.id === machine), [hub, machines, machine]);
  if (isVSCodeRuntime() || (!machines.length && machine === 'local')) return fallback ?? children({ machine, targets, busy: setBusy });
  const unavailable = targets.filter(target => target.id !== 'local' && !machines.some(node => node.id === target.id && node.reach === 'online'));
  return <>
    <div className="mb-5"><SettingsScopeBar machine={<MachineSelect nodes={machines} value={machine} onChange={setMachine} bulk={bulk} disabled={busy} />} /></div>
    {!targets.length || unavailable.length || (machine === 'all' && targets.length === 1)
      ? <p role="status">{unavailable.map(node => node.name).join(', ')} {t('common.unavailable')}</p>
      : <React.Fragment key={JSON.stringify(targets.map(target => target.id))}>{children({ machine, targets, busy: setBusy })}</React.Fragment>}
  </>;
}

export type Editor = { rows: MachineRow[]; disabled: boolean; save: (field: string, value: Value) => void };

export function MachineEditor({ area, target, children }: { area: Area; target: Target; children: (editor: Editor) => React.ReactNode }) {
  const { t } = useI18n();
  const { rows, disabled, save, missing, errors, retry } = useMachineEditor(area, target.targets, target.busy);
  const failures = [...missing, ...errors];
  return <>
    {failures.length > 0 && <p role="alert" className="typography-ui-label text-destructive">{failures.join(', ')}: {t(errors.length ? 'settings.common.status.saveFailed' : 'common.unavailable')} <Button size="sm" variant="outline" onClick={retry}>{t('settings.machines.retry')}</Button></p>}
    {!rows.length && !missing.length && <SettingsLoading />}
    {rows.some(row => row.locked) && <p role="status">{t('settings.machines.error.refused_by_policy')}</p>}
    {rows.length === target.targets.length && children({ rows, disabled, save })}
  </>;
}

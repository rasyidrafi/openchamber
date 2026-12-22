import React from 'react';
import { applyBehaviorEdit, readBehavior, type BehaviorRow, type BehaviorSettingsState } from '@/components/sections/behavior/behaviorSettings';
import { reportSettingsSaveState } from '@/lib/persistence';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import { useHubName } from './useHub';
import { readMachineSettingsSupport } from './useMachineSettingsSupport';
import { useMachines } from './useMachines';

type Destination = { id: string; name: string };

async function readMachine(target: Destination, signal: AbortSignal, active: () => boolean): Promise<BehaviorRow> {
  const local = target.id === 'local';
  if (!local && (await readMachineSettingsSupport(target.id, signal)).status !== 'supported') {
    throw new Error('Machine settings unavailable');
  }
  if (!active() || signal.aborted) throw new Error('Settings target changed');
  return { ...target, ...await readBehavior(local ? null : `/nodes/${target.id}@settings`, signal) };
}

export function useBulkBehavior(setBusy: (busy: boolean) => void) {
  const hub = useHubName();
  const nodes = useMachines();
  const destinations = () => [{ id: 'local', name: hub }, ...nodes.map(({ id, name }) => ({ id, name: name || id }))];
  const [targets, setTargets] = React.useState(destinations);
  const [rows, setRows] = React.useState<BehaviorRow[]>([]);
  const [missing, setMissing] = React.useState<string[]>([]);
  const [edit, setEdit] = React.useState<Partial<BehaviorSettingsState>>({});
  const [errors, setErrors] = React.useState<(Destination & { conflict: boolean })[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [active] = React.useState(captureRuntimeInstance);
  const dirty = Object.keys(edit).length > 0;
  React.useEffect(() => {
    setBusy(dirty);
    return () => setBusy(false);
  }, [setBusy, dirty]);

  React.useEffect(() => {
    const abort = new AbortController();
    const load = async () => {
      const results = await Promise.allSettled(targets.map(target => readMachine(target, abort.signal, active)));
      if (abort.signal.aborted || !active()) return;
      setMissing(results.flatMap((result, index) => result.status === 'rejected' ? [targets[index].name] : []));
      setRows(results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []));
    };
    void load();
    return () => abort.abort();
  }, [active, targets]);

  const unavailable = nodes.filter(node => node.reach !== 'online' || !targets.some(target => target.id === node.id));
  const removed = targets.filter(target => target.id !== 'local' && !nodes.some(node => node.id === target.id));
  const blocked = [...new Set([...missing, ...unavailable.map(node => node.name || node.id), ...removed.map(target => target.name)])];
  const ready = rows.length === targets.length;
  const save = async (change: Partial<BehaviorSettingsState>) => {
    if (!ready || saving || blocked.length || !active()) return;
    setSaving(true);
    setEdit(change);
    reportSettingsSaveState('saving');
    const results = await Promise.all(rows.map(row => applyBehaviorEdit(row, change, active)));
    if (!active()) return;
    const failures = results.filter(result => result.status !== 'saved');
    setRows(results.map(result => result.row));
    setErrors(failures.map(({ row, status }) => ({ id: row.id, name: row.name, conflict: status === 'conflict' })));
    if (!failures.length) setEdit({});
    setSaving(false);
    reportSettingsSaveState(failures.length ? 'error' : 'saved');
  };
  const reset = () => {
    setEdit({});
    setErrors([]);
    setRows([]);
    setMissing([]);
    setTargets(destinations());
  };
  return { rows, edit, setEdit, dirty, blocked, ready, saving, save, reset, errors };
}

import React from 'react';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import { reportSettingsSaveState } from '@/lib/persistence';
import { readMachineFields, saveMachineField, type Area, type Destination, type MachineRow, type Value } from '@/components/sections/openchamber/machineFields';

export function useMachineEditor(area: Area, destinations: Destination[], busy: (saving: boolean) => void) {
  const [targets] = React.useState(destinations);
  const [active] = React.useState(captureRuntimeInstance);
  const [revision, retry] = React.useReducer((n: number) => n + 1, 0);
  const [rows, setRows] = React.useState<MachineRow[]>([]);
  const [missing, setMissing] = React.useState<string[]>([]);
  const [errors, setErrors] = React.useState<string[]>([]);
  const [saving, setSaving] = React.useState(false);
  React.useEffect(() => {
    if (!saving) return;
    busy(true);
    return () => busy(false);
  }, [saving, busy]);
  React.useEffect(() => {
    const controller = new AbortController();
    setMissing([]);
    setErrors([]);
    setRows([]);
    void Promise.allSettled(targets.map(node => readMachineFields(area, node, controller.signal))).then(results => {
      if (controller.signal.aborted || !active()) return;
      setRows(results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []));
      setMissing(results.flatMap((result, i) => result.status === 'rejected' ? [targets[i].name] : []));
    });
    return () => controller.abort();
  }, [active, area, targets, revision]);
  const disabled = saving || rows.length !== targets.length || rows.some(row => row.locked) || !!errors.length;
  const save = async (field: string, value: Value) => {
    if (disabled || !active()) return;
    setSaving(true);
    reportSettingsSaveState('saving');
    const results = await Promise.allSettled(rows.map(row => saveMachineField(area, row, field, value, active)));
    if (!active()) return;
    const failed = results.flatMap((result, i) => result.status === 'rejected' ? [rows[i].name] : []);
    setRows(results.map((result, i) => result.status === 'fulfilled' ? result.value : rows[i]));
    setErrors(failed);
    setSaving(false);
    reportSettingsSaveState(failed.length ? 'error' : 'saved');
  };
  return { rows, disabled, save, missing, errors, retry };
}

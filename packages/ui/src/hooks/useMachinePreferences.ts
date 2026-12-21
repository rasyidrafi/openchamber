import React from 'react';
import { readPreferences, type MachinePreferences } from '@/lib/locations/nodes-api';

export function useMachinePreferences(targets: readonly { id: string }[]) {
  const [rows, setRows] = React.useState<Map<string, MachinePreferences> | null>(null);
  const [revision, reload] = React.useReducer(n => n + 1, 0);
  const machineIds = targets.map(target => target.id).join(',');
  React.useEffect(() => {
    const request = new AbortController();
    const data = new Map<string, MachinePreferences>();
    const reads = machineIds.split(',').map(async id => {
      const prefs = await readPreferences(id, request.signal).catch(() => null);
      if (prefs) data.set(id, prefs);
    });
    void Promise.all(reads).then(() => {
      if (!request.signal.aborted) setRows(data);
    });
    return () => request.abort();
  }, [machineIds, revision]);
  return { rows, setRows, reload };
}

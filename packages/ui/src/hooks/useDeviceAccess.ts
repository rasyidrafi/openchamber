import React from 'react';
import { machineDevices, MachineRequestError } from '@/lib/locations/nodes-api';
import { captureRuntimeInstance } from '@/lib/runtime-switch';

type DeviceList = Awaited<ReturnType<typeof machineDevices>>;

export function useDeviceAccess(id: string | undefined) {
  const [list, setList] = React.useState<DeviceList>();
  const [failure, setFailure] = React.useState<'outdated' | 'forbidden' | 'failed' | 'save'>();
  const [saving, setSaving] = React.useState(false);
  const [revision, reload] = React.useReducer(value => value + 1, 0);
  React.useEffect(() => {
    if (!id) return;
    const active = captureRuntimeInstance();
    const controller = new AbortController();
    setFailure(undefined);
    void machineDevices(id, { action: 'list' }, controller.signal).then(result => {
      if (active() && !controller.signal.aborted) setList(result);
    }).catch(error => {
      const status = error instanceof MachineRequestError ? error.status : undefined;
      if (active() && !controller.signal.aborted) setFailure(status === 404 ? 'outdated' : status === 403 ? 'forbidden' : 'failed');
    });
    return () => controller.abort();
  }, [id, revision]);
  const change = async (ops: Parameters<typeof machineDevices>[1][]) => {
    if (!id || saving) return;
    const active = captureRuntimeInstance();
    setSaving(true);
    try {
      for (const op of ops) {
        if (!active()) return;
        const result = await machineDevices(id, op);
        if (active()) setList(result);
      }
    } catch {
      if (active()) { setList(undefined); setFailure('save'); }
    } finally { setSaving(false); }
  };
  return { list, failure, saving, reload, change };
}

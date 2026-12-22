import React from 'react';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import { machineProjects, keyedProject, type MachineProjects } from '@/lib/machineProjects';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useUIStore } from '@/stores/useUIStore';

const addedListeners = new Set<(machine: string, data: MachineProjects) => void>();
export function notifyProjectsAdded(machine: string, data: MachineProjects) {
  for (const listener of addedListeners) listener(machine, data);
}

export function useRemoteList(machine: string) {
  const [data, setData] = React.useState<MachineProjects | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const request = React.useRef(0);
  const current = React.useMemo(() => captureRuntimeInstance(), []);
  const load = React.useCallback(async (change?: Parameters<typeof machineProjects>[1]) => {
    if (!current()) return;
    const revision = ++request.current;
    try {
      const result = await machineProjects(machine, change);
      if (request.current === revision) {
        setData(result);
        setFailed(false);
      }
    } catch (error) {
      if (change) throw error;
      if (request.current === revision) setFailed(true);
    }
  }, [machine, current]);
  React.useEffect(() => {
    void load();
    const added = (target: string, result: MachineProjects) => {
      if (target !== machine || !current()) return;
      request.current++;
      setData(result);
      setFailed(false);
      const first = result.projects.find(item => item.id === result.added?.[0]);
      if (first) setSelectedId(keyedProject(machine, first).id);
    };
    addedListeners.add(added);
    return () => { request.current++; addedListeners.delete(added); };
  }, [machine, current, load]);
  const projects = React.useMemo(() => data?.projects.map(item => keyedProject(machine, item)), [data, machine]);
  return { machine, projects, data, selectedId, setSelectedId, load, failed, current };
}

export const RemoteProjects = React.createContext<ReturnType<typeof useRemoteList> | null>(null);
export function useSettingsProjects() {
  const remote = React.useContext(RemoteProjects);
  const local = useProjectsStore(state => state.projects);
  const localId = useUIStore(state => state.settingsProjectsSelectedId);
  const localSelect = useUIStore(state => state.setSettingsProjectsSelectedId);
  return { remote, projects: remote?.projects ?? local, selectedId: remote ? remote.selectedId : localId, setSelectedId: remote?.setSelectedId ?? localSelect };
}

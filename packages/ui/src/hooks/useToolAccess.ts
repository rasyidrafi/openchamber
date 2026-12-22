import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { readMachineFields, type MachineRow } from '@/components/sections/openchamber/machineFields';
import { isVSCodeRuntime } from '@/lib/desktop';
import { nodeIdOfLocation } from '@/lib/locations/location';
import { agentTools } from '@/lib/settings/agentTools';
import { opencodeClient } from '@/lib/opencode/client';
import type { Agent } from '@/lib/opencode/model';
import { getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { useSettingsTarget } from '@/lib/settings/machine-target';
import { isAgentHidden } from '@/stores/useAgentsStore';
import { useConfigStore } from '@/stores/useConfigStore';
import { useUIStore } from '@/stores/useUIStore';
import { hasSettingsCheckout } from './useSettingsDirectory';

export const ToolOrigin = React.createContext<string | null | undefined>(undefined);

export function useToolAccess(machine: string | null) {
  const target = useSettingsTarget('opencode');
  const runtime = React.useSyncExternalStore(subscribeRuntimeEndpointChanged, getRuntimeKey, getRuntimeKey);
  const revision = useConfigStore(state => state.catalogReloadRevision);
  const origin = React.useContext(ToolOrigin);
  const global = origin !== undefined && nodeIdOfLocation(origin) === machine && !hasSettingsCheckout(origin);
  const directory = !global && target.machine === machine && target.available ? target.directory : null;
  const route = directory ?? (machine ? `/nodes/${machine}@settings` : null);
  const [result, setResult] = React.useState<{ key: string; agents: Agent[] | null }>();
  const key = JSON.stringify([runtime, route, revision]);
  React.useEffect(() => {
    let active = true;
    void opencodeClient.listAgents(route).then(list => {
      if (!active) return;
      const agents = list.filter(agent => !isAgentHidden(agent));
      setResult({ key, agents: agents.every(agent => Array.isArray(agent.permissions)) ? agents : null });
    }, () => { if (active) setResult({ key, agents: null }); });
    return () => { active = false; };
  }, [key, route]);
  return { directory, agents: result?.key === key ? result.agents : undefined };
}

export function useDisabledAgentTools(directory: string | null) {
  const machine = nodeIdOfLocation(directory);
  const supported = !isVSCodeRuntime();
  const local = useUIStore(useShallow(state => agentTools.filter(tool =>
    supported && !machine && !state[tool.enabled]
    && (tool.action !== 'openchamber_memory' || state.agentMemoryFeatureAvailable)
    && (tool.action !== 'openchamber_workflow' || state.agentWorkflowFeatureAvailable),
  )));
  const [remote, setRemote] = React.useState<MachineRow>();
  React.useEffect(() => {
    if (!machine || !supported) return;
    const controller = new AbortController();
    const target = { id: machine, name: machine, directory: `/nodes/${machine}@settings` };
    void readMachineFields('general', target, controller.signal).then(row => {
      if (!controller.signal.aborted) setRemote(row);
    }, () => { if (!controller.signal.aborted) setRemote(undefined); });
    return () => controller.abort();
  }, [machine, supported]);
  if (!machine) return local;
  return agentTools.filter(tool => remote?.id === machine && remote.fields[tool.enabled] === false);
}

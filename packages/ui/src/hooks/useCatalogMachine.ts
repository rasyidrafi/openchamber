import React from 'react';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { useMcpConfigStore } from '@/stores/useMcpConfigStore';
import { useMcpStore } from '@/stores/useMcpStore';
import type { McpServerStatus } from '@/lib/opencode/model';
import { createPluginsStore, getPluginsConfigDirectory, type PluginEntry, type RegistryResult } from '@/stores/usePluginsStore';
import { locationOf } from '@/lib/locations/location';
import { selectSkillsForDirectory, useSkillsStore, type DiscoveredSkill } from '@/stores/useSkillsStore';
import { createSkillsCatalogStore } from '@/stores/useSkillsCatalogStore';
import { useStore } from 'zustand';
import { useExtensionScope } from '@/components/sections/extensions/extensionScope';
import { useNodesStore } from '@/lib/locations/nodes-store';
import { captureRuntimeInstance } from '@/lib/runtime-switch';

const EMPTY_MCP_STATUSES: Record<string, McpServerStatus> = {};
const EMPTY_PLUGIN_ENTRIES: PluginEntry[] = [];
const EMPTY_GUESTS: import('@/lib/guests/types').InstalledGuest[] = [];
const EMPTY_REGISTRY_INFO: Record<string, RegistryResult> = {};
const EMPTY_SKILLS: DiscoveredSkill[] = [];

export function useCatalogMachine(machine: string, open: boolean) {
  const scope = useExtensionScope(machine);
  const { send, load, catalog } = scope;
  const machineName = useNodesStore(state => scope.directory ? state.nodes.get(machine)?.name || machine : null);
  const [current] = React.useState(captureRuntimeInstance);
  const [hubProject] = React.useState(getPluginsConfigDirectory);
  const ambient = useDirectoryStore(state => state.currentDirectory);
  const localCheckout = locationOf(hubProject).kind === 'local' && locationOf(ambient).kind === 'local';
  const directory = scope.directory ?? (localCheckout ? hubProject : null);
  const currentDirectory = scope.directory ?? (localCheckout ? ambient : null);
  const target = React.useCallback(() => {
    if (!current()) throw new Error('The server changed');
    return directory;
  }, [directory, current]);
  const plugins = React.useMemo(() => createPluginsStore(target, true), [target]);
  const skillsCatalog = React.useMemo(() => createSkillsCatalogStore(target, true), [target]);
  const loadMcpConfigs = useMcpConfigStore((state) => state.loadMcpConfigs);
  const createMcp = useMcpConfigStore((state) => state.createMcp);
  const deleteMcp = useMcpConfigStore((state) => state.deleteMcp);
  const setSelectedMcp = useMcpConfigStore((state) => state.setSelectedMcp);
  const refreshMcpStatus = useMcpStore((state) => state.refresh);
  const mcpStatuses = useMcpStore((state) => open ? state.getStatusForDirectory(currentDirectory) : EMPTY_MCP_STATUSES);
  const pluginEntries = useStore(plugins, (state) => open ? state.entries : EMPTY_PLUGIN_ENTRIES);
  const pluginRegistryInfo = useStore(plugins, (state) => open ? state.registryInfo : EMPTY_REGISTRY_INFO);
  const loadPlugins = useStore(plugins, (state) => state.loadPlugins);
  const createPluginEntry = useStore(plugins, (state) => state.createEntry);
  const deletePluginEntry = useStore(plugins, (state) => state.deleteEntry);
  const setSelectedPlugin = useStore(plugins, (state) => state.setSelected);
  const skills = useSkillsStore((state) => !open ? EMPTY_SKILLS : directory || !localCheckout ? selectSkillsForDirectory(state, directory) : state.skills);
  const loadSkills = useSkillsStore((state) => state.loadSkills);
  const installSkills = useStore(skillsCatalog, (state) => state.installSkills);
  const guests = useStore(catalog, (state) => open ? state.guests : EMPTY_GUESTS);

  React.useEffect(() => {
    if (!open) return;
    void loadMcpConfigs({ directory });
    void loadPlugins();
    void loadSkills(directory);
    void load();
    void refreshMcpStatus({ directory: currentDirectory });
  }, [open, directory, load, loadMcpConfigs, loadPlugins, loadSkills, refreshMcpStatus, currentDirectory]);
  return {
    machineName, current, currentDirectory, directory, send, load, guests,
    localCheckout, createMcp, deleteMcp, setSelectedMcp, mcpStatuses,
    pluginEntries, pluginRegistryInfo, createPluginEntry, deletePluginEntry, setSelectedPlugin,
    skills, installSkills,
  };
}

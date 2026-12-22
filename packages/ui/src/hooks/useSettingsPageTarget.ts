import React from 'react';
import { hasSettingsCheckout, useSettingsDirectory } from '@/hooks/useSettingsDirectory';
import { getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { captureSettingsTarget, selectSettingsTarget, settingsTarget, settingsTargetArea, useSettingsTarget } from '@/lib/settings/machine-target';
import { isLibraryPage } from '@/lib/settings/library-target';
import { getSettingsPageMeta, type SettingsPageSlug } from '@/lib/settings/metadata';
import { useAgentsStore } from '@/stores/useAgentsStore';
import { registerGlobalSettingsEditor } from '@/stores/catalogRefresh';
import { useCommandsStore } from '@/stores/useCommandsStore';
import { useConfigStore } from '@/stores/useConfigStore';
import { useMcpConfigStore } from '@/stores/useMcpConfigStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useSkillsStore } from '@/stores/useSkillsStore';
import { useUIStore } from '@/stores/useUIStore';

export function useSettingsPageTarget({ settingsSlug, isVSCode, isWindowed, isSettingsDialogOpen }: {
  settingsSlug: SettingsPageSlug;
  isVSCode: boolean;
  isWindowed: boolean | undefined;
  isSettingsDialogOpen: boolean;
}) {
  const activeProjectId = useProjectsStore((state) => state.activeProjectId);
  const legacyDirectory = useSettingsDirectory();
  const scope = settingsSlug === 'behavior' ? 'machine' : 'checkout';
  const area = settingsTargetArea(getSettingsPageMeta(settingsSlug)?.group);
  const target = useSettingsTarget(area ?? 'opencode', scope);
  const targeted = area !== null && !isVSCode;
  const runtime = getRuntimeKey();
  const [behaviorRuntime, setBehaviorRuntime] = React.useState<string | null>(null);
  const dirty = useUIStore((state) => state.libraryDraftDirty);
  const setLibraryDirty = useUIStore((state) => state.setLibraryDraftDirty);
  const behavior = settingsSlug === 'behavior' && targeted ? {
    all: behaviorRuntime === runtime, busy: dirty, setBusy: setLibraryDirty,
    setAll: (all: boolean) => setBehaviorRuntime(all ? runtime : null),
  } : undefined;
  React.useEffect(() => {
    if (settingsSlug !== 'behavior') setBehaviorRuntime(null);
  }, [settingsSlug]);
  const enterPage = async (next: SettingsPageSlug, confirmReplacement: () => Promise<boolean>) => {
    if (dirty) return false;
    if (isVSCode || next === settingsSlug || !isLibraryPage(next)) return true;
    const library = settingsTarget('library');
    if (library.directory) {
      const active = captureSettingsTarget('library');
      if (!await confirmReplacement() || !active()) return false;
      selectSettingsTarget('library', library.machine, null);
    }
    return true;
  };
  React.useEffect(() => subscribeRuntimeEndpointChanged(() => {
    setBehaviorRuntime(null);
    setLibraryDirty(false);
  }), [setLibraryDirty]);

  const settingsDirectory = targeted ? target.routeDirectory : legacyDirectory;
  const catalogReloadRevision = useConfigStore((state) => state.catalogReloadRevision);
  React.useEffect(() => {
    if ((targeted && !target.available) || (!isSettingsDialogOpen && !isVSCode && !isWindowed)) return;
    switch (settingsSlug) {
      case 'agents': if (isVSCode) void useAgentsStore.getState().loadAgents(settingsDirectory); break;
      case 'commands': if (isVSCode) void useCommandsStore.getState().loadCommands(settingsDirectory); break;
      case 'mcp': if (isVSCode) void useMcpConfigStore.getState().loadMcpConfigs({ directory: settingsDirectory }); break;
      case 'skills.installed':
      case 'skills.catalog': void useSkillsStore.getState().loadSkills(settingsDirectory); break;
    }
  }, [activeProjectId, catalogReloadRevision, isSettingsDialogOpen, isWindowed, isVSCode, settingsDirectory, settingsSlug, targeted, target.available]);

  const machineScope = settingsSlug === 'providers' || settingsSlug === 'web-search' || settingsSlug === 'plugins' || settingsSlug === 'skills.catalog' ? 'grid'
    : settingsSlug === 'agents' || settingsSlug === 'commands' || settingsSlug === 'mcp' ? settingsSlug : scope;
  const machineArea = settingsSlug === 'usage' || settingsSlug === 'git' ? settingsSlug : area;
  return { area, machineScope, machineArea, behavior, target, targeted, enterPage, dirty } as const;
}

export type EditorCatalog = 'agents' | 'commands' | 'mcp';

export function clearSettingsEditor(catalog: EditorCatalog) {
  if (catalog === 'agents') useAgentsStore.setState({ selectedAgentName: null, agentDraft: null });
  else if (catalog === 'mcp') useMcpConfigStore.setState({ selectedMcpName: null, mcpDraft: null });
  else useCommandsStore.setState({ selectedCommandName: null, commandDraft: null });
}

export function useSettingsEditorCatalog(catalog: EditorCatalog) {
  const directory = useSettingsDirectory();
  const revision = useConfigStore(state => state.catalogReloadRevision);
  React.useEffect(() => {
    if (catalog === 'agents') void useAgentsStore.getState().loadAgents(directory);
    else if (catalog === 'mcp') void useMcpConfigStore.getState().loadMcpConfigs({ directory });
    else void useCommandsStore.getState().loadCommands(directory);
  }, [catalog, directory, revision]);
  React.useEffect(() => {
    if (!hasSettingsCheckout(directory)) return catalog === 'mcp' ? undefined : registerGlobalSettingsEditor(catalog, directory);
    return () => clearSettingsEditor(catalog);
  }, [catalog, directory]);
}

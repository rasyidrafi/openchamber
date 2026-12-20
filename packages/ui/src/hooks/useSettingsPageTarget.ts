import React from 'react';
import { useSettingsDirectory } from '@/hooks/useSettingsDirectory';
import { getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { settingsTargetArea, useSettingsTarget } from '@/lib/settings/machine-target';
import { getSettingsPageMeta, type SettingsPageSlug } from '@/lib/settings/metadata';
import { useAgentsStore } from '@/stores/useAgentsStore';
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
  const libraryRuntime = getRuntimeKey();
  const [bulkRuntime, setBulkRuntime] = React.useState<string | null>(null);
  const [bulkProject, setBulkProject] = React.useState<string | null>(null);
  const libraryDirty = useUIStore((state) => state.libraryDraftDirty);
  const setLibraryDirty = useUIStore((state) => state.setLibraryDraftDirty);
  const libraryBulk = area === 'library' && targeted && bulkRuntime === libraryRuntime;
  const setLibraryBulk = (bulk: boolean) => setBulkRuntime(bulk ? libraryRuntime : null);
  React.useEffect(() => subscribeRuntimeEndpointChanged(() => {
    setBulkRuntime(null);
    setBulkProject(null);
    setLibraryDirty(false);
  }), [setLibraryDirty]);

  const settingsDirectory = targeted ? target.routeDirectory : legacyDirectory;
  const catalogReloadRevision = useConfigStore((state) => state.catalogReloadRevision);
  React.useEffect(() => {
    if (libraryBulk || (targeted && !target.available) || (!isSettingsDialogOpen && !isVSCode && !isWindowed)) return;
    switch (settingsSlug) {
      case 'agents': void useAgentsStore.getState().loadAgents(settingsDirectory); break;
      case 'commands': void useCommandsStore.getState().loadCommands(settingsDirectory); break;
      case 'mcp': void useMcpConfigStore.getState().loadMcpConfigs({ directory: settingsDirectory }); break;
      case 'skills.installed':
      case 'skills.catalog': void useSkillsStore.getState().loadSkills(settingsDirectory); break;
    }
  }, [activeProjectId, catalogReloadRevision, isSettingsDialogOpen, isWindowed, libraryBulk, isVSCode, settingsDirectory, settingsSlug, targeted, target.available]);

  return { area, scope, target, targeted, libraryRuntime, libraryDirty, libraryBulk, bulkProject, setBulkProject, setLibraryBulk, setLibraryDirty } as const;
}

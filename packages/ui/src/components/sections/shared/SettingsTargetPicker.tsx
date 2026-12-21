import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { useConfirmSnippetReplacement } from '@/components/sections/snippets/useConfirmSnippetReplacement';
import { useI18n } from '@/lib/i18n';
import { isVSCodeRuntime } from '@/lib/desktop';
import type { SettingsPageMeta } from '@/lib/settings/metadata';
import { cn } from '@/lib/utils';
import { useNodesStore } from '@/lib/locations/nodes-store';
import { captureSettingsTarget, selectSettingsTarget, settingsTarget, SettingsTargetSelection, type SettingsTargetArea } from '@/lib/settings/machine-target';
import { useLoadMachineMarks } from '@/hooks/useMachines';

export function SettingsTargetSelectionProvider({ children }: { children: React.ReactNode }) {
  const { confirmReplacement, dialog } = useConfirmSnippetReplacement();
  useLoadMachineMarks(!isVSCodeRuntime());
  const select = async (area: SettingsTargetArea, machine: string | null, directory: string | null) => {
    const target = settingsTarget(area);
    if (target.machine === machine && target.directory === directory) return;
    const active = captureSettingsTarget(area);
    if (area === 'library' && (!await confirmReplacement() || !active())) return;
    selectSettingsTarget(area, machine, directory);
  };
  return <SettingsTargetSelection.Provider value={select}>{children}{dialog}</SettingsTargetSelection.Provider>;
}

export function SettingsMachineMark({ machine }: { machine: string }) {
  const node = useNodesStore((state) => state.nodes.get(machine));
  if (!node) return null;
  const name = node.name || machine;
  return (
    <span className="inline-flex min-w-0 items-center gap-1 typography-meta font-normal normal-case tracking-normal text-muted-foreground">
      <Icon name="server" className="size-3 shrink-0" /><span dir="auto" className="truncate">{name}</span>
    </span>
  );
}

export function SettingsNavGroup({ group, first, mobile, children }: {
  group: SettingsPageMeta['group']; first: boolean; mobile: boolean; children: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-0.5">
      <div className={cn(
        'flex items-center justify-between gap-1 px-3 pb-1 text-muted-foreground sm:px-2 sm:pb-0.5',
        mobile ? 'typography-micro font-semibold uppercase tracking-wide' : 'typography-ui-label font-medium',
        first ? 'pt-1' : 'pt-4 sm:pt-3',
      )}>
        <span className="shrink-0">{t(`settings.view.nav.group.${group}`)}</span>
      </div>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

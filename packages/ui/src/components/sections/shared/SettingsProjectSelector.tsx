import React from 'react';
import {
    Select,
    SelectContent,
    SelectItem,
} from '@/components/ui/select';
import { ProjectIcon, ProjectPickerSheet } from '@/components/chat/composer/ui/DraftTargetSelectors';
import { getProjectDisplayLabel } from '@/components/chat/composer/state/useDraftTarget';
import { SettingsScopeLabel, SettingsScopeTrigger } from './SettingsScopeBar';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useUIStore } from '@/stores/useUIStore';
import { SettingsTargetAreaContext, SettingsTargetSelection, useSettingsTarget } from '@/lib/settings/machine-target';
import { locationOf } from '@/lib/locations/location';
import { useNodesStore } from '@/lib/locations/nodes-store';
import { dropdownTriggerVariants } from '@/components/ui/dropdown-trigger';
import { useThemeSystem } from '@/contexts/useThemeSystem';
import { Icon } from '@/components/icon/Icon';
import { isVSCodeRuntime } from '@/lib/desktop';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { useProjectsInSidebarOrder } from '@/components/session/sidebar/list/useProjectsInSidebarOrder';

export const SettingsProjectSelector: React.FC<{ className?: string; globalLabel?: string }> = ({ className, globalLabel }) => {
  const { t } = useI18n();
  const { currentTheme } = useThemeSystem();
  const isMobile = useUIStore((state) => state.isMobile);
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const sortedProjects = useProjectsInSidebarOrder(useProjectsStore((state) => state.projects));
  const area = React.useContext(SettingsTargetAreaContext);
  const target = useSettingsTarget(area);
  const node = useNodesStore((state) => target.machine ? state.nodes.get(target.machine) : null);
  const select = React.useContext(SettingsTargetSelection);
  if (isVSCodeRuntime() || (!target.directories.length && !target.directory)) return null;

  const checkout = (path: string) => ({
    id: path, path, label: node?.projects.find((project) => project.directory === path)?.name || locationOf(path).path,
  });
  const global = { id: 'machine-only', path: '', label: globalLabel ?? t('settings.common.scope.global') };
  const projects = [global, ...(target.machine
    ? [...new Set(target.directories)].map(checkout)
    : sortedProjects.filter((project) => locationOf(project.path).kind === 'local'))];
  const activeProject = target.directory ? projects.find((p) => p.path === target.directory) ?? checkout(target.directory) : global;
  const handleSelect = (id: string) => {
    const project = projects.find((entry) => entry.id === id);
    if (project) select?.(area, target.machine, project.path || null);
  };

  const label = (project: typeof activeProject) => (
    <SettingsScopeLabel icon={<ProjectIcon project={project} theme={currentTheme} />}>
      {getProjectDisplayLabel(project)}
    </SettingsScopeLabel>
  );

  if (isMobile) {
    return (
      <>
        <div className={cn(className)}>
          <button
            type="button"
            aria-label={t('settings.shared.projectSelector.switchProjectAria')}
            title={t('settings.shared.projectSelector.switchProjectTitle')}
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            onClick={() => setSheetOpen(true)}
            className={cn(
              dropdownTriggerVariants({ size: 'touch' }),
              'w-full min-w-0',
            )}
          >
            {label(activeProject)}
            <Icon name="arrow-down-s" className="size-4 opacity-50" />
          </button>
        </div>
        <ProjectPickerSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          projects={projects}
          selectedProjectId={activeProject.id}
          onSelectProject={handleSelect}
          theme={currentTheme}
          title={t('settings.shared.projectSelector.sheetTitle')}
          searchPlaceholder={t('settings.shared.projectSelector.searchPlaceholder')}
        />
      </>
    );
  }

  return (
    <div className={cn(className)}>
      <Select
        value={activeProject.id}
        onValueChange={(value) => {
          if (!value) return;
          handleSelect(value);
        }}
      >
        <SettingsScopeTrigger
          aria-label={t('settings.shared.projectSelector.switchProjectAria')}
          title={t('settings.shared.projectSelector.switchProjectTitle')}
        >
          {label(activeProject)}
        </SettingsScopeTrigger>
        <SelectContent fitContent>
          {projects.map((project) => (
            <SelectItem key={project.id} value={project.id} className="max-w-[24rem] truncate">
              {label(project)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
};

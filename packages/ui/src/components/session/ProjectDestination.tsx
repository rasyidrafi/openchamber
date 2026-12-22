import React from 'react';
import { MachineSelect } from '@/components/sections/shared/SettingsScopeBar';
import { MachineList } from '@/components/sections/projects/ProjectMachineScope';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { MobileOverlayPanel } from '@/components/ui/MobileOverlayPanel';
import { useDeviceInfo } from '@/lib/device';
import { useMachines } from '@/hooks/useMachines';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { useI18n } from '@/lib/i18n';

export interface DirectoryExplorerDialogProps {
  initialMachine?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onProjectAdded?: (project: { id: string; path: string }) => void;
}

export type ExplorerProps = DirectoryExplorerDialogProps & { picker?: (disabled: boolean) => React.ReactNode };

export function ProjectExplorerFrame({ machine, onClose, footer, children }: {
  machine?: React.ReactNode;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  const { isMobile } = useDeviceInfo();
  const title = t('directoryExplorerDialog.actions.addProject');
  if (isMobile) return (
    <MobileOverlayPanel open onClose={onClose} title={title} footer={footer}
      className="h-[88dvh] max-h-[720px]" contentMaxHeightClassName="flex-1"
      renderHeader={machine ? close => (
        <div className="flex shrink-0 items-center gap-2 border-b border-edge-muted py-2 ps-4 pe-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <h2 className="shrink-0 max-w-[45%] typography-ui-label font-semibold text-foreground">{title}</h2>
            {machine}
          </div>
          {close}
        </div>
      ) : undefined}>
      {children}
    </MobileOverlayPanel>
  );
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="h-[min(36rem,80vh)] max-w-[45rem] gap-0 overflow-hidden p-0" initialFocus={false}>
        {machine && (
          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 py-2 ps-4 pe-11">
            <DialogTitle>{title}</DialogTitle>
            {machine}
          </div>
        )}
        <DialogDescription className="sr-only">{t('directoryExplorerDialog.description')}</DialogDescription>
        <div className="flex min-h-0 flex-1">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

export function ProjectDestination({ Explorer, ...props }: DirectoryExplorerDialogProps & { Explorer: React.ComponentType<ExplorerProps> }) {
  const nodes = useMachines();
  const { runtime } = useRuntimeAPIs();
  const [machine, setMachine] = React.useState(props.initialMachine ?? 'local');
  const picker = !runtime.isVSCode && !props.onProjectAdded && (nodes.length > 0 || machine !== 'local')
    ? (disabled: boolean) => <MachineSelect wide nodes={nodes} value={machine} onChange={setMachine} disabled={disabled} /> : undefined;
  const explorer = <Explorer key={machine} {...props} picker={picker} />;
  if (machine === 'local' || !picker) return explorer;
  return <MachineList key={machine} machine={machine} fallback={status => (
    <ProjectExplorerFrame machine={picker(false)} onClose={() => props.onOpenChange(false)}>
      <div className="px-2 pt-2 sm:px-4 sm:pt-3">{status}</div>
    </ProjectExplorerFrame>
  )}>{explorer}</MachineList>;
}

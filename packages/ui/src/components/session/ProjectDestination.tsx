import React from 'react';
import { MachineSelect } from '@/components/sections/shared/SettingsScopeBar';
import { MachineList } from '@/components/sections/projects/ProjectMachineScope';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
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

export function ProjectDestination({ Explorer, ...props }: DirectoryExplorerDialogProps & { Explorer: React.ComponentType<ExplorerProps> }) {
  const { t } = useI18n();
  const nodes = useMachines();
  const { runtime } = useRuntimeAPIs();
  const [machine, setMachine] = React.useState(props.initialMachine ?? 'local');
  const picker = !runtime.isVSCode && !props.onProjectAdded && (nodes.length > 0 || machine !== 'local')
    ? (disabled: boolean) => <MachineSelect nodes={nodes} value={machine} onChange={setMachine} disabled={disabled} /> : undefined;
  const explorer = <Explorer key={machine} {...props} picker={picker} />;
  if (machine === 'local' || !picker) return explorer;
  return <MachineList key={machine} machine={machine} fallback={status => <Dialog open onOpenChange={props.onOpenChange}>
    <DialogContent><DialogTitle>{t('directoryExplorerDialog.actions.addProject')}</DialogTitle>{picker(false)}{status}</DialogContent>
  </Dialog>}>{explorer}</MachineList>;
}

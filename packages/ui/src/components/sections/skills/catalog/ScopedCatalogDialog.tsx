import React from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SETTINGS_SELECT_ROW_TRIGGER_CLASS } from '@/components/sections/shared/SettingsSection';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useLibraryEditorLifetime } from '@/hooks/useLibraryRead';
import { useI18n } from '@/lib/i18n';
import { skillScopeOf } from '@/lib/settings/library-bulk-skills';
import { planScopedInstall, planScopedUninstall, type Destination, type InstallStep, type ScopedCatalogRow } from './scopedCatalog';

const actionable = (step: InstallStep) => step.apply && ['ready', 'failed', 'auth'].includes(step.status);

type Operation = { operation: 'install' | 'uninstall'; rows: ScopedCatalogRow[] } | { operation: 'remove'; steps: InstallStep[] };

export function ScopedCatalogDialog({ action, onClose, blocked, assertCurrent, setFieldDirty }: {
  action: Operation; onClose: (applied: boolean) => void;
  blocked?: boolean; assertCurrent: () => void; setFieldDirty: (field: string, dirty: boolean) => void;
}) {
  const { t } = useI18n();
  const [destination, setDestination] = React.useState<Destination>('opencode');
  const [submitted, setSubmitted] = React.useState<InstallStep[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const inFlight = React.useRef(false);
  const mounted = useLibraryEditorLifetime();
  React.useLayoutEffect(() => {
    setFieldDirty('skills.catalog.confirmation', true);
    return () => setFieldDirty('skills.catalog.confirmation', false);
  }, [setFieldDirty]);
  const removing = action.operation !== 'install';
  const plan = submitted ?? (action.operation === 'remove' ? action.steps : action.rows.flatMap((row) => removing ? planScopedUninstall(row) : planScopedInstall(row, destination)));
  const canApply = !blocked && !busy && plan.some(actionable)
    && plan.every((step) => step.status !== 'unavailable' && step.status !== 'differentRevision');
  const apply = async () => {
    if (!canApply || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const byTarget = new Map<string | null, InstallStep[]>();
      for (const step of plan) {
        const group = byTarget.get(step.target.machine);
        if (group) group.push(step);
        else byTarget.set(step.target.machine, [step]);
      }
      const result = await Promise.all([...byTarget.values()].map(async (steps) => {
        const results: InstallStep[] = [];
        for (const step of steps) {
          results.push(actionable(step) && step.apply ? { ...step, status: await step.apply(assertCurrent) } : step);
        }
        return results;
      }));
      if (mounted.current) setSubmitted(result.flat());
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const title = t(action.operation === 'remove' ? 'settings.skills.catalog.page.removeDialog.title'
    : removing ? 'settings.skills.sidebar.deleteDialog.title' : 'settings.skills.catalog.installSkill.title');
  const project = plan[0] && skillScopeOf(plan[0].target) === 'project';
  const destinationLabel = (value: Destination) => t(project
    ? value === 'agents' ? 'settings.skills.location.option.projectAgents.label' : 'settings.skills.location.option.projectOpencode.label'
    : value === 'agents' ? 'settings.skills.location.option.userAgents.label' : 'settings.skills.location.option.userOpencode.label');
  return <Dialog open onOpenChange={(open) => { if (!open && !inFlight.current) onClose(!!submitted); }}>
    <DialogContent className="max-w-md">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{action.operation === 'remove' ? t('settings.skills.catalog.page.removeDialog.description')
          : removing ? action.rows.map((row) => row.choice.skillName).join(', ') : t('settings.skills.bulkCatalog.confirm')}</DialogDescription>
      </DialogHeader>
      {!removing && <div className="flex flex-wrap items-center gap-2">
        <span>{t('settings.skills.catalog.installSkill.field.destination')}</span>
        <Select value={destination} disabled={busy || !!submitted} onValueChange={(value) => { if (value === 'opencode' || value === 'agents') setDestination(value); }}>
          <SelectTrigger className={SETTINGS_SELECT_ROW_TRIGGER_CLASS} aria-label={t('settings.skills.catalog.installSkill.field.destination')}><SelectValue>{destinationLabel(destination)}</SelectValue></SelectTrigger>
          <SelectContent><SelectItem value="opencode">{destinationLabel('opencode')}</SelectItem><SelectItem value="agents">{destinationLabel('agents')}</SelectItem></SelectContent>
        </Select>
      </div>}
      <ul className="max-h-52 space-y-1 overflow-y-auto typography-meta" aria-live="polite">
        {plan.filter((step) => !removing || step.status !== 'installed' || step.apply).map(({ target, name, key, status }) => <li className="flex flex-wrap justify-between gap-x-2" key={key}>
          <span><bdi>{target.label}</bdi>{name && <> · <bdi>{name}</bdi></>}</span>
          <span className="text-muted-foreground">{t(removing && status === 'ready' ? 'settings.common.actions.delete'
            : removing && status === 'installed' ? 'settings.skills.bulkCatalog.done'
              : removing && status === 'failed' ? 'settings.skills.sidebar.toast.deleteSkillFailed' : `settings.skills.bulkCatalog.${status}`)}</span>
        </li>)}
      </ul>
      <DialogFooter>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => onClose(!!submitted)}>{t(submitted ? 'settings.skills.bulkCatalog.done' : 'settings.common.actions.cancel')}</Button>
        {(!submitted || plan.some(actionable)) && <Button size="sm" variant={removing ? 'destructive' : 'default'} disabled={!canApply} onClick={() => void apply()}>
          {t(action.operation === 'remove' ? 'settings.skills.catalog.page.actions.removeCatalog' : removing ? 'settings.common.actions.delete' : busy ? 'settings.skills.catalog.installSkill.actions.installing'
            : submitted ? 'settings.skills.bulkCatalog.retry' : 'settings.skills.catalog.installSkill.actions.install')}
        </Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

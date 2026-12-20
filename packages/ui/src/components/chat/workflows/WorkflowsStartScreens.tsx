import React from 'react';

import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { Button } from '@/components/ui/button';
import { PanelEmptyState } from '@/components/ui/PanelEmptyState';
import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import type { I18nKey } from '@/lib/i18n/messages/en';
import { updateDesktopSettings } from '@/lib/persistence';
import type { NewWorkflowPreset, NewWorkflowStart } from '@/lib/workflows/newWorkflow';
import { useUIStore } from '@/stores/useUIStore';
import { useEnterprisePolicyStore } from '@/stores/useEnterprisePolicyStore';

export type { NewWorkflowPreset };

const EXAMPLES: readonly { icon: IconName; title: I18nKey; hint: I18nKey; task: I18nKey; start: NewWorkflowStart; when: I18nKey | null }[] = [
  { icon: 'git-pull-request', title: 'workflows.panel.example.review.title', hint: 'workflows.panel.example.review.hint', task: 'workflows.panel.example.review.task', start: 'manual', when: null },
  { icon: 'calendar-schedule', title: 'workflows.panel.example.triage.title', hint: 'workflows.panel.example.triage.hint', task: 'workflows.panel.example.triage.task', start: 'schedule', when: 'workflows.panel.example.triage.when' },
  { icon: 'github', title: 'workflows.panel.example.pr.title', hint: 'workflows.panel.example.pr.hint', task: 'workflows.panel.example.pr.task', start: 'event', when: 'workflows.panel.example.pr.when' },
];

export const WorkflowsEmptyState: React.FC<{ onNew: (preset: NewWorkflowPreset | null) => void }> = ({ onNew }) => {
  const { t } = useI18n();
  return (
    <PanelEmptyState icon="flow-chart" title={t('workflows.panel.empty.title')} description={t('workflows.panel.empty.body')}>
      <Button type="button" onClick={() => onNew(null)}>
        <Icon name="add" className="size-4" />
        {t('workflows.panel.empty.new')}
      </Button>
      <section className="mt-2 flex w-full flex-col gap-1">
        <h3 className="px-1 typography-meta text-muted-foreground">{t('workflows.panel.empty.examples')}</h3>
        {EXAMPLES.map((example) => (
          <button
            key={example.title}
            type="button"
            onClick={() => onNew({ task: t(example.task), start: example.start, when: example.when ? t(example.when) : '' })}
            className="oc-tile oc-tile-hover flex min-w-0 flex-col gap-0.5 rounded-lg px-3 py-2 text-start"
          >
            <span className="flex min-w-0 items-center gap-2 typography-meta text-foreground">
              <Icon name={example.icon} className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{t(example.title)}</span>
            </span>
            <span className="typography-micro text-muted-foreground">{t(example.hint)}</span>
          </button>
        ))}
      </section>
    </PanelEmptyState>
  );
};

export const WorkflowsEnableState: React.FC = () => {
  const { t } = useI18n();
  const setEnabled = useUIStore((state) => state.setAgentWorkflowToolEnabled);
  const allowedByPolicy = useEnterprisePolicyStore((state) => state.workflows.enabled);
  const [busy, setBusy] = React.useState(false);
  const enable = async () => {
    setBusy(true);
    try {
      const saved = await updateDesktopSettings({ agentWorkflowToolEnabled: true });
      if (saved.ok) setEnabled(true);
      else toast.error(t('workflows.panel.enable.failed'));
    } catch (error) {
      toast.error(t('workflows.panel.enable.failed'), { description: error instanceof Error ? error.message : undefined });
    } finally {
      setBusy(false);
    }
  };
  return (
    <PanelEmptyState
      icon="flow-chart"
      title={t('workflows.panel.enable.title')}
      description={t(allowedByPolicy ? 'workflows.panel.enable.body' : 'workflows.panel.enable.managed')}
    >
      {allowedByPolicy && (
        <Button type="button" disabled={busy} onClick={() => void enable()}>
          <Icon name="flow-chart" className="size-4" />
          {t('workflows.panel.enable.action')}
        </Button>
      )}
    </PanelEmptyState>
  );
};

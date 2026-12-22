import React from 'react';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { agentToolGroups } from '@/lib/settings/agentTools';
import { ToolAccess, ToolAccessScope } from './ToolAccess';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ModelSelector } from '../agents/ModelSelector';
import { AgentSelector } from '../commands/AgentSelector';
import { FieldLayers } from '../shared/FieldLayers';
import { SettingsSection, SettingsControlGroup, SettingsFieldRow, SettingsCheckboxRow, SETTINGS_SELECT_ROW_TRIGGER_CLASS } from '../shared/SettingsSection';
import type { Editor } from './MachineScope';
import type { Value } from './machineFields';

type Choice = readonly [string | number, string];
type FieldProps = {
  editor: Editor; field: string; label: I18nKey; item?: string;
  description?: string; footer?: React.ReactNode;
  options?: readonly Choice[]; picker?: 'model' | 'agent'; disabled?: boolean;
};

function Draft({ label, value, mixed, disabled, submit }: {
  label: string; value: Value; mixed: boolean; disabled: boolean; submit: (value: Value) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = React.useState<string>();
  const numeric = Number.isFinite(value);
  const save = () => {
    if (draft === undefined || disabled || (numeric && (!draft || !Number.isFinite(Number(draft))))) return;
    submit(numeric ? Number(draft) : draft.trim());
    setDraft(undefined);
  };
  return <>
    <Input aria-label={label} className={numeric ? 'w-24' : 'min-w-0 max-w-64'} type={numeric ? 'number' : 'text'}
      disabled={disabled} placeholder={t(mixed ? 'settings.scope.mixed' : 'settings.scope.empty')}
      value={draft ?? (mixed ? '' : String(value))} onChange={event => setDraft(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter') save(); if (event.key === 'Escape') setDraft(undefined); }} />
    {draft !== undefined && <Button size="sm" disabled={disabled || (numeric && !draft)} onClick={save}>{t('settings.common.actions.saveChanges')}</Button>}
  </>;
}

export function MachineField({ editor, field, label, options, picker, item, description, footer, disabled: blocked }: FieldProps) {
  const { t } = useI18n();
  const { rows, save } = editor;
  const first = rows[0];
  const value = first.fields[field];
  if (rows.some(row => !Object.hasOwn(row.fields, field))) return null;
  const title = t(label);
  const disabled = editor.disabled || !!blocked;
  const mixed = rows.some(row => row.fields[field] !== value);
  const display = (raw: Value) => options?.find(([id]) => id === raw)?.[1] ?? (raw === true || raw === false
    ? t(raw ? 'settings.scope.on' : 'settings.webSearch.option.off') : String(raw) || t('settings.scope.empty'));
  const submit = (next: Value) => save(field, next);
  const layers = mixed && <FieldLayers label={title} disabled={disabled} apply={() => submit(value)}
    entries={rows.map(({ id, name, fields }) => ({ id, name, raw: fields[field], value: display(fields[field]) }))} />;
  if (value === true || value === false) return <SettingsCheckboxRow settingsItem={item} label={title} ariaLabel={title} labelAccessory={layers}
    description={description} footer={footer} checked={!mixed && value} indeterminate={mixed} disabled={disabled} onChange={submit} />;
  const current = mixed ? '' : String(value);
  const slash = current.indexOf('/');
  return <SettingsFieldRow settingsItem={item} label={title} labelAccessory={layers}>
    {options ? <Select value={mixed ? 'mixed' : current} disabled={disabled} onValueChange={id => {
      const choice = options.find(([key]) => String(key) === id);
      if (choice) submit(choice[0]);
    }}>
      <SelectTrigger aria-label={title} className={SETTINGS_SELECT_ROW_TRIGGER_CLASS}><SelectValue>{mixed ? t('settings.scope.mixed') : display(value)}</SelectValue></SelectTrigger>
      <SelectContent>{options.map(([key, name]) => <SelectItem key={key} value={String(key)}>{name}</SelectItem>)}</SelectContent>
    </Select> : picker === 'model' ? <ModelSelector directory={first.directory ?? null} disabled={disabled}
      providerId={slash > 0 ? current.slice(0, slash) : ''} modelId={slash > 0 ? current.slice(slash + 1) : ''}
      placeholder={mixed ? t('settings.scope.mixed') : undefined}
      onChange={(provider, model) => submit(provider && model ? `${provider}/${model}` : '')} />
      : picker === 'agent' ? <fieldset disabled={disabled} className="min-w-0"><AgentSelector directory={first.directory ?? null}
        agentName={current} placeholder={mixed ? t('settings.scope.mixed') : undefined} onChange={submit} /></fieldset>
        : <Draft key={JSON.stringify([field, mixed, value])} label={title} mixed={mixed} value={value} disabled={disabled} submit={submit} />}
  </SettingsFieldRow>;
}

export function SessionFields({ editor }: { editor: Editor }) {
  const { t } = useI18n();
  const archived = editor.rows.some(row => row.fields.sessionRetentionOnlyArchived);
  const model = (field: string, variant: string, label: I18nKey) => <>
    <MachineField editor={editor} field={field} label={label} picker="model" />
    {editor.rows.some(row => row.fields[field]) && <MachineField editor={editor} field={variant} label="settings.agents.page.field.variant" disabled={editor.rows.some(row => row.fields[field] !== editor.rows[0].fields[field])} />}
  </>;
  return <>
    <SettingsSection title={t('settings.openchamber.defaults.newSessionsTitle')}>
      {model('defaultModel', 'defaultVariant', 'settings.openchamber.defaults.field.model')}
      <MachineField editor={editor} field="defaultAgent" label="settings.openchamber.defaults.field.agent" picker="agent" />
    </SettingsSection>
    <SettingsSection title={t('settings.openchamber.defaults.chatsTitle')}>
      {model('chatsDefaultModel', 'chatsDefaultVariant', 'settings.openchamber.defaults.field.model')}
      <MachineField editor={editor} field="chatsDefaultAgent" label="settings.openchamber.defaults.field.agent" picker="agent" />
    </SettingsSection>
    <SettingsSection title={t('settings.layout.sessions.helperModels.title')}>
      <MachineField editor={editor} field="smallModelUseDefault" label="settings.openchamber.defaults.smallModel.useDefault" />
      {model('smallModelOverride', 'smallModelVariant', 'settings.openchamber.defaults.smallModel.title')}
      {model('titleModelOverride', 'titleModelVariant', 'settings.openchamber.defaults.titleModel.title')}
      {model('walkthroughModelOverride', 'walkthroughModelVariant', 'settings.openchamber.defaults.walkthroughModel.title')}
      {model('fallbackModel', 'fallbackVariant', 'settings.openchamber.defaults.field.fallbackModel')}
    </SettingsSection>
    <SettingsSection title={t('settings.openchamber.sessionCost.title')}>
      <MachineField editor={editor} field="sessionCostAlertsEnabled" label="settings.openchamber.sessionCost.field.enabled" />
      <MachineField editor={editor} field="sessionCostWarnThreshold" label="settings.openchamber.sessionCost.field.warnAt" />
      <MachineField editor={editor} field="sessionCostCriticalThreshold" label="settings.openchamber.sessionCost.field.criticalAt" />
    </SettingsSection>
    <SettingsSection title={t('settings.openchamber.sessionRetention.title')}>
      <MachineField editor={editor} field="autoDeleteEnabled" label="settings.openchamber.sessionRetention.field.enableAutoCleanup" />
      <MachineField editor={editor} field="sessionRetentionOnlyArchived" label="settings.layout.sessions.retention.target.archived" />
      <MachineField editor={editor} field="sessionRetentionIncludeInWork" label="settings.openchamber.sessionRetention.field.includeInWork" disabled={archived} />
      <MachineField editor={editor} field="autoDeleteAfterDays" label="settings.openchamber.sessionRetention.field.retentionPeriod" />
      <MachineField editor={editor} field="sessionRetentionAction" label="settings.openchamber.sessionRetention.field.whenSessionsExpire" disabled={archived}
        options={['archive', 'delete'].map(action => [action, t(action === 'archive' ? 'settings.openchamber.sessionRetention.action.archive' : 'settings.openchamber.sessionRetention.action.delete')])} />
    </SettingsSection>
    <SettingsSection title={t('settings.openchamber.finishedWorktrees.title')}>
      <MachineField editor={editor} field="worktreeArchiveOnDoneEnabled" label="settings.openchamber.finishedWorktrees.field.archiveOnDone" />
      <MachineField editor={editor} field="mergedWorktreeCleanupEnabled" label="settings.openchamber.mergedWorktreeCleanup.field.enable" />
    </SettingsSection>
  </>;
}

export function ContextFields({ editor }: { editor: Editor }) {
  const { t } = useI18n();
  return <>
    <SettingsSection title={t('settings.openchamber.defaults.promptCacheTitle')}>
      <MachineField editor={editor} field="mode" label="settings.openchamber.defaults.field.sessionWarming"
        options={(['off', 'session', 'all'] as const).map(id => [id, t(`settings.openchamber.defaults.sessionWarming.${id}`)])} />
      <MachineField editor={editor} field="minutes" label="settings.openchamber.defaults.sessionWarming.duration" disabled={editor.rows.some(row => row.fields.mode === 'off')}
        options={([30, 60, 120, 180] as const).map(n => [n, t(`settings.openchamber.defaults.sessionWarming.duration.${n}`)])} />
    </SettingsSection>
    <SettingsSection title={t('settings.openchamber.defaults.compaction.title')}>
      <MachineField editor={editor} field="auto" label="settings.openchamber.defaults.compaction.auto" />
      <MachineField editor={editor} field="background" label="settings.openchamber.defaults.compaction.background" />
      <MachineField editor={editor} field="keepTokens" label="settings.openchamber.defaults.compaction.keep" />
      <MachineField editor={editor} field="buffer" label="settings.openchamber.defaults.compaction.buffer" />
    </SettingsSection>
  </>;
}

export function GeneralFields({ editor }: { editor: Editor }) {
  const { t } = useI18n();
  const tools = agentToolGroups.map(group => {
    const available = group.tools.filter(tool => editor.rows.every(row => row.fields[tool.enabled] === true || row.fields[tool.enabled] === false));
    if (!available.length) return null;
    return <SettingsControlGroup key={group.title} title={t(group.title)} contentClassName="space-y-3">
      {available.map(tool => <MachineField key={tool.action} editor={editor} field={tool.enabled} label={tool.label} item={tool.item}
        description={t(tool.summary)} footer={<>
          {editor.rows.length === 1 && editor.rows[0].fields[tool.enabled] === true && <ToolAccess item={tool.item} />}
          {tool.action === 'openchamber' && <MachineField editor={editor} field="leadsAutoCompact" item="sessions.lead-auto-compact" label="settings.openchamber.tools.name.compact" />}
          {tool.action === 'openchamber_memory' && editor.rows.every(row => row.fields.agentMemoryToolEnabled) && <MachineField editor={editor} field="agentMemoryDreamingEnabled" label="settings.openchamber.tools.dreaming.label" />}
        </>} />)}
    </SettingsControlGroup>;
  });
  const shells = ['auto', 'bash', 'zsh', 'sh', 'fish', 'pwsh', 'powershell', 'cmd', 'dash', 'ksh', 'nu'];
  return <>
    <SettingsSection title={t('settings.openchamber.opencodeCli.title')}>
      <MachineField editor={editor} field="opencodeBinary" label="settings.openchamber.opencodeCli.field.binaryPath" />
      <MachineField editor={editor} field="useGlobalOpenCodeService" label="settings.openchamber.opencodeCli.field.useSharedService" />
      <MachineField editor={editor} field="showOpenCodeUpdateNotifications" label="settings.openchamber.opencodeCli.field.showUpdateNotifications" />
    </SettingsSection>
    <SettingsSection title={t('settings.layout.general.terminal.title')}>
      <MachineField editor={editor} field="terminalShell" label="settings.openchamber.visual.field.terminalShell" options={shells.map(id => [id, id === 'auto' ? t('settings.openchamber.visual.option.terminalShell.auto') : id])} />
      <MachineField editor={editor} field="terminalLogin" label="settings.openchamber.visual.field.terminalLoginShell" />
    </SettingsSection>
    <SettingsSection title={t('settings.outboundProxy.title')}>
      <MachineField editor={editor} field="outboundProxyUrl" label="settings.outboundProxy.url" />
    </SettingsSection>
    <SettingsSection title={t('settings.openchamber.tools.title')} contentClassName="space-y-6">
      {editor.rows.length === 1 ? <ToolAccessScope machine={editor.rows[0].id}>{tools}</ToolAccessScope> : tools}
    </SettingsSection>
  </>;
}

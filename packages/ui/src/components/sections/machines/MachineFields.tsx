import React from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NumberInput } from '@/components/ui/number-input';
import { useI18n } from '@/lib/i18n';
import { savePreference, type Machine, type MachinePreferences } from '@/lib/locations/nodes-api';
import { useMachinePreferences } from '@/hooks/useMachinePreferences';
import { captureRuntimeInstance, getRuntimeKey } from '@/lib/runtime-switch';
import { refreshHub, useHubName } from '@/hooks/useHub';
import { MachineSelect, SettingsScopeBar } from '../shared/SettingsScopeBar';
import { SettingsSection, SettingsCheckboxRow, SettingsStackedField, SETTINGS_NUMBER_INPUT_CLASS } from '../shared/SettingsSection';
import { FieldLayers } from '../shared/FieldLayers';

type Key = keyof MachinePreferences;
type Value = MachinePreferences[Key];
type Destination = { id: string; name: string };
type Edit = { key: Key; value: Value; ids: string[] };

export function MachineFields({ nodes }: { nodes: Machine[] }) {
  const [scope, setScope] = React.useState('local');
  const [busy, setBusy] = React.useState(false);
  const name = useHubName();
  const targets = [{ id: 'local', name }, ...nodes.filter(node => scope === 'all' || node.id === scope)];
  const identity = JSON.stringify([getRuntimeKey(), scope, targets.map(node => node.id)]);
  return <SettingsSection contentClassName="space-y-5">
    <SettingsScopeBar machine={<MachineSelect bulk nodes={nodes} disabled={busy} value={scope} onChange={setScope} />} />
    <Editor key={identity} scope={scope} targets={targets} busy={busy} setBusy={setBusy} />
  </SettingsSection>;
}

function Editor({ scope, targets, busy, setBusy }: { scope: string; targets: Destination[]; busy: boolean; setBusy: (value: boolean) => void }) {
  const { t } = useI18n();
  const { rows, setRows, reload } = useMachinePreferences(targets);
  const [retry, setRetry] = React.useState<Edit | null>(null);
  const [invalid, setInvalid] = React.useState(false);
  const pending = React.useRef(false);
  if (!rows) return <p className="typography-meta text-muted-foreground">{t('common.loading')}</p>;
  const missing = targets.filter(target => !rows.has(target.id));
  const hub = rows.get('local');
  const current = rows.get(scope === 'all' ? 'local' : scope);
  if (!hub || !current || missing.length) return <div role="status" className="typography-meta text-muted-foreground">
    {missing.map(target => target.name).join(', ') || scope}: {t('common.unavailable')} <Button size="sm" variant="outline" onClick={reload}>{t('settings.machines.retry')}</Button>
  </div>;
  const save = async (edit: Edit) => {
    if (pending.current || !edit.ids.length) return;
    pending.current = true;
    setBusy(true);
    const active = captureRuntimeInstance();
    const next = new Map(rows);
    const failed: string[] = [];
    await Promise.all(edit.ids.map(async id => {
      const before = rows.get(id);
      if (!before) return;
      try { next.set(id, await savePreference(id, edit.key, before[edit.key], edit.value)); }
      catch { failed.push(id); }
    }));
    pending.current = false;
    setBusy(false);
    if (!active()) return;
    if (edit.ids.includes('local')) void refreshHub();
    setRows(next);
    setRetry(failed.length ? { ...edit, ids: failed } : null);
  };
  const change = (key: Key, value: Value) => {
    const changed = targets.filter(({ id }) => (scope === 'all' || scope === id) && rows.get(id)?.[key] !== value);
    void save({ key, value, ids: changed.map(node => node.id) });
  };
  const mixed = (key: Key) => scope === 'all' && targets.some(node => rows.get(node.id)?.[key] !== hub[key]);
  const format = (key: Key, row: MachinePreferences) => key === 'autoIncludesLocal'
    ? t(row.autoIncludesLocal ? 'settings.scope.on' : 'settings.skills.page.use.off')
    : String(row[key] || t('settings.scope.empty'));
  const disabled = busy || !!retry;
  const saveError = retry && (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
      <span role="alert" className="typography-meta text-destructive [overflow-wrap:anywhere]">
        {t('settings.common.status.saveFailed')}: <bdi>{targets.filter(node => retry.ids.includes(node.id)).map(node => node.name).join(', ')}</bdi>
      </span>
      <div className="flex shrink-0 items-center gap-1">
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void save(retry)}>{t('settings.machines.retry')}</Button>
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => { setRetry(null); setRows(null); reload(); }}>{t('settings.common.actions.cancel')}</Button>
      </div>
    </div>
  );
  const label = (key: Key, text: string) => <span className="inline-flex items-center gap-1.5">{text}
    <FieldLayers label={text || auto} entries={targets.flatMap(({ id, name }) => {
      const row = rows.get(id);
      return row ? [{ id, name, raw: row[key], value: format(key, row) }] : [];
    })} apply={() => change(key, hub[key])} disabled={disabled} />
  </span>;
  const limit = t('settings.machines.slots.labelPlain');
  const auto = t('settings.machines.auto');
  const textField = (key: 'nodeProjectsRoot' | 'machinePreviewDomain') => {
    const domain = key === 'machinePreviewDomain';
    const title = t(domain ? 'settings.machines.previewDomain' : 'settings.machines.projectsFolder.label');
    const value = mixed(key) ? '' : current[key];
    return <SettingsStackedField label={label(key, title)} info={domain ? undefined : t('settings.machines.projectsFolder.info')} settingsItem={domain ? 'machines.preview-domain' : 'machines.projects-folder'} controlClassName="flex-col items-stretch">
      <Input key={`${value}:${mixed(key)}:${!!retry}`} aria-label={title} dir="ltr" disabled={disabled} defaultValue={value} maxLength={domain ? 512 : 4096}
        placeholder={mixed(key) ? t('settings.scope.mixed') : domain ? 'https://preview.example.net' : '~/projects'}
        onChange={() => { if (domain) setInvalid(false); }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        onBlur={event => {
          const next = event.target.value.trim();
          if (next === value || disabled) return;
          if (domain && next && (!URL.canParse(next) || !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?\/?$/i.test(next))) { setInvalid(true); return; }
          change(key, next);
        }} />
      {domain && invalid && <p role="alert" className="typography-meta text-destructive">{t('settings.machines.previewDomainFormat')}</p>}
      {retry?.key === key && saveError}
    </SettingsStackedField>;
  };
  return <>
    <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-[auto_minmax(0,24rem)] @3xl:gap-10">
      <SettingsStackedField label={label('nodeAgentSlots', limit)} info={t('settings.machines.slots.info')} settingsItem="machines.local-slots" controlClassName="flex-col items-start">
        <NumberInput min={1} max={64} value={mixed('nodeAgentSlots') ? undefined : current.nodeAgentSlots} disabled={disabled} aria-label={limit} className={SETTINGS_NUMBER_INPUT_CLASS}
          placeholder={t('settings.scope.mixed')} onValueChange={value => change('nodeAgentSlots', value)} />
        {retry?.key === 'nodeAgentSlots' && saveError}
      </SettingsStackedField>
      {textField('nodeProjectsRoot')}{textField('machinePreviewDomain')}
    </div>
    <div data-settings-item="machines.auto-local" className="space-y-2">
      <div className="flex items-center gap-1.5">
        <SettingsCheckboxRow checked={!mixed('autoIncludesLocal') && current.autoIncludesLocal} indeterminate={mixed('autoIncludesLocal')} disabled={disabled} onChange={value => change('autoIncludesLocal', value)} label={auto} ariaLabel={auto} info={t('settings.machines.autoInfo')} />
        {label('autoIncludesLocal', '')}
      </div>
      {retry?.key === 'autoIncludesLocal' && <div className="ps-6">{saveError}</div>}
    </div>
  </>;
}

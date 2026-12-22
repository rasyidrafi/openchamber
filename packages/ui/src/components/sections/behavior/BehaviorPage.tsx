import React from 'react';
import { Textarea } from '@/components/ui/textarea';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { useBulkBehavior } from '@/hooks/useBulkBehavior';
import { FieldLayers } from '../shared/FieldLayers';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  getResponseStylePresetInstructions,
  isResponseStylePreset,
  RESPONSE_STYLE_PRESETS,
  type ResponseStylePreset,
} from '@/lib/responseStyle';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { useSettingsTarget } from '@/lib/settings/machine-target';
import { remoteDirectoryHeaders } from '@/lib/locations/location';
import { isVSCodeRuntime } from '@/lib/desktop';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import {
  useAutosave,
  AUTOSAVE_SAVED,
  AUTOSAVE_UNCHANGED,
  autosaveFailed,
  type AutosaveResult,
} from '@/components/sections/shared/SettingsAutosave';
import {
  SettingsSection,
  SettingsLoading,
  SettingsCheckboxRow,
  SettingsFieldRow,
  SETTINGS_SELECT_ROW_TRIGGER_CLASS,
} from '@/components/sections/shared/SettingsSection';
import { agentsMdResponseSchema, normalizeAgentsMdContent, readBehavior, writeBehaviorSettings,
  type BehaviorSettingsState, type ResponseStyleValue } from './behaviorSettings';

const readApiError = async (response: Response, fallback: string) => {
  const data = await response.json().catch(() => null) as { error?: unknown } | null;
  return typeof data?.error === 'string' && data.error.trim() ? data.error : fallback;
};

const DEFAULT_BEHAVIOR_SETTINGS: BehaviorSettingsState = {
  prompt: '',
  responseStyleEnabled: false,
  responseStylePreset: 'concise',
  responseStyleCustomInstructions: '',
};

const getResponseStylePreview = (preset: ResponseStyleValue, customInstructions: string) => {
  return preset === 'custom' ? customInstructions : getResponseStylePresetInstructions(preset);
};

const RESPONSE_STYLE_OPTION_LABEL_KEYS: Record<ResponseStylePreset, I18nKey> = {
  concise: 'settings.behavior.page.responseStyle.option.concise',
  detailed: 'settings.behavior.page.responseStyle.option.detailed',
  mentor: 'settings.behavior.page.responseStyle.option.mentor',
  pushback: 'settings.behavior.page.responseStyle.option.pushback',
  noFiller: 'settings.behavior.page.responseStyle.option.noFiller',
  matchEnergy: 'settings.behavior.page.responseStyle.option.matchEnergy',
  warmPeer: 'settings.behavior.page.responseStyle.option.warmPeer',
};

export const BehaviorPage: React.FC = () => {
  const { t } = useI18n();
  const target = useSettingsTarget('opencode', 'machine');
  const directory = isVSCodeRuntime() ? null : target.routeDirectory;
  const remoteHeaders = React.useMemo(() => remoteDirectoryHeaders(directory), [directory]);
  const currentRuntime = React.useMemo(captureRuntimeInstance, [remoteHeaders]);
  const [prompt, setPrompt] = React.useState('');
  const [agentsMdPath, setAgentsMdPath] = React.useState('AGENTS.md');
  const [responseStyleEnabled, setResponseStyleEnabled] = React.useState(DEFAULT_BEHAVIOR_SETTINGS.responseStyleEnabled);
  const [responseStylePreset, setResponseStylePreset] = React.useState<ResponseStyleValue>(DEFAULT_BEHAVIOR_SETTINGS.responseStylePreset);
  const [responseStyleCustomInstructions, setResponseStyleCustomInstructions] = React.useState(DEFAULT_BEHAVIOR_SETTINGS.responseStyleCustomInstructions);
  const [isLoading, setIsLoading] = React.useState(true);
  const [failed, setFailed] = React.useState(false);
  const [revision, retry] = React.useReducer((value: number) => value + 1, 0);
  const savedRef = React.useRef<BehaviorSettingsState | null>(null);
  const agentsMdOnDiskRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    setIsLoading(true);

    const load = async () => {
      try {
        const { path, disk, values: nextSettings } = await readBehavior(directory, abort.signal);
        if (abort.signal.aborted || !currentRuntime()) return;
        setAgentsMdPath(path);
        agentsMdOnDiskRef.current = disk;

        setPrompt(nextSettings.prompt);
        setResponseStyleEnabled(nextSettings.responseStyleEnabled);
        setResponseStylePreset(nextSettings.responseStylePreset);
        setResponseStyleCustomInstructions(nextSettings.responseStyleCustomInstructions);
        savedRef.current = nextSettings;
      } catch (error) {
        if (!abort.signal.aborted) {
          setFailed(true);
          console.warn('Failed to load behavior settings:', error);
        }
      } finally {
        if (!abort.signal.aborted) setIsLoading(false);
      }
    };

    void load();
    return () => abort.abort();
  }, [directory, remoteHeaders, currentRuntime, revision]);

  const promptRef = React.useRef(prompt);
  promptRef.current = prompt;
  React.useEffect(() => {
    let abort: AbortController | null = null;
    const refresh = async () => {
      if (document.visibilityState !== 'visible' || !savedRef.current) return;
      abort?.abort();
      const controller = new AbortController();
      abort = controller;
      try {
        const response = await runtimeFetch('/api/behavior/agents-md', {
          method: 'GET',
          headers: { ...remoteHeaders, Accept: 'application/json' },
          signal: controller.signal,
        });
        if (!response.ok) return;
        const data = agentsMdResponseSchema.parse(await response.json());
        const saved = savedRef.current;
        if (controller.signal.aborted || !saved || !data.exists) return;
        if (data.content === agentsMdOnDiskRef.current || promptRef.current !== saved.prompt) return;
        agentsMdOnDiskRef.current = data.content;
        savedRef.current = { ...saved, prompt: data.content };
        setPrompt(data.content);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) console.warn('Failed to refresh AGENTS.md:', error);
      }
    };
    const onRefresh = () => { void refresh(); };
    window.addEventListener('focus', onRefresh);
    document.addEventListener('visibilitychange', onRefresh);
    return () => {
      abort?.abort();
      window.removeEventListener('focus', onRefresh);
      document.removeEventListener('visibilitychange', onRefresh);
    };
  }, [remoteHeaders]);

  const save = React.useCallback(async (): Promise<AutosaveResult> => {
    const saved = savedRef.current;
    if (!saved || isLoading || !currentRuntime()) return AUTOSAVE_UNCHANGED;

    const promptChanged = prompt !== saved.prompt;
    const settingsChanged =
      responseStyleEnabled !== saved.responseStyleEnabled ||
      responseStylePreset !== saved.responseStylePreset ||
      responseStyleCustomInstructions !== saved.responseStyleCustomInstructions;

    if (!promptChanged && !settingsChanged) return AUTOSAVE_UNCHANGED;

    const content = promptChanged ? normalizeAgentsMdContent(prompt) : saved.prompt;
    if (promptChanged) {
      const response = await runtimeFetch('/api/behavior/agents-md', {
        method: 'PUT',
        headers: { ...remoteHeaders, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ content, expectedContent: agentsMdOnDiskRef.current }),
      });
      if (response.status === 409) {
        return autosaveFailed(t('settings.behavior.page.toast.agentsMdChangedOnDisk'));
      }
      if (!response.ok) {
        return autosaveFailed(await readApiError(response, t('settings.behavior.page.toast.saveFailed')));
      }
      agentsMdOnDiskRef.current = content;
      setPrompt((current) => current === prompt ? content : current);
    }

    const changes = {
      ...(promptChanged ? { globalBehaviorPrompt: content } : {}),
      responseStyleEnabled,
      responseStylePreset,
      responseStyleCustomInstructions,
    };
    if (!currentRuntime()) return autosaveFailed(t('settings.behavior.page.toast.saveFailed'));
    const result = await writeBehaviorSettings(directory, changes);
    if (!result.ok) {
      return autosaveFailed(t('settings.behavior.page.toast.saveFailed'));
    }

    savedRef.current = {
      prompt: content,
      responseStyleEnabled,
      responseStylePreset,
      responseStyleCustomInstructions,
    };
    return AUTOSAVE_SAVED;
  }, [
    currentRuntime, remoteHeaders, directory,
    isLoading,
    prompt,
    responseStyleCustomInstructions,
    responseStyleEnabled,
    responseStylePreset,
    t,
  ]);

  const autosave = useAutosave(save);
  const { requestSave } = autosave;

  if (failed) return <SettingsPageLayout title={t('settings.behavior.page.title')} namedBySidebar>
    <p role="status">{t('common.unavailable')}</p><Button onClick={retry}>{t('settings.webSearch.actions.retry')}</Button>
  </SettingsPageLayout>;

  return (
    <SettingsPageLayout
      title={t('settings.behavior.page.title')}
      namedBySidebar
      onBlurCapture={autosave.onBlurCapture}
    >
      <BehaviorFields values={{ prompt, responseStyleEnabled, responseStylePreset, responseStyleCustomInstructions }}
        agentsMdPath={agentsMdPath} disabled={isLoading} setPrompt={setPrompt} setCustom={setResponseStyleCustomInstructions}
        setEnabled={value => { setResponseStyleEnabled(value); requestSave(); }}
        setPreset={value => { setResponseStylePreset(value); requestSave(); }} />
    </SettingsPageLayout>
  );
};

type Field = keyof BehaviorSettingsState;

function BehaviorFields({ values, agentsMdPath, disabled, setPrompt, setCustom, setEnabled, setPreset, mixed = () => false, layers }: {
  values: BehaviorSettingsState; agentsMdPath: string; disabled: boolean;
  setPrompt: (value: string) => void; setCustom: (value: string) => void;
  setEnabled: (value: boolean) => void; setPreset: (value: ResponseStyleValue) => void;
  mixed?: (field: Field) => boolean; layers?: (field: Field, label: string) => React.ReactNode;
}) {
  const { t } = useI18n();
  const { prompt, responseStyleEnabled, responseStylePreset, responseStyleCustomInstructions } = values;
  const presetMixed = mixed('responseStylePreset');
  const custom = !presetMixed && responseStylePreset === 'custom';
  const previewMixed = presetMixed || (custom && mixed('responseStyleCustomInstructions'));
  const styleDisabled = disabled || (!responseStyleEnabled && !mixed('responseStyleEnabled'));
  return <>
      <SettingsSection
        title={t('settings.behavior.page.section.systemPrompt')}
        titleAccessory={layers?.('prompt', t('settings.behavior.page.section.systemPrompt'))}
        info={(
          <div className="space-y-1">
            <p className="font-medium text-foreground">
              {t('settings.behavior.page.warning.title')}
            </p>
            <p>
              {t('settings.behavior.page.warning.description', { path: agentsMdPath })}
            </p>
          </div>
        )}
        settingsItem="behavior.system-prompt"
        contentClassName="space-y-3"
      >
        <Textarea
          value={mixed('prompt') ? '' : prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={t(mixed('prompt') ? 'settings.scope.mixed' : 'settings.behavior.page.field.systemPromptPlaceholder')}
          rows={12}
          disabled={disabled}
          outerClassName="min-h-[160px] max-h-[70vh]"
          className="w-full font-mono typography-meta bg-transparent"
        />
      </SettingsSection>

      <SettingsSection
        title={t('settings.behavior.page.section.responseStyle')}
        info={t('settings.behavior.page.responseStyle.tooltip')}
        settingsItem="behavior.response-style"
        contentClassName="space-y-3"
      >
        <div className="flex items-center gap-1.5">
        <SettingsCheckboxRow
          checked={!mixed('responseStyleEnabled') && responseStyleEnabled}
          indeterminate={mixed('responseStyleEnabled')}
          onChange={setEnabled}
          disabled={disabled}
          label={t('settings.behavior.page.responseStyle.enable')}
          ariaLabel={t('settings.behavior.page.responseStyle.enableAria')}
        />
        {layers?.('responseStyleEnabled', t('settings.behavior.page.responseStyle.enableAria'))}
        </div>

        <SettingsFieldRow
          label={t('settings.behavior.page.responseStyle.preset')}
          labelAccessory={layers?.('responseStylePreset', t('settings.behavior.page.responseStyle.preset'))}
          alignEnd={false}
        >
          <Select<ResponseStyleValue | 'mixed'>
            value={presetMixed ? 'mixed' : responseStylePreset}
            onValueChange={value => { if (value !== 'mixed') setPreset(value); }}
            disabled={styleDisabled}
          >
            <SelectTrigger className={SETTINGS_SELECT_ROW_TRIGGER_CLASS}>
              <SelectValue>
                {(value) => {
                  if (value === 'mixed') return t('settings.scope.mixed');
                  if (value === 'custom') return t('settings.behavior.page.responseStyle.option.custom');
                  if (isResponseStylePreset(value)) return t(RESPONSE_STYLE_OPTION_LABEL_KEYS[value]);
                  return null;
                }}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {RESPONSE_STYLE_PRESETS.map((preset) => (
                <SelectItem key={preset} value={preset}>
                  {t(RESPONSE_STYLE_OPTION_LABEL_KEYS[preset])}
                </SelectItem>
              ))}
              <SelectItem value="custom">
                {t('settings.behavior.page.responseStyle.option.custom')}
              </SelectItem>
            </SelectContent>
          </Select>
        </SettingsFieldRow>

        {custom && mixed('responseStyleCustomInstructions') && <div className="flex items-center gap-1.5 typography-ui-label">
          {t('settings.behavior.page.responseStyle.option.custom')}
          {layers?.('responseStyleCustomInstructions', t('settings.behavior.page.responseStyle.option.custom'))}
        </div>}
        <Textarea
          value={previewMixed ? '' : getResponseStylePreview(responseStylePreset, responseStyleCustomInstructions)}
          onChange={(event) => setCustom(event.target.value)}
          placeholder={t(previewMixed ? 'settings.scope.mixed' : 'settings.behavior.page.responseStyle.customPlaceholder')}
          rows={5}
          disabled={styleDisabled || !custom}
          outerClassName="min-h-[120px]"
          className="w-full font-mono typography-meta bg-transparent"
        />
      </SettingsSection>
  </>;
}

export function BulkBehaviorPage({ setBusy }: { setBusy: (busy: boolean) => void }) {
  const { t } = useI18n();
  const { rows, edit, setEdit, dirty, blocked, ready, saving, errors, save, reset } = useBulkBehavior(setBusy);
  const conflict = errors.some(error => error.conflict);
  const baseline = rows[0]?.values ?? DEFAULT_BEHAVIOR_SETTINGS;
  const mixed = (field: Field) => edit[field] === undefined && rows.some(row => row.values[field] !== baseline[field]);
  const layers = (field: Field, label: string) => mixed(field) && <FieldLayers label={label} disabled={dirty || saving || !!blocked.length}
    entries={rows.map(({ id, name, values }) => {
      const raw = values[field];
      const value = field === 'responseStyleEnabled' ? t(raw ? 'settings.scope.on' : 'settings.webSearch.option.off')
        : field === 'responseStylePreset' ? t(isResponseStylePreset(raw) ? RESPONSE_STYLE_OPTION_LABEL_KEYS[raw] : 'settings.behavior.page.responseStyle.option.custom')
          : values[field] || t('settings.scope.empty');
      return { id, name, raw, value };
    })}
    apply={() => void save({ [field]: baseline[field] })} />;
  const changeStyle = (change: Partial<BehaviorSettingsState>) => {
    if (dirty) setEdit({ ...edit, ...change });
    else void save(change);
  };
  const submit = () => void save(edit.prompt === undefined || errors.length ? edit : { ...edit, prompt: normalizeAgentsMdContent(edit.prompt) });
  return <SettingsPageLayout title={t('settings.behavior.page.title')} namedBySidebar showSaveStatus>
    {blocked.length > 0 && <p role="status">{blocked.join(', ')}: {t('common.unavailable')} {!dirty && <Button size="sm" variant="outline" onClick={reset}>{t('settings.machines.retry')}</Button>}</p>}
    {!rows.length && !blocked.length && <SettingsLoading />}
    {ready && <>
        <BehaviorFields values={{ ...baseline, ...edit }} agentsMdPath="AGENTS.md" disabled={saving || errors.length > 0 || !!blocked.length}
          mixed={mixed} layers={layers} setPrompt={prompt => setEdit({ ...edit, prompt })}
          setEnabled={responseStyleEnabled => changeStyle({ responseStyleEnabled })}
          setPreset={responseStylePreset => changeStyle({ responseStylePreset })}
          setCustom={responseStyleCustomInstructions => setEdit({ ...edit, responseStyleCustomInstructions })} />
        {dirty && !saving && <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 bg-background py-3">
          {errors.map(error => <p key={error.id} role="alert" className="typography-meta text-destructive">
            <bdi>{error.name}</bdi>: {t(error.conflict ? 'settings.behavior.page.toast.agentsMdChangedOnDisk' : 'settings.common.status.saveFailed')}
          </p>)}
          <Button variant="outline" onClick={reset}>{t('settings.common.actions.cancel')}</Button>
          {!conflict && <Button disabled={!!blocked.length} onClick={submit}>{t(errors.length ? 'settings.machines.retry' : 'settings.common.actions.saveChanges')}</Button>}
        </div>}
      </>}
  </SettingsPageLayout>;
}

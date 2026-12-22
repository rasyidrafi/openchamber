import React from 'react';
import { useI18n } from '@/lib/i18n';
import { updateVoiceApiKeys, type VoiceApiKeyKind } from '@/lib/voiceKeysApi';
import { useMachineVoiceKeys } from '@/hooks/useMachineVoiceKeys';
import { useLocalSttModels } from '@/hooks/useLocalSttModels';
import { useConfigStore } from '@/stores/useConfigStore';
import { Button } from '@/components/ui/button';
import { SettingsLoading, SettingsSection, SettingsFieldRow } from '../shared/SettingsSection';
import { MachineEditor, MachineScope, ScopeTabs, type Editor } from './MachineScope';
import { MachineField } from './MachineFormFields';
import { VoiceApiKeyField } from './VoiceApiKeyField';
import { VoiceModelList } from './VoiceModelList';
import { VoiceCallSettings } from './VoiceCallSettings';
import { VoiceSettings } from './VoiceSettings';

export function ScopedVoice() {
  const { t } = useI18n();
  return <ScopeTabs page="voice" tabs={[
    { label: t('settings.scope.preferences'), content: <VoiceSettings scope="preferences" /> },
    { label: t('settings.library.scope.machine'), content: <MachineScope bulk>{target => target.machine === 'local' ? <VoiceSettings scope="machine" /> : <MachineEditor area="voice" target={target}>{editor => <Providers editor={editor} />}</MachineEditor>}</MachineScope> },
    { label: t('settings.scope.connections'), content: <MachineScope>{target => <>
      <MachineEditor area="connections" target={target}>{editor => <Connections editor={editor} />}</MachineEditor>
      {target.machine === 'local' && <VoiceCallSettings detail embedded />}
      <InstalledModels directory={target.targets[0].directory} />
    </>}</MachineScope> },
  ]} />;
}

function Providers({ editor }: { editor: Editor }) {
  const { t } = useI18n();
  const shared = [['local', t('settings.voice.page.provider.local')], ['opencode', t('settings.voice.page.provider.opencode')], ['openai-compatible', t('settings.voice.page.provider.custom')]] as const;
  const stt = editor.rows[0].fields.sttProvider;
  const tts = editor.rows[0].fields.voiceProvider;
  const sameInput = editor.rows.every(row => row.fields.sttProvider === stt);
  const sameOutput = editor.rows.every(row => row.fields.voiceProvider === tts);
  return <>
    <SettingsSection title={t('settings.voice.page.section.speechRecognition')}>
      <MachineField editor={editor} field="sttProvider" label="settings.voice.page.field.provider" options={shared} />
      {sameInput && <MachineField editor={editor} field={stt === 'local' ? 'sttLocalModel' : stt === 'opencode' ? 'sttOpencodeModel' : 'sttModel'} label="settings.voice.page.field.model" />}
      <MachineField editor={editor} field="sttLanguage" label="settings.voice.page.field.language" />
    </SettingsSection>
    <SettingsSection title={t('settings.voice.page.assistant')}>
      <MachineField editor={editor} field="voiceProvider" label="settings.voice.page.field.provider" options={[
        ['browser', t('settings.voice.page.provider.browser')], ...shared, ['openai', t('settings.voice.page.provider.openai')], ['say', t('settings.voice.page.provider.say')],
      ]} />
      {sameOutput && (tts === 'local' || tts === 'opencode' || tts === 'openai-compatible') && <>
        <MachineField editor={editor} field={tts === 'local' ? 'localTtsModelId' : tts === 'opencode' ? 'opencodeTtsModel' : 'openaiCompatibleTtsModel'} label="settings.voice.page.field.model" />
        <MachineField editor={editor} field={tts === 'local' ? 'localTtsVoiceId' : tts === 'opencode' ? 'opencodeTtsVoice' : 'openaiCompatibleVoice'} label="settings.voice.page.field.voice" />
      </>}
      {sameOutput && tts === 'openai' && <MachineField editor={editor} field="openaiVoice" label="settings.voice.page.field.voice" />}
    </SettingsSection>
  </>;
}

function Connections({ editor }: { editor: Editor }) {
  const { t } = useI18n();
  const { directory, fields } = editor.rows[0];
  const { keys, setKeys, retry } = useMachineVoiceKeys(directory);
  const keyField = (kind: VoiceApiKeyKind) => keys && <SettingsFieldRow label={t('settings.voice.page.field.apiKey')}>
    <VoiceApiKeyField kind={kind} target={{ saved: keys[kind], save: async value => {
      try {
        const speech = kind === 'openaiCompatible' ? String(fields.openaiCompatibleUrl) : undefined;
        const next = await updateVoiceApiKeys({ [kind]: value }, speech, directory);
        setKeys(next);
        if (!directory) useConfigStore.setState({ voiceApiKeys: next });
        return true;
      } catch { return false; }
    } }} />
  </SettingsFieldRow>;
  return <>
    {keys === undefined && <SettingsLoading />}
    {keys === null && <p role="alert">{t('common.unavailable')} <Button size="sm" onClick={retry}>{t('settings.machines.retry')}</Button></p>}
    <SettingsSection title={t('settings.voice.page.provider.openai')}>{keyField('openai')}</SettingsSection>
    <SettingsSection title={t('settings.voice.page.section.speechRecognition')}>
      <MachineField editor={editor} field="sttServerUrl" label="settings.voice.page.field.serverUrl" />{keyField('stt')}
    </SettingsSection>
    <SettingsSection title={t('settings.voice.page.assistant')}>
      <MachineField editor={editor} field="openaiCompatibleUrl" label="settings.voice.page.field.serverUrl" />{keyField('openaiCompatible')}
    </SettingsSection>
  </>;
}

function InstalledModels({ directory }: { directory?: string }) {
  const { t } = useI18n();
  const catalog = useLocalSttModels('', directory);
  if (catalog.status === 'loading') return <SettingsLoading />;
  if (catalog.status === 'failed') return <p role="alert">{t('common.unavailable')} <Button size="sm" onClick={() => void catalog.refresh()}>{t('settings.machines.retry')}</Button></p>;
  return <SettingsSection title={t('settings.voice.page.provider.local')}>
    <VoiceModelList models={[...catalog.recognition, ...catalog.models]} request={catalog.request} requestingId={catalog.requestingId} />
  </SettingsSection>;
}

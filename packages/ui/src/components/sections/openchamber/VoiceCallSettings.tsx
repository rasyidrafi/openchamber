import React from 'react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
    SettingsCheckboxRow, SettingsLoading, SettingsStackedField, SettingsTwoColumn,
    SETTINGS_FIELDS_STACK_CLASS, SETTINGS_SELECT_TRIGGER_CLASS,
} from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { useVoiceCallSettings } from '@/hooks/useVoiceCallSettings';
import { VOICE_TEXT_INPUT_CLASS } from './CompatibleVoiceField';
import { VoiceCard } from './VoiceControls';
import { useVoiceTab } from './voiceSettingsTabs';

const models = ['codex/gpt-live-1.1-codex', 'codex/gpt-realtime-2.1'];

export function VoiceCallSettings({ detail = false, embedded = false }: { detail?: boolean; embedded?: boolean }) {
    const { t } = useI18n();
    const { config, setConfig, key, setKey, failed, saving, save } = useVoiceCallSettings();
    const setTab = useVoiceTab(state => state.setTab);
    const title = t('settings.voice.call.title');
    const accountVoice = config?.model.includes('gpt-live');
    const error = failed && <p role="alert" className="typography-meta text-[var(--status-error)]">{t('settings.voice.call.failed')}</p>;

    if (!detail || !config?.canConfigure) {
        return (
            <VoiceCard icon="phone" settingsItem="voice.call" title={title} provider={t('settings.voice.page.provider.server')}
                open={config?.canConfigure ? () => setTab('call') : undefined}
                action={config && <span className="typography-meta text-muted-foreground">
                    {config.enabled ? t('settings.providers.page.models.filter.enabled') : t('settings.providers.page.models.filter.disabled')}
                </span>}>
                {config?.model && <div className="typography-meta flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                    <bdi className="truncate" title={config.model}>{config.model}</bdi>
                    <span className="truncate text-muted-foreground">{accountVoice ? t('settings.voice.call.accountVoice') : config.voice}</span>
                </div>}
                {config && !config.canConfigure && <p className="typography-meta text-muted-foreground">{t('settings.voice.call.readOnly')}</p>}
                {!config && !failed && <SettingsLoading />}
                {error}
            </VoiceCard>
        );
    }

    const placeholder = t('settings.agents.modelSelector.selectPlaceholder');
    return (
        <div className="space-y-5" data-settings-item="voice.call">
            {embedded && <h2 className="typography-settings-section-title">{title}</h2>}
            <SettingsCheckboxRow label={t('settings.providers.page.models.filter.enabled')} ariaLabel={title} checked={config.enabled} disabled={saving}
                onChange={enabled => setConfig({ ...config, enabled })} />
            <SettingsTwoColumn>
                <div className={SETTINGS_FIELDS_STACK_CLASS}>
                    <SettingsStackedField label={t('settings.voice.page.field.serverUrl')}>
                        <input aria-label={t('settings.voice.page.field.serverUrl')} className={VOICE_TEXT_INPUT_CLASS} dir="ltr" value={config.baseUrl} disabled={saving}
                            onChange={event => setConfig({ ...config, baseUrl: event.target.value })} />
                    </SettingsStackedField>
                    <SettingsStackedField label={t('settings.voice.page.field.apiKey')}>
                        <input aria-label={t('settings.voice.page.field.apiKey')} type="password" autoComplete="new-password" className={VOICE_TEXT_INPUT_CLASS} value={key} disabled={saving}
                            placeholder={config.hasApiKey ? t('settings.voice.page.field.apiKeySavedPlaceholder') : ''} onChange={event => setKey(event.target.value)} />
                    </SettingsStackedField>
                </div>
                <div className={SETTINGS_FIELDS_STACK_CLASS}>
                    <SettingsStackedField label={t('settings.voice.page.field.model')}>
                        <Select value={config.model || '$auto'} disabled={saving}
                            onValueChange={model => setConfig({ ...config, model: model === '$auto' ? '' : model })}>
                            <SelectTrigger className={SETTINGS_SELECT_TRIGGER_CLASS} aria-label={t('settings.voice.page.field.model')}>
                                <SelectValue>{value => value === '$auto' ? placeholder : value}</SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                                {!models.includes(config.model) && <SelectItem value={config.model || '$auto'}>{config.model || placeholder}</SelectItem>}
                                {models.map(model => <SelectItem key={model} value={model}>{model}</SelectItem>)}
                            </SelectContent>
                        </Select>
                    </SettingsStackedField>
                    <SettingsStackedField label={t('settings.voice.page.field.voice')}>
                        {accountVoice ? <p className="typography-meta flex min-h-8 items-center text-muted-foreground">{t('settings.voice.call.accountVoice')}</p> : (
                            <input aria-label={t('settings.voice.page.field.voice')} placeholder={t('settings.voice.page.field.voiceIdentifierHint')} className={VOICE_TEXT_INPUT_CLASS} value={config.voice} disabled={saving}
                                onChange={event => setConfig({ ...config, voice: event.target.value })} />
                        )}
                    </SettingsStackedField>
                </div>
            </SettingsTwoColumn>
            <Button onClick={() => void save()} disabled={saving}>{t('settings.environment.editor.save')}</Button>
            {error}
        </div>
    );
}

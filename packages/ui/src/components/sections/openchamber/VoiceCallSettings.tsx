import React from 'react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SettingsStackedField } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { useVoiceCallSettings } from '@/hooks/useVoiceCallSettings';
import { VOICE_TEXT_INPUT_CLASS } from './CompatibleVoiceField';

export function VoiceCallSettings() {
    const { t } = useI18n();
    const { config, setConfig, key, setKey, failed, saving, save } = useVoiceCallSettings();

    return (
        <section className="oc-tile min-w-0 space-y-3 rounded-xl p-4" data-settings-item="voice.call">
            <div className="flex items-center gap-2">
                <h2 className="typography-settings-group-title flex-1">{t('settings.voice.call.title')}</h2>
                <Switch size="sm" checked={config?.enabled ?? false} disabled={!config?.canConfigure || saving}
                    aria-label={t('settings.voice.call.title')} onCheckedChange={enabled => setConfig(current => current && { ...current, enabled })} />
            </div>
            {config && <>
                <SettingsStackedField label={t('settings.voice.page.field.serverUrl')}>
                    <input aria-label={t('settings.voice.page.field.serverUrl')} className={VOICE_TEXT_INPUT_CLASS} dir="ltr" value={config.baseUrl} disabled={!config.canConfigure || saving}
                        onChange={event => setConfig({ ...config, baseUrl: event.target.value })} />
                </SettingsStackedField>
                <SettingsStackedField label={t('settings.voice.page.field.model')}>
                    <Select value={config.model || '$auto'} disabled={!config.canConfigure || saving}
                        onValueChange={model => setConfig({ ...config, model: model === '$auto' ? '' : model })}>
                        <SelectTrigger aria-label={t('settings.voice.page.field.model')}><SelectValue>{value => value === '$auto' ? t('settings.agents.modelSelector.selectPlaceholder') : value}</SelectValue></SelectTrigger>
                        <SelectContent>
                            {!['codex/gpt-live-1.1-codex', 'codex/gpt-realtime-2.1'].includes(config.model) && <SelectItem value={config.model || '$auto'}>{config.model || t('settings.agents.modelSelector.selectPlaceholder')}</SelectItem>}
                            <SelectItem value="codex/gpt-live-1.1-codex">codex/gpt-live-1.1-codex</SelectItem>
                            <SelectItem value="codex/gpt-realtime-2.1">codex/gpt-realtime-2.1</SelectItem>
                        </SelectContent>
                    </Select>
                </SettingsStackedField>
                <SettingsStackedField label={t('settings.voice.page.field.apiKey')}>
                    <input aria-label={t('settings.voice.page.field.apiKey')} type="password" autoComplete="new-password" className={VOICE_TEXT_INPUT_CLASS} value={key} disabled={!config.canConfigure || saving}
                        placeholder={config.hasApiKey ? t('settings.voice.page.field.apiKeySavedPlaceholder') : ''} onChange={event => setKey(event.target.value)} />
                </SettingsStackedField>
                <SettingsStackedField label={t('settings.voice.page.field.voice')}>
                    <input aria-label={t('settings.voice.page.field.voice')} className={VOICE_TEXT_INPUT_CLASS} value={config.voice} disabled={!config.canConfigure || saving || config.model.includes('gpt-live')}
                        onChange={event => setConfig({ ...config, voice: event.target.value })} />
                </SettingsStackedField>
                {config.model.includes('gpt-live') && <p className="typography-meta text-muted-foreground">{t('settings.voice.call.accountVoice')}</p>}
                {!config.canConfigure && <p className="typography-meta text-muted-foreground">{t('settings.voice.call.readOnly')}</p>}
                {config.canConfigure && <Button size="sm" onClick={() => void save()} disabled={saving}>{t('settings.environment.editor.save')}</Button>}
            </>}
            {failed && <p role="alert" className="typography-meta text-[var(--status-error)]">{t('settings.voice.call.failed')}</p>}
        </section>
    );
}

import React from 'react';
import { useI18n } from '@/lib/i18n';
import { useConfigStore } from '@/stores/useConfigStore';
import { VoiceToggle } from './VoiceControls';

export function VoicePlaybackSettings() {
    const { t } = useI18n();
    const showMessageTTSButtons = useConfigStore((state) => state.showMessageTTSButtons);
    const setShowMessageTTSButtons = useConfigStore((state) => state.setShowMessageTTSButtons);
    const autoReadAloudEnabled = useConfigStore((state) => state.autoReadAloudEnabled);
    const setAutoReadAloudEnabled = useConfigStore((state) => state.setAutoReadAloudEnabled);

    return (
        <section data-settings-item="voice.playback">
            <h2 className="typography-settings-group-title mb-2">{t('settings.voice.page.messages')}</h2>
            <VoiceToggle checked={showMessageTTSButtons} onChange={setShowMessageTTSButtons} label={t('settings.voice.page.showButton')} />
            <VoiceToggle checked={autoReadAloudEnabled} onChange={setAutoReadAloudEnabled}
                label={t('settings.voice.page.field.autoReadAloud')} info={t('settings.voice.page.tooltip.autoReadAloud')}
                settingsItem="voice.auto-read-aloud" />
        </section>
    );
}

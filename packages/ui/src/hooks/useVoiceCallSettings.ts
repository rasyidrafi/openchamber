import { useEffect, useState } from 'react';
import { reportSettingsSaveState } from '@/lib/persistence';
import { getVoiceCallConfig, saveVoiceCallConfig, type VoiceCallConfig } from '@/lib/voice/callGateway';

export function useVoiceCallSettings() {
    const [config, setConfig] = useState<VoiceCallConfig | null>(null);
    const [key, setKey] = useState('');
    const [failed, setFailed] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        let active = true;
        void getVoiceCallConfig().then(value => { if (active) setConfig(value); }).catch(() => { if (active) setFailed(true); });
        return () => { active = false; };
    }, []);

    const save = async () => {
        if (!config?.canConfigure || saving) return;
        setSaving(true);
        setFailed(false);
        reportSettingsSaveState('saving');
        const { enabled, baseUrl, model, voice } = config;
        const request: Parameters<typeof saveVoiceCallConfig>[0] = { enabled, baseUrl, model, voice };
        if (key) request.apiKey = key;
        try {
            const result = await saveVoiceCallConfig(request);
            setConfig(result);
            setKey('');
            reportSettingsSaveState('saved');
            window.dispatchEvent(new window.Event('openchamber:voice-call-config-changed'));
        } catch {
            setFailed(true);
            reportSettingsSaveState('error');
        } finally {
            setSaving(false);
        }
    };

    return { config, setConfig, key, setKey, failed, saving, save };
}

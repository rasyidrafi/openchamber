import { useEffect, useState } from 'react';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { getVoiceCallConfig, type VoiceCallConfig } from '@/lib/voice/callGateway';

export function useVoiceCallConfig(eligible: boolean, runtimeKey: string): VoiceCallConfig | null {
  const [config, setConfig] = useState<VoiceCallConfig | null>(null);
  useEffect(() => {
    let current = true;
    let revision = 0;
    const refresh = () => {
      const requestRevision = ++revision;
      if (!eligible) { setConfig(null); return; }
      void getVoiceCallConfig().then((value) => { if (current && revision === requestRevision && getRuntimeKey() === runtimeKey) setConfig(value); }).catch(() => { if (current && revision === requestRevision) setConfig(null); });
    };
    refresh();
    window.addEventListener('openchamber:voice-call-config-changed', refresh);
    return () => { current = false; window.removeEventListener('openchamber:voice-call-config-changed', refresh); };
  }, [eligible, runtimeKey]);
  return config;
}

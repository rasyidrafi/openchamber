import React from 'react';
import { fetchVoiceApiKeys, type VoiceApiKeyState } from '@/lib/voiceKeysApi';

export function useMachineVoiceKeys(directory?: string) {
  const [keys, setKeys] = React.useState<VoiceApiKeyState | null>();
  const [revision, retry] = React.useReducer((v: number) => v + 1, 0);
  React.useEffect(() => {
    let live = true;
    void fetchVoiceApiKeys(directory).then(value => { if (live) setKeys(value); }, () => { if (live) setKeys(null); });
    return () => { live = false; };
  }, [directory, revision]);
  return { keys, setKeys, retry };
}

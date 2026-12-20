import { useEffect, useState } from 'react';
import { captureRuntimeInstance, getRuntimeKey } from '@/lib/runtime-switch';
import { isVSCodeRuntime } from '@/lib/desktop';
import { getVoiceCallHistory } from '@/lib/voice/callGateway';
import { mergeVoiceHistory, subscribeVoiceHistory } from '@/lib/voice/callHistory';
import type { VoiceTranscriptItem } from '@/lib/voice/callTranscript';
import { markVoiceHistoryAvailable } from '@/sync/voice-context';
import { routesToUpstream } from '@/lib/locations/location';
import { useSyncRuntime } from '@/sync/sync-runtime-context';

export function useVoiceHistory(sessionId: string, directory?: string): VoiceTranscriptItem[] {
  const { runtimeKey } = useSyncRuntime();
  const key = JSON.stringify([runtimeKey, directory, sessionId]);
  const [snapshot, setSnapshot] = useState<{ key: string; items: VoiceTranscriptItem[] }>({ key, items: [] });
  useEffect(() => {
    setSnapshot({ key, items: [] });
    if (!sessionId || !directory || isVSCodeRuntime() || !routesToUpstream(directory, 'host') || getRuntimeKey() !== runtimeKey) return;
    const isCurrentRuntime = captureRuntimeInstance();
    let active = true;
    const live = new Map<string, VoiceTranscriptItem>();
    const unsubscribe = subscribeVoiceHistory(detail => {
      if (!active || !isCurrentRuntime() || detail.runtimeKey !== runtimeKey || detail.sessionId !== sessionId || detail.directory !== directory) return;
      live.set(detail.item.id, detail.item);
      setSnapshot((old) => ({ key, items: mergeVoiceHistory(old.key === key ? old.items : [], [detail.item]) }));
    });
    void getVoiceCallHistory(sessionId, directory).then((items) => {
      if (active && isCurrentRuntime()) {
        if (items.length) markVoiceHistoryAvailable(runtimeKey, directory, sessionId);
        setSnapshot({ key, items: mergeVoiceHistory(items, [...live.values()]) });
      }
    }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, [sessionId, directory, runtimeKey, key]);
  return snapshot.key === key ? snapshot.items : [];
}

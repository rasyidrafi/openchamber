import { useEffect, useRef, useState } from 'react';
import type { VoiceCall } from '@/lib/voice/call';

export function useVoiceCallLifecycle(sessionId: string | null, directory: string | undefined, runtimeKey: string) {
  const [status, setStatus] = useState<'idle' | 'starting' | 'connected' | 'failed'>('idle');
  const [muted, setMuted] = useState(false);
  const active = useRef<VoiceCall | null>(null);
  const abort = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const releaseActivity = useRef<(() => void) | null>(null);
  useEffect(() => {
    setStatus('idle');
    setMuted(false);
    const generationRef = generation;
    const abortRef = abort;
    const activeRef = active;
    const releaseRef = releaseActivity;
    return () => {
      generationRef.current++;
      abortRef.current?.abort();
      abortRef.current = null;
      const call = activeRef.current;
      activeRef.current = null;
      releaseRef.current?.();
      releaseRef.current = null;
      if (call) void call.close().catch(() => {});
    };
  }, [sessionId, directory, runtimeKey]);
  return { status, setStatus, muted, setMuted, active, abort, generation, releaseActivity };
}

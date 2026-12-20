import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { isVSCodeRuntime } from '@/lib/desktop';
import { routesToUpstream } from '@/lib/locations/location';
import { getRuntimeKey, captureRuntimeInstance } from '@/lib/runtime-switch';
import { useConfigStore } from '@/stores/useConfigStore';
import { useDirectoryStore } from '@/sync/sync-context';
import { useSyncRuntime } from '@/sync/sync-runtime-context';
import { startVoiceCall, type VoiceCallEvent } from '@/lib/voice/call';
import { createVoiceCallGateway } from '@/lib/voice/callGateway';
import { useVoiceCallConfig } from '@/hooks/useVoiceCallConfig';
import { useVoiceCallLifecycle } from '@/hooks/useVoiceCallLifecycle';
import { createVoiceCallDelegation } from '@/lib/voice/callDelegation';
import { createVoiceTranscriptWriter, executeAfterTranscript } from '@/lib/voice/callTranscriptWriter';
import { executeVoiceTask } from '@/lib/voice/callExecute';
import { voiceCallInstructions } from '@/lib/voice/callContext';
import type { BtwSelection } from '@/stores/useBtwStore';
import { beginVoiceCallActivity } from '@/lib/voice/callActivity';

export function VoiceCallButton({ sessionId, directory, disabled, buttonClass, iconClass, selection }: {
  sessionId: string | null; directory?: string; disabled: boolean; buttonClass: string; iconClass: string;
  selection?: BtwSelection | null;
}) {
  const { t } = useI18n();
  const store = useDirectoryStore(directory);
  const { runtimeKey } = useSyncRuntime();
  const defaultProviderId = useConfigStore((state) => state.currentProviderId);
  const defaultModelId = useConfigStore((state) => state.currentModelId);
  const defaultAgent = useConfigStore((state) => state.currentAgentName);
  const defaultVariant = useConfigStore((state) => state.currentVariant);
  const providerId = selection?.model?.providerId ?? defaultProviderId;
  const modelId = selection?.model?.modelId ?? defaultModelId;
  const agent = selection?.agent ?? defaultAgent;
  const variant = selection ? selection.variant : defaultVariant;
  const audio = React.useRef<HTMLAudioElement>(null);
  const eligible = Boolean(sessionId && directory && routesToUpstream(directory, 'host') && !isVSCodeRuntime());
  const config = useVoiceCallConfig(eligible, runtimeKey);
  const { status, setStatus, muted, setMuted, active, abort, generation, releaseActivity } = useVoiceCallLifecycle(sessionId, directory, runtimeKey);

  const end = () => {
    generation.current++;
    abort.current?.abort();
    abort.current = null;
    const call = active.current;
    active.current = null;
    releaseActivity.current?.();
    releaseActivity.current = null;
    setMuted(false);
    setStatus('idle');
    if (call) void call.close().catch(() => setStatus('failed'));
  };
  const start = () => {
    if (!sessionId || !directory || !audio.current || !config || !providerId || !modelId || !eligible) return;
    const currentGeneration = ++generation.current;
    const runtimeKey = getRuntimeKey();
    const isCurrent = captureRuntimeInstance();
    const controller = new AbortController();
    abort.current = controller;
    const target = { runtimeKey, directory, sessionId };
    releaseActivity.current?.();
    releaseActivity.current = beginVoiceCallActivity(JSON.stringify([runtimeKey, directory, sessionId]));
    const fail = () => {
      if (generation.current !== currentGeneration) return;
      releaseActivity.current?.();
      releaseActivity.current = null;
      setStatus('failed');
    };
    const state = store.getState();
    const instructions = voiceCallInstructions(state.message[sessionId] ?? [], state.part);
    const pending: VoiceCallEvent[] = [];
    let receive: ((event: VoiceCallEvent) => void) | undefined;
    setStatus('starting');
    void startVoiceCall({
      transport: config.transport, instructions, audio: audio.current, gateway: createVoiceCallGateway(),
      signal: controller.signal,
      onEvent: (event) => receive ? receive(event) : pending.push(event),
      onError: () => { if (generation.current === currentGeneration) { active.current = null; fail(); } },
    }).then((call) => {
      if (generation.current !== currentGeneration || !isCurrent()) { void call.close(); fail(); return; }
      active.current = call;
      const transcript = createVoiceTranscriptWriter({ ...target, callId: call.callId, onError: () => {
        if (active.current === call) { active.current = null; void call.close(); fail(); }
      } });
      const delegate = createVoiceCallDelegation({
        execute: (task) => executeAfterTranscript(transcript, () => executeVoiceTask({ task, target, store, providerId, modelId, agent, variant }),
          () => generation.current === currentGeneration && !controller.signal.aborted && isCurrent() && active.current === call),
        send: (event) => call.send(event),
        onError: () => { if (active.current === call) { active.current = null; void call.close(); fail(); } },
      });
      receive = (event) => {
        if (event.type === 'error') {
          if (active.current === call) { active.current = null; void call.close(); fail(); }
          return;
        }
        transcript.receive(event); void delegate(event);
      };
      pending.forEach(receive);
      if (active.current === call) setStatus('connected');
    }).catch(fail);
  };
  if (!eligible || ((!config?.enabled || !config.configured) && status === 'idle')) return null;
  return <>
    <audio ref={audio} autoPlay />
    {status === 'starting' || status === 'connected' ? <>
      <button type="button" className={buttonClass} aria-label={muted ? t('voice.chat.resume') : t('voice.chat.mute')} onClick={() => {
        active.current?.mute(!muted); setMuted(!muted);
      }} disabled={status === 'starting'}><Icon name="mic" className={iconClass} /></button>
      <button type="button" className={buttonClass} aria-label={t('voice.chat.end')} onClick={end}><Icon name="phone-hang-up" className={iconClass} /></button>
    </> : <button type="button" className={buttonClass} aria-label={t('settings.voice.call.title')} disabled={disabled} onClick={start}><Icon name="phone" className={iconClass} /></button>}
    {status === 'failed' && <span role="alert" className="typography-micro text-[var(--status-error)]">{t('voice.chat.failed')}</span>}
  </>;
}

import type { VoiceTranscriptItem } from './callTranscript';
import type { Metadata } from '@/lib/opencode/model';

interface VoiceHistoryUpdate {
  runtimeKey: string;
  sessionId: string;
  directory: string;
  item: VoiceTranscriptItem;
}

const VOICE_HISTORY_UPDATE = 'openchamber:voice-call-transcript';
export const VOICE_TRANSCRIPT_MARKER = 'openchamberVoiceTranscript';

declare global {
  interface WindowEventMap {
    [VOICE_HISTORY_UPDATE]: CustomEvent<VoiceHistoryUpdate>;
  }
}

export function isVoiceTranscriptMessage(info: { metadata?: Metadata }): boolean {
  return info.metadata?.[VOICE_TRANSCRIPT_MARKER] === true;
}

export function publishVoiceHistory(update: VoiceHistoryUpdate): void {
  window.dispatchEvent(new CustomEvent<VoiceHistoryUpdate>(VOICE_HISTORY_UPDATE, { detail: update }));
}

export function subscribeVoiceHistory(receive: (update: VoiceHistoryUpdate) => void): () => void {
  const listener = (event: WindowEventMap[typeof VOICE_HISTORY_UPDATE]) => {
    if (event.detail) receive(event.detail);
  };
  window.addEventListener(VOICE_HISTORY_UPDATE, listener);
  return () => window.removeEventListener(VOICE_HISTORY_UPDATE, listener);
}

export function mergeVoiceHistory(existing: VoiceTranscriptItem[], incoming: VoiceTranscriptItem[]): VoiceTranscriptItem[] {
  const items = new Map(existing.map((item) => [item.id, item]));
  for (const item of incoming) items.set(item.id, item);
  return [...items.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

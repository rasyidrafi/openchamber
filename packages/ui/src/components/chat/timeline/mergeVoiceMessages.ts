import { VOICE_TRANSCRIPT_MARKER } from '@/lib/voice/callHistory';
import type { VoiceTranscriptItem } from '@/lib/voice/callTranscript';
import type { ChatMessageEntry } from '../lib/turns/types';

export function mergeVoiceMessages(messages: ChatMessageEntry[], history: VoiceTranscriptItem[], sessionId: string): ChatMessageEntry[] {
  if (history.length === 0) return messages;
  const messageIds = new Set(messages.map(({ info }) => info.id));
  const byId = new Map<string, VoiceTranscriptItem>();
  for (const item of history) if (!messageIds.has(item.id)) byId.set(item.id, item);
  if (byId.size === 0) return messages;
  const voice = [...byId.values()].sort((a, b) => a.createdAt - b.createdAt
    || a.callId.localeCompare(b.callId) || Number(a.role === 'assistant') - Number(b.role === 'assistant'));
  const toMessage = (item: VoiceTranscriptItem): ChatMessageEntry => {
    const base = { id: item.id, sessionID: sessionId, time: { created: item.createdAt }, metadata: { [VOICE_TRANSCRIPT_MARKER]: true } };
    const info = item.role === 'user'
      ? { ...base, role: 'user' as const }
      : { ...base, role: 'assistant' as const, time: { ...base.time, completed: item.createdAt }, agent: '', providerID: '', modelID: '', finish: 'stop' as const };
    return { info, parts: [{ id: `${item.id}:text`, messageID: item.id, sessionID: sessionId, type: 'text', text: item.text }] };
  };
  const result: ChatMessageEntry[] = [];
  let next = 0;
  for (const message of messages) {
    const createdAt = message.info.time.created;
    while (next < voice.length && voice[next].createdAt < createdAt) result.push(toMessage(voice[next++]));
    result.push(message);
  }
  while (next < voice.length) result.push(toMessage(voice[next++]));
  return result;
}

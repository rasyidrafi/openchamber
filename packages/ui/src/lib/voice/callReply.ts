import type { Message, Part } from '@/lib/opencode/model';

export type VoiceDelegationReply = { state: 'pending' } | { state: 'ambiguous' } | { state: 'failed' } | { state: 'complete'; text: string };

export function readVoiceDelegationReply(messages: readonly Message[], parts: Record<string, Part[]>, messageId: string): VoiceDelegationReply {
  const index = messages.findIndex((message) => message.id === messageId && message.role === 'user' && !message.pending);
  if (index < 0) return { state: 'pending' };
  let final: Message | undefined;
  for (const message of messages.slice(index + 1)) {
    if (message.role === 'user') return { state: 'ambiguous' };
    if (message.role === 'idle' && message.outcome !== 'succeeded') return { state: 'failed' };
    if (message.role === 'assistant') final = message;
  }
  if (!final || final.role !== 'assistant') return { state: 'pending' };
  if (final.error || final.closedLocally || final.finish === 'error') return { state: 'failed' };
  if (!final.time.completed || final.finish !== 'stop') return { state: 'pending' };
  const text = (parts[final.id] ?? []).filter((part) => part.type === 'text').map((part) => part.text).join('\n').trim();
  return text ? { state: 'complete', text } : { state: 'pending' };
}

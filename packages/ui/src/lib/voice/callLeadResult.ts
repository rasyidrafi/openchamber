import { z } from 'zod';
import type { Message, Metadata, Part } from '@/lib/opencode/model';
import { parseMetadata } from '@/lib/metadataParse';

export type VoiceLeadResult =
  | { state: 'pending' | 'expired' }
  | { state: 'complete'; text: string };

const publication = z.object({ leadVoiceResults: z.record(z.string(), z.json()), leadPublished: z.record(z.string(), z.json()) });
const voiceResult = z.object({ promptId: z.string(), answerMessageId: z.string() });

export function readVoiceLeadResult(input: {
  sessionId: string;
  promptId: string;
  token: string;
  metadata: Metadata | undefined;
  messages: readonly Message[];
  parts: Record<string, Part[]>;
  now: number;
  deadline: number;
}): VoiceLeadResult {
  if (input.now >= input.deadline) return { state: 'expired' };
  const metadata = parseMetadata(publication, input.metadata?.openchamber);
  if (!metadata.success) return { state: 'pending' };
  const result = parseMetadata(voiceResult, metadata.data.leadVoiceResults[input.token]);
  if (!result.success || result.data.promptId !== input.promptId || metadata.data.leadPublished[result.data.answerMessageId] !== true) return { state: 'pending' };
  const { answerMessageId } = result.data;
  const prompt = input.messages.find(message => message.id === input.promptId && message.sessionID === input.sessionId && message.role === 'user' && !message.pending);
  const answer = input.messages.find(message => message.id === answerMessageId && message.sessionID === input.sessionId && message.role === 'assistant');
  if (!prompt || !answer || answer.role !== 'assistant' || !answer.time.completed || answer.finish !== 'stop' || answer.error || answer.closedLocally) return { state: 'pending' };
  const text = (input.parts[answer.id] ?? []).filter(part => part.type === 'text').map(part => part.text).join('\n').trim();
  return text ? { state: 'complete', text } : { state: 'pending' };
}

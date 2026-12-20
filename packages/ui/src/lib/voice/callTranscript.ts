import { z } from 'zod';
import type { VoiceCallEvent } from './call';

export interface VoiceTranscriptItem {
  id: string;
  callId: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
}

const transcriptHeader = z.object({ type: z.string(), item_id: z.string().min(1) });
const transcriptText = z.string();

export function createVoiceCallTranscript(callId: string, update: (item: VoiceTranscriptItem, final: boolean) => void) {
  const items = new Map<string, VoiceTranscriptItem>();
  const finalized = new Set<string>();
  let lastCreatedAt = 0;
  return (event: VoiceCallEvent) => {
    const header = transcriptHeader.safeParse(event);
    if (!header.success) return;
    const { type, item_id: itemId } = header.data;
    const user = type === 'conversation.item.input_audio_transcription.delta' || type === 'conversation.item.input_audio_transcription.completed';
    const assistant = type === 'response.audio_transcript.delta' || type === 'response.audio_transcript.done'
      || type === 'response.output_audio_transcript.delta' || type === 'response.output_audio_transcript.done';
    if (!user && !assistant) return;
    const isFinal = type.endsWith('.completed') || type.endsWith('.done');
    const id = `${callId}:${itemId}`;
    if (finalized.has(id)) return;
    const prior = items.get(id);
    const fragment = transcriptText.safeParse(isFinal ? event.transcript : event.delta);
    if (!fragment.success) return;
    const createdAt = prior?.createdAt ?? Math.max(Date.now(), lastCreatedAt + 1);
    lastCreatedAt = Math.max(lastCreatedAt, createdAt);
    const item: VoiceTranscriptItem = {
      id, callId, role: user ? 'user' : 'assistant',
      text: isFinal ? fragment.data : (prior?.text ?? '') + fragment.data,
      createdAt,
    };
    items.set(id, item);
    if (isFinal) finalized.add(id);
    update(item, isFinal);
  };
}

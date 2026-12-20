import { expect, test } from 'bun:test';
import { createVoiceCallTranscript, type VoiceTranscriptItem } from './callTranscript';

test('final transcript replaces streamed text and is finalized once', () => {
  const updates: { item: VoiceTranscriptItem; final: boolean }[] = [];
  const handle = createVoiceCallTranscript('call', (item, final) => updates.push({ item, final }));
  handle({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'one', delta: 'hell' });
  handle({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'one', delta: 'o' });
  handle({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'one', transcript: 'Hello!' });
  handle({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'one', transcript: 'Hello!' });
  expect(updates.map(({ item, final }) => [item.id, item.text, final])).toEqual([
    ['call:one', 'hell', false], ['call:one', 'hello', false], ['call:one', 'Hello!', true],
  ]);
  expect(updates[0]?.item.createdAt).toBe(updates[2]?.item.createdAt);
});

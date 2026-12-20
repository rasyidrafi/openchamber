import { expect, test } from 'bun:test';
import { readVoiceLeadResult } from './callLeadResult';
import type { Message, Metadata, Part } from '@/lib/opencode/model';

test('only the sealed publication for the accepted voice prompt completes', () => {
  const prompt: Message = { id: 'prompt', role: 'user', sessionID: 's', time: { created: 1 } };
  const answer: Message = { id: 'answer', role: 'assistant', sessionID: 's', time: { created: 2, completed: 3 }, agent: 'build', providerID: 'p', modelID: 'm', finish: 'stop' };
  const parts = { answer: [{ id: 'part', sessionID: 's', messageID: 'answer', type: 'text', text: 'Finished' }] } satisfies Record<string, Part[]>;
  const metadata: Metadata = { openchamber: { leadPublished: { answer: true }, leadVoiceResults: { token: { promptId: 'prompt', answerMessageId: 'answer' } } } };
  const input = { sessionId: 's', promptId: 'prompt', token: 'token', metadata, messages: [prompt, answer], parts, now: 1, deadline: 10 };
  expect(readVoiceLeadResult(input)).toEqual({ state: 'complete', text: 'Finished' });
  expect(readVoiceLeadResult({ ...input, token: 'another' })).toEqual({ state: 'pending' });
  expect(readVoiceLeadResult({ ...input, promptId: 'another' })).toEqual({ state: 'pending' });
  expect(readVoiceLeadResult({ ...input, sessionId: 'other' })).toEqual({ state: 'pending' });
  expect(readVoiceLeadResult({ ...input, metadata: { openchamber: { leadPublished: {}, leadVoiceResults: { token: { promptId: 'prompt', answerMessageId: 'answer' } } } } })).toEqual({ state: 'pending' });
  expect(readVoiceLeadResult({ ...input, messages: [prompt, { ...answer, finish: 'error' }] })).toEqual({ state: 'pending' });
  expect(readVoiceLeadResult({ ...input, now: 10 })).toEqual({ state: 'expired' });
});

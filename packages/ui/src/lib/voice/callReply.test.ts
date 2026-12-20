import { expect, test } from 'bun:test';
import { readVoiceDelegationReply } from './callReply';
import type { Message, Part } from '@/lib/opencode/model';

test('waits for the accepted prompt and its final assistant answer', () => {
  const user: Message = { id: 'prompt', role: 'user', sessionID: 's', time: { created: 1 } };
  const assistant: Message = { id: 'reply', role: 'assistant', sessionID: 's', time: { created: 2, completed: 3 }, agent: 'build', providerID: 'p', modelID: 'm', finish: 'stop' };
  const parts = { reply: [{ id: 'part', sessionID: 's', messageID: 'reply', type: 'text', text: 'Found it' }] } satisfies Record<string, Part[]>;
  expect(readVoiceDelegationReply([assistant], parts, 'prompt')).toEqual({ state: 'pending' });
  expect(readVoiceDelegationReply([user, assistant], parts, 'prompt')).toEqual({ state: 'complete', text: 'Found it' });
  expect(readVoiceDelegationReply([user, { ...user, id: 'other' }, assistant], parts, 'prompt')).toEqual({ state: 'ambiguous' });
  expect(readVoiceDelegationReply([user, { ...assistant, finish: 'error' }], parts, 'prompt')).toEqual({ state: 'failed' });
  expect(readVoiceDelegationReply([user, { id: 'idle', role: 'idle', sessionID: 's', time: { created: 3 }, outcome: 'interrupted' }], parts, 'prompt')).toEqual({ state: 'failed' });
});

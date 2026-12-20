import { describe, expect, test } from 'bun:test';
import { createVoiceCallDelegation } from './callDelegation';
import type { VoiceCallEvent } from './call';

const unexpectedFailure = () => { throw new Error('Voice delegation failed'); };

describe('voice call delegation', () => {
  test('runs each completed call once and returns its real result without blocking another call', async () => {
    const sent: VoiceCallEvent[] = [];
    const executions: string[] = [];
    let finish!: (value: string) => void;
    const pending = new Promise<string>((resolve) => { finish = resolve; });
    let markCreated!: () => void;
    const created = new Promise<void>((resolve) => { markCreated = resolve; });
    const handle = createVoiceCallDelegation({
      execute: async (task) => { executions.push(task); return task === 'slow' ? pending : 'fast result'; },
      send: async (event) => { sent.push(event); if (event.type === 'response.create') markCreated(); },
      onError: unexpectedFailure,
    });
    const call = (id: string, task: string) => ({ type: 'function_call', name: 'delegate_task', call_id: id, arguments: JSON.stringify({ task }) });
    const response = { type: 'response.done', response: { status: 'completed', output: [call('one', 'slow'), call('two', 'fast')] } };
    const completed = handle(response);
    await handle(response);
    await created;
    expect(executions).toEqual(['slow', 'fast']);
    expect(sent).toEqual([
      { type: 'conversation.item.create', item: { type: 'function_call_output', call_id: 'two', output: 'fast result' } },
      { type: 'response.create' },
    ]);
    finish('slow result');
    await completed;
    expect(sent).toHaveLength(2);
    await handle({ type: 'response.done', response: { status: 'completed', output: [] } });
    expect(sent[2]).toEqual({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: 'one', output: 'slow result' } });
  });

  test('does not speak a result while the user is talking', async () => {
    const sent: VoiceCallEvent[] = [];
    const handle = createVoiceCallDelegation({
      execute: async () => 'finished',
      send: async (event) => { sent.push(event); },
      onError: unexpectedFailure,
    });
    await handle({ type: 'input_audio_buffer.speech_started' });
    await handle({ type: 'response.done', response: { status: 'completed', output: [{ type: 'function_call', name: 'delegate_task', call_id: 'one', arguments: '{"task":"check"}' }] } });
    expect(sent).toEqual([]);
    await handle({ type: 'input_audio_buffer.speech_stopped' });
    expect(sent).toHaveLength(2);
  });

  test('ignores incomplete responses and rejects arguments outside the declared schema', async () => {
    const sent: VoiceCallEvent[] = [];
    let executed = false;
    const handle = createVoiceCallDelegation({
      execute: async () => { executed = true; return ''; },
      send: async (event) => { sent.push(event); },
      onError: unexpectedFailure,
    });
    const item = { type: 'function_call', name: 'delegate_task', call_id: 'one', arguments: '{"task":"x","extra":1}' };
    await handle({ type: 'response.done', response: { status: 'cancelled', output: [item] } });
    expect(sent).toEqual([]);
    await handle({ type: 'response.done', response: { status: 'completed', output: [item] } });
    expect(executed).toBe(false);
    expect(sent[0]).toEqual({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: 'one', output: 'Invalid delegate_task arguments.' } });
  });
});

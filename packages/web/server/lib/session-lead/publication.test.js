import { describe, expect, it } from 'vitest';
import { findVoicePrompt, publicationTarget } from './publication.js';

const idle = { id: 'end', type: 'idle', outcome: 'succeeded' };
const answer = { type: 'assistant', id: 'answer', time: { completed: 42 }, finish: 'stop', content: [{ type: 'text', text: 'Ready' }] };
const tool = { type: 'assistant', id: 'request', finish: 'tool-calls' };

describe('lead publication', () => {
  it('identifies an admitted voice prompt and refuses duplicate markers', async () => {
    const token = '00000000-0000-4000-8000-000000000001';
    const prompt = { type: 'user', id: 'msg_test', content: [{ type: 'text', text: `Work\n[openchamber-voice-task:${token}]` }] };
    const list = async () => ({ data: [prompt] });
    expect(await findVoicePrompt({ message: { list } }, 'lead', token)).toBe('msg_test');
    await expect(findVoicePrompt({ message: { list: async () => ({ data: [prompt, { ...prompt, id: 'msg_other' }] }) } }, 'lead', token)).rejects.toThrow('Duplicate');
    expect(await findVoicePrompt({ message: { list: async () => ({ data: [] }) } }, 'lead', token)).toBeNull();
  });
  it('finds a recent prompt in a history longer than the scan limit', async () => {
    const token = '00000000-0000-4000-8000-000000000001';
    const prompt = { type: 'user', id: 'msg_voice', text: `[openchamber-voice-task:${token}]` };
    let pages = 0;
    const list = async () => ({ data: [...(pages++ === 0 ? [prompt] : []), ...Array.from({ length: 99 }, (_, i) => ({ id: `msg_${pages}_${i}`, type: 'user', content: [] }))], cursor: { next: String(pages) } });
    expect(await findVoicePrompt({ message: { list } }, 'lead', token)).toBe('msg_voice');
    expect(pages).toBe(20);
  });
  it('replays only the requested answer even after a later human turn', () => {
    const history = [idle, { ...answer, id: 'later' }, { type: 'user' }, idle, answer, tool];
    expect(publicationTarget(history, tool.id)).toBe(answer.id);
    expect(publicationTarget(history, 'another-session')).toBeNull();
    expect(publicationTarget([answer, tool], tool.id)).toBeUndefined();
  });

  it('discards interruptions, steering, tool continuations and empty replies', () => {
    for (const history of [
      [{ ...idle, outcome: 'interrupted' }, answer, tool],
      [idle, answer, { type: 'user' }, tool],
      [idle, answer, { type: 'synthetic' }, tool],
      [idle, answer, { ...tool, id: 'more' }, tool],
      [idle, { ...answer, content: [{ type: 'reasoning', text: 'private' }] }, tool],
      [idle, answer, idle, tool],
    ]) expect(publicationTarget(history, tool.id)).toBeNull();
  });
});

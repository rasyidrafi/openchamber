import { expect, test } from 'bun:test';
import { mergeVoiceMessages } from './mergeVoiceMessages';
import type { ChatMessageEntry } from '../lib/turns/types';
import { projectTurnRecords } from '../lib/turns/projectTurnRecords';
import type { VoiceTranscriptItem } from '@/lib/voice/callTranscript';

const savedCall: VoiceTranscriptItem[] = [
  { id: 'c:u', callId: 'c', role: 'user', text: 'Hello', createdAt: 2 },
  { id: 'c:a', callId: 'c', role: 'assistant', text: 'Hi', createdAt: 3 },
];

test('voice turns join the same timeline between earlier and later text', () => {
  const message = (id: string, created: number): ChatMessageEntry => ({
    info: { id, sessionID: 's', role: 'user', time: { created } },
    parts: [{ id: `${id}:part`, sessionID: 's', messageID: id, type: 'text', text: id }],
  });
  const result = mergeVoiceMessages([message('before', 1), message('after', 4)], savedCall, 's');
  expect(result.map((entry) => [entry.info.id, entry.info.role, entry.parts[0]?.type === 'text' && entry.parts[0].text])).toEqual([
    ['before', 'user', 'before'], ['c:u', 'user', 'Hello'], ['c:a', 'assistant', 'Hi'], ['after', 'user', 'after'],
  ]);
  const { turns } = projectTurnRecords(result);
  expect(turns.map((turn) => [turn.turnId, ...turn.assistantMessages.map(({ info }) => info.id)])).toEqual([
    ['before'], ['c:u', 'c:a'], ['after'],
  ]);
});

test('saved calls form chat turns in a session without text messages', () => {
  const { turns } = projectTurnRecords(mergeVoiceMessages([], savedCall, 's'));
  expect(turns.map((turn) => [turn.turnId, ...turn.assistantMessages.map(({ info }) => info.id)])).toEqual([['c:u', 'c:a']]);
});

test('a restored assistant transcript stays visible when its ID sorts before its same-time prompt', () => {
  const [user, assistant] = savedCall;
  const source: ChatMessageEntry[] = [{ info: { id: 'text', sessionID: 's', role: 'user', time: { created: 2 } }, parts: [] }];
  const result = mergeVoiceMessages(source, [{ ...assistant, createdAt: user.createdAt }, user], 's');
  const { turns } = projectTurnRecords(result);
  expect(turns.map((turn) => [turn.turnId, ...turn.assistantMessages.map(({ info }) => info.id)])).toEqual([['text'], ['c:u', 'c:a']]);
});

test('voice merge preserves OpenCode order and timestamp ties and deduplicates voice IDs', () => {
  const text = (id: string, created: number): ChatMessageEntry => ({ info: { id, sessionID: 's', role: 'user', time: { created } }, parts: [] });
  const source = [text('first', 10), text('tied', 10), text('clock-skew', 1), text('last', 12)];
  const voice = (id: string, createdAt: number, value = id): VoiceTranscriptItem => ({ id, callId: 'call', role: 'user', createdAt, text: value });
  const result = mergeVoiceMessages(source, [voice('voice-z', 10), voice('voice-a', 10, 'partial'), voice('first', 5), voice('voice-a', 10, 'final'), voice('earlier', 5)], 's');
  expect(result.map(({ info }) => info.id)).toEqual(['earlier', 'first', 'tied', 'clock-skew', 'voice-z', 'voice-a', 'last']);
  expect(result.filter((entry) => source.includes(entry))).toEqual(source);
  expect(result.find(({ info }) => info.id === 'voice-a')?.parts[0]).toMatchObject({ text: 'final' });
});

test('merging 5,000 voice records visits text timestamps at most once per row', () => {
  let reads = 0;
  const count = 5000;
  const source: ChatMessageEntry[] = Array.from({ length: count }, (_, index) => ({
    info: { id: `text-${index}`, sessionID: 's', role: 'user', time: { get created() { reads += 1; return index * 2; } } }, parts: [],
  }));
  const history: VoiceTranscriptItem[] = Array.from({ length: count }, (_, index) => ({
    id: `voice-${index}`, callId: 'call', role: 'user', text: 'Hello', createdAt: index * 2 + 1,
  }));
  const result = mergeVoiceMessages(source, history, 's');
  expect(result).toHaveLength(count * 2);
  expect(result.every(({ info }, index) => info.id === `${index % 2 ? 'voice' : 'text'}-${Math.floor(index / 2)}`)).toBe(true);
  expect(reads).toBeLessThanOrEqual(count);
});

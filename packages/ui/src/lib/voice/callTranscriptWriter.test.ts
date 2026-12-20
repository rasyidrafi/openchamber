import { expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { getSafeStorage } from '@/stores/utils/safeStorage';
import { createVoiceTranscriptWriter, executeAfterTranscript } from './callTranscriptWriter';

test('a delegated task waits for prior transcript persistence and never sends after failure', async () => {
  let resolve!: () => void;
  const held = new Promise<void>((done) => { resolve = done; });
  let sends = 0;
  const result = executeAfterTranscript({ drain: () => held }, async () => { sends++; return 'done'; });
  await Promise.resolve();
  expect(sends).toBe(0);
  resolve();
  expect(await result).toBe('done');
  expect(sends).toBe(1);
  await expect(executeAfterTranscript({ drain: () => Promise.reject(new Error('save failed')) }, async () => { sends++; })).rejects.toThrow('save failed');
  expect(sends).toBe(1);
  let release!: () => void;
  const heldAgain = new Promise<void>((done) => { release = done; });
  let active = true;
  const cancelled = executeAfterTranscript({ drain: () => heldAgain }, async () => { sends++; }, () => active);
  active = false;
  release();
  await expect(cancelled).rejects.toThrow('Voice call ended');
  expect(sends).toBe(1);
});

test('a final transcript save and its context marker finish before delegation', async () => {
  const dom = new Window({ url: 'http://localhost' });
  const previousWindow = globalThis.window;
  const previousEvent = globalThis.CustomEvent;
  Object.assign(globalThis, { window: dom, CustomEvent: dom.CustomEvent });
  let markRequested!: () => void;
  const request = new Promise<void>((resolve) => { markRequested = resolve; });
  let respond!: (value: Response) => void;
  const response = new Promise<Response>((resolve) => { respond = resolve; });
  const fetch = spyOn(globalThis, 'fetch').mockImplementation(() => { markRequested(); return response; });
  try {
    const runtimeKey = getRuntimeKey();
    const directory = '/voice-test';
    const sessionId = 'held-save';
    const key = `openchamber.voice-context:${JSON.stringify([runtimeKey, directory, sessionId])}`;
    const writer = createVoiceTranscriptWriter({ runtimeKey, directory, sessionId, callId: 'call', onError: () => {} });
    writer.receive({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'one', transcript: 'Do the task' });
    let sent = false;
    const result = executeAfterTranscript(writer, async () => {
      sent = true;
      return getSafeStorage().getItem(key);
    });
    await request;
    expect(sent).toBe(false);
    expect(getSafeStorage().getItem(key)).toBeNull();
    respond(Response.json({ ok: true }));
    expect(await result).toBe('1');
    expect(sent).toBe(true);
  } finally {
    if (previousWindow === undefined) Reflect.deleteProperty(globalThis, 'window');
    else globalThis.window = previousWindow;
    globalThis.CustomEvent = previousEvent;
    fetch.mockRestore();
  }
});

import { describe, it, expect } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createVoiceConfigStore } from './config.js';

describe('voice call configuration', () => {
  it('persists updates, serializes concurrent writes and clears credentials on endpoint change', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'voice-config-'));
    try {
      const store = createVoiceConfigStore(directory);
      expect((await store.getConfig()).enabled).toBe(false);
      await store.update({ enabled: true, baseUrl: 'https://example.test/v1/', model: 'codex/gpt-live-1.1', voice: 'alloy', apiKey: 'secret' });
      expect((await store.getConfig()).transport).toBe('sideband');
      await Promise.all([store.update({ voice: 'new' }), store.update({ model: 'gpt-realtime-2.1' })]);
      expect(await store.getConfig()).toMatchObject({ voice: 'new', model: 'gpt-realtime-2.1', apiKey: 'secret', transport: 'datachannel' });
      await store.update({ baseUrl: 'https://other.test/v1' });
      expect((await store.getConfig()).apiKey).toBe('');
      await expect(store.update({ baseUrl: 'https://user:secret@example.test' })).rejects.toThrow();
      expect(JSON.parse(await readFile(path.join(directory, 'voice-call.json'), 'utf8')).baseUrl).toBe('https://other.test/v1');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

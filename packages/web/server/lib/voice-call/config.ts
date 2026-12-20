import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const schema = z.object({
  enabled: z.boolean(),
  baseUrl: z.string().max(2048),
  model: z.string().trim().max(200),
  voice: z.string().trim().max(200),
  apiKey: z.string().max(8192),
}).strict();

const empty = { enabled: false, baseUrl: '', model: '', voice: '', apiKey: '' };
export const voiceConfigPatchSchema = schema.partial();
export type VoiceConfig = z.infer<typeof schema> & { transport: 'sideband' | 'datachannel' };

const endpoint = (value: string) => {
  if (!value.trim()) return '';
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error('Invalid endpoint');
  return url.toString().replace(/\/+$/, '');
};

export const createVoiceConfigStore = (directory: string) => {
  const file = path.join(directory, 'voice-call.json');
  let pending: Promise<unknown> = Promise.resolve();
  const read = async () => {
    try {
      const parsed: unknown = JSON.parse(await fs.readFile(file, 'utf8'));
      return schema.parse(parsed);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { ...empty };
      throw error;
    }
  };
  const getConfig = async (): Promise<VoiceConfig> => {
    const config = await read();
    return { ...config, transport: /(?:^|\/)gpt-live(?:[-/]|$)/i.test(config.model) ? 'sideband' : 'datachannel' };
  };
  const update = (input: z.infer<typeof voiceConfigPatchSchema>) => {
    const operation = pending.then(async () => {
      const patch = voiceConfigPatchSchema.parse(input);
      const previous = await read();
      const baseUrl = patch.baseUrl === undefined ? previous.baseUrl : endpoint(patch.baseUrl);
      const apiKey = patch.apiKey ?? (baseUrl === previous.baseUrl ? previous.apiKey : '');
      const next = schema.parse({ ...previous, ...patch, baseUrl, apiKey });
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      const temp = `${file}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
        await fs.rename(temp, file);
      } finally {
        await fs.rm(temp, { force: true });
      }
      return next;
    });
    pending = operation.catch(() => {});
    return operation;
  };
  return { getConfig, update };
};

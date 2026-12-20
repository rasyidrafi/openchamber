import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Request, Response, Router } from '../shared/http-contracts.js';

type HistoryOptions = {
  dataDir: string;
  readSession: (req: Request, sessionId: string, directory: string) => Promise<{ id: string; directory: string } | null>;
};

const MAX_ITEMS = 5000;
const MAX_BATCH = 100;
const MAX_TEXT = 16000;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const key = z.string().min(1).max(256);
const itemSchema = z.object({ id: key, callId: key, role: z.enum(['user', 'assistant']), text: z.string().min(1).max(MAX_TEXT), createdAt: z.int().min(0) });
type Item = z.infer<typeof itemSchema>;
const historySchema = z.object({ sessionId: key, directory: z.string().max(4096).refine(path.isAbsolute) });
const itemsSchema = z.array(itemSchema).max(MAX_ITEMS);
const acceptedSchema = z.array(key).max(MAX_ITEMS);
const appendItemsSchema = historySchema.extend({ items: itemsSchema.max(MAX_BATCH) });
const appendAcceptedSchema = historySchema.extend({ accepted: acceptedSchema.max(MAX_BATCH) });
const isMissingFile = (error: Error) => 'code' in error && error.code === 'ENOENT';
const pending = new Map<string, Promise<void>>();
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const sessionDir = (dataDir: string, sessionId: string) => path.join(dataDir, 'voice-history', hash(sessionId));

const serial = async <T>(key: string, action: () => Promise<T>): Promise<T> => {
  const previous = pending.get(key) ?? Promise.resolve();
  const result = previous.then(action, action);
  const finished = result.then(() => undefined, () => undefined);
  pending.set(key, finished);
  try { return await result; } finally { if (pending.get(key) === finished) pending.delete(key); }
};

export const purgeVoiceHistory = async (dataDir: string, sessionId: string): Promise<void> => {
  const folder = sessionDir(dataDir, sessionId);
  await serial(folder, () => fs.rm(folder, { recursive: true, force: true }));
};

const messageId = (owner: string, item: Item) => `msg_${(BigInt(item.createdAt) * 4096n & 0xffffffffffffn).toString(16).padStart(12, '0')}${hash(JSON.stringify([owner, item.id, item.callId, item.role, item.text])).slice(0, 14)}`;

const readAccepted = async (file: string): Promise<string[]> => {
  try {
    const raw = await fs.readFile(file, 'utf8');
    if (Buffer.byteLength(raw) > MAX_FILE_BYTES) throw new Error('Invalid accepted history');
    return acceptedSchema.parse(JSON.parse(raw));
  } catch (error) {
    if (error instanceof Error && isMissingFile(error)) return [];
    throw error;
  }
};

const writeAtomic = async (file: string, output: string) => {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, output, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await fs.rename(temp, file);
  } finally { await fs.rm(temp, { force: true }); }
};

const load = async (file: string): Promise<Item[]> => {
  let raw: string;
  try {
    if ((await fs.stat(file)).size > MAX_FILE_BYTES) throw new Error('History exceeds limit');
    raw = await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error instanceof Error && isMissingFile(error)) return [];
    throw error;
  }
  if (Buffer.byteLength(raw) > MAX_FILE_BYTES) throw new Error('History exceeds limit');
  return itemsSchema.parse(JSON.parse(raw));
};

export const registerHistoryRoutes = (router: Router, options: HistoryOptions) => {
  const handle = (write: boolean, context = false) => async (req: Request, res: Response) => {
    const source = write ? req.body : req.query;
    const owner = key.safeParse(res.locals.voiceOwner).data;
    if (!owner) return res.status(401).json({ error: 'Authentication required' });
    const accepted = write && context ? appendAcceptedSchema.safeParse(source).data : undefined;
    const appended = write && !context ? appendItemsSchema.safeParse(source).data : undefined;
    const input = write ? accepted ?? appended : historySchema.safeParse(source).data;
    if (!input) return res.status(400).json({ error: 'Invalid history request' });
    const { sessionId, directory } = input;
    const normalized = path.normalize(directory);
    const folder = sessionDir(options.dataDir, sessionId);
    const file = path.join(folder, hash(owner), `${hash(normalized)}.json`);
    const acceptedFile = `${file}.accepted`;
    try {
      return await serial(folder, async () => {
        const session = await options.readSession(req, sessionId, normalized);
        if (session === null) {
          await fs.rm(file, { force: true });
          await fs.rm(acceptedFile, { force: true });
          return res.status(404).json({ error: 'Session not found' });
        }
        if (session.id !== sessionId || !path.isAbsolute(session.directory)
          || path.normalize(session.directory) !== normalized) return res.status(403).json({ error: 'Session access denied' });
        const current = await load(file);
        if (context) {
          const saved = await readAccepted(acceptedFile);
          const known = new Set(current.map((item) => messageId(owner, item)));
          if (!accepted) return res.json({ items: current.map((item) => ({ ...item, messageId: messageId(owner, item) })), accepted: saved });
          if (!accepted.accepted.every((id) => known.has(id))) return res.status(400).json({ error: 'Unknown history item' });
          await writeAtomic(acceptedFile, JSON.stringify([...new Set([...saved.filter((id) => known.has(id)), ...accepted.accepted])]));
          return res.json({ ok: true });
        }
        if (!appended) return res.json({ items: current });
        const merged = new Map(current.map((item) => [item.id, item]));
        for (const item of appended.items) merged.set(item.id, item);
        if (merged.size > MAX_ITEMS) return res.status(413).json({ error: 'History exceeds limit' });
        const output = JSON.stringify([...merged.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)));
        if (Buffer.byteLength(output) > MAX_FILE_BYTES) return res.status(413).json({ error: 'History exceeds limit' });
        await writeAtomic(file, output);
        return res.json({ ok: true });
      });
    } catch {
      return res.status(503).json({ error: 'Cannot access voice history' });
    }
  };
  router.get('/history', handle(false));
  router.post('/history', handle(true));
  router.get('/history/context', handle(false, true));
  router.post('/history/context', handle(true, true));
};

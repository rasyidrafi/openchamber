import express from 'express';
import request from 'supertest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { purgeVoiceHistory, registerHistoryRoutes } from './history.js';
import { followDeletedVoiceSessions } from './deletion.js';

const dirs = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });
const item = { id: 'entry-1', callId: 'call-1', role: 'user', text: 'hello', createdAt: 100 };
const makeApp = (dataDir, readSession) => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { res.locals.voiceOwner = req.get('x-owner'); next(); });
  const router = express.Router();
  registerHistoryRoutes(router, { dataDir, readSession });
  app.use('/api/voice-call', router);
  return app;
};
const payload = (items = [item], directory = '/project') => ({ sessionId: 'ses_1', directory, items });
const read = (app, owner = 'a', sessionId = 'ses_1', directory = '/project') => request(app).get('/api/voice-call/history').set('x-owner', owner).query({ sessionId, directory });
const write = (app, owner = 'a', body = payload()) => request(app).post('/api/voice-call/history').set('x-owner', owner).send(body);
const setup = async () => { const dir = await mkdtemp(path.join(tmpdir(), 'voice-history-')); dirs.push(dir); return dir; };

describe('voice history', () => {
  it('persists owner-scoped accepted context and reopens changed final entries', async () => {
    const dir = await setup();
    const readSession = async (_req, id) => ({ id, directory: '/project' });
    let app = makeApp(dir, readSession);
    await write(app);
    await write(app, 'b');
    const getContext = (owner) => request(app).get('/api/voice-call/history/context').set('x-owner', owner).query({ sessionId: 'ses_1', directory: '/project' });
    const first = (await getContext('a')).body;
    const messageId = first.items[0].messageId;
    expect(first.accepted).toEqual([]);
    const marked = await request(app).post('/api/voice-call/history/context').set('x-owner', 'a').send({ sessionId: 'ses_1', directory: '/project', accepted: [messageId] });
    expect(marked.status).toBe(200);
    app = makeApp(dir, readSession);
    expect((await getContext('a')).body.accepted).toEqual([messageId]);
    const other = (await getContext('b')).body;
    expect(other.accepted).toEqual([]);
    expect(other.items[0].messageId).not.toBe(messageId);
    await write(app, 'a', payload([{ ...item, text: 'corrected' }]));
    expect((await getContext('a')).body.items[0].messageId).not.toBe(messageId);
  });
  it('purges only host session deletion events', async () => {
    const dir = await setup();
    const app = makeApp(dir, async (_req, id) => ({ id, directory: '/project' }));
    expect((await write(app)).status).toBe(200);
    let delivery;
    followDeletedVoiceSessions(dir, { subscribeEvent: subscriber => { delivery = subscriber; } });
    const event = { spaceId: null, nodeId: 'other', translated: () => [{ type: 'session.deleted', properties: { sessionID: 'ses_1' } }] };
    await delivery(event);
    expect((await read(app)).body.items).toHaveLength(1);
    await delivery({ ...event, nodeId: null });
    expect((await read(app)).body.items).toEqual([]);
  });
  it('persists stable entries across route reloads and isolates owners and sessions', async () => {
    const dir = await setup();
    const readSession = async (_req, id) => ({ id, directory: '/project' });
    let app = makeApp(dir, readSession);
    expect((await write(app)).body).toEqual({ ok: true });
    expect((await write(app, 'a', payload([{ ...item, text: 'updated' }]))).status).toBe(200);
    app = makeApp(dir, readSession);
    expect((await read(app)).body.items).toEqual([{ ...item, text: 'updated' }]);
    expect((await read(app, 'b')).body.items).toEqual([]);
    expect((await read(app, 'a', 'ses_2')).body.items).toEqual([]);
    await purgeVoiceHistory(dir, 'ses_1');
    expect((await read(app)).body.items).toEqual([]);
  });

  it('requires authoritative matching session and directory and preserves records on errors', async () => {
    const dir = await setup();
    let result = { id: 'ses_1', directory: '/project' };
    const app = makeApp(dir, async () => { if (result instanceof Error) throw result; return result; });
    expect((await write(app)).status).toBe(200);
    result = { id: 'ses_other', directory: '/project' };
    expect((await read(app)).status).toBe(403);
    expect((await write(app)).status).toBe(403);
    result = { id: 'ses_1', directory: '/other' };
    expect((await read(app)).status).toBe(403);
    result = new Error('offline');
    expect((await read(app)).status).toBe(503);
    result = { id: 'ses_1', directory: '/project' };
    expect((await read(app)).body.items).toEqual([item]);
    result = null;
    expect((await read(app)).status).toBe(404);
    result = { id: 'ses_1', directory: '/project' };
    expect((await read(app)).body.items).toEqual([]);
  });

  it('rejects malformed entries and keeps simultaneous updates', async () => {
    const dir = await setup();
    const app = makeApp(dir, async (_req, id) => ({ id, directory: '/project' }));
    expect((await write(app, 'a', payload([{ ...item, role: 'system' }]))).status).toBe(400);
    expect((await write(app, 'a', payload([{ ...item, text: 'x'.repeat(16001) }]))).status).toBe(400);
    const results = await Promise.all([write(app), write(app, 'a', payload([{ ...item, id: 'entry-2' }]))]);
    expect(results.map((response) => response.status)).toEqual([200, 200]);
    expect((await read(app)).body.items.map((entry) => entry.id)).toEqual(['entry-1', 'entry-2']);
  });
});

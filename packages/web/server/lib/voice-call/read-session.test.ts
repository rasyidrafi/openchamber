import { createServer } from 'node:http';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { createVoiceSessionReader } from './read-session.js';
import { addressOf } from './test-support.js';

describe('voice history session access', () => {
  const servers: ReturnType<typeof createServer>[] = [];
  afterEach(async () => { await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve())))); });

  it('reads the authorized host session and keeps failures distinct from missing sessions', async () => {
    const seen: { url: string; authorization: string | undefined; directory: string | undefined }[] = [];
    const upstream = createServer((req, res) => {
      const header = req.headers['x-opencode-directory'];
      seen.push({ url: req.url ?? '', authorization: req.headers.authorization, directory: Array.isArray(header) ? header[0] : header });
      if (req.url === '/api/session/missing') { res.writeHead(404).end(JSON.stringify({ _tag: 'SessionNotFoundError', sessionID: 'missing', message: 'Not found' })); return; }
      if (req.url === '/api/session/unknown') { res.writeHead(404).end(); return; }
      if (req.url === '/api/session/fail') { res.writeHead(503).end(); return; }
      if (req.url === '/api/session/invalid') { res.writeHead(200).end('{}'); return; }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: { id: 'ses_1', location: { directory: '/my project' } } }));
    });
    servers.push(upstream); await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
    const base = addressOf(upstream);
    const readSession = createVoiceSessionReader({ buildOpenCodeUrl: pathname => base + pathname, getOpenCodeAuthHeaders: () => ({ Authorization: 'Basic test' }), isSpaceSession: id => id === 'space-claimed' });
    const app = express();
    app.get('/history/:id', async (req, res) => {
      try { res.json({ session: await readSession(req, req.params.id ?? '', String(req.query.directory ?? '/my project')) }); }
      catch { res.status(503).json({ error: 'Unavailable' }); }
    });
    const server = createServer(app); servers.push(server); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = addressOf(server);
    const get = (id: string, directory = '/my project', headers: Record<string, string> = {}) => fetch(`${url}/history/${id}?directory=${encodeURIComponent(directory)}`, { headers });
    expect(await (await get('ses_1')).json()).toEqual({ session: { id: 'ses_1', directory: '/my project' } });
    expect(seen[0]).toEqual({ url: '/api/session/ses_1', authorization: 'Basic test', directory: '%2Fmy%20project' });
    expect(await (await get('missing')).json()).toEqual({ session: null });
    expect((await get('unknown')).status).toBe(503);
    expect((await get('fail')).status).toBe(503);
    expect((await get('invalid')).status).toBe(503);
    const count = seen.length;
    expect((await get('ses_1', '/spaces/123456789abc/project')).status).toBe(503);
    expect((await get('ses_1', '/nodes/123456789abc/project')).status).toBe(503);
    expect((await get('space-claimed')).status).toBe(503);
    expect((await get('ses_1', '/my project', { 'x-opencode-directory': '%2Fspaces%2F123456789abc%2Fproject' })).status).toBe(503);
    expect(seen).toHaveLength(count);
  });
});

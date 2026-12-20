import { createServer } from 'node:http';
import express from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { registerCallRoutes } from './calls.js';
import { addressOf, deferred } from './test-support.js';

const callSchema = z.object({ callId: z.string() });

describe('enterprise policy during voice calls', () => {
  const servers: ReturnType<typeof createServer>[] = [];
  const original = process.env.OPENCHAMBER_ENTERPRISE_MODE;
  afterEach(async () => {
    vi.useRealTimers();
    if (original === undefined) delete process.env.OPENCHAMBER_ENTERPRISE_MODE; else process.env.OPENCHAMBER_ENTERPRISE_MODE = original;
    await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  });

  async function setup(onOffer?: () => void, onConnect?: () => void) {
    const hangup = deferred<void>();
    const connection = deferred<WebSocket>();
    const upstream = express();
    upstream.post('/v1/realtime/calls', (_req, res) => { onOffer?.(); res.status(201).set('Location', '/v1/realtime/calls/provider').send('secret-sdp'); });
    upstream.post('/v1/realtime/calls/provider/hangup', (_req, res) => { res.sendStatus(200); hangup.resolve(); });
    const provider = createServer(upstream); servers.push(provider);
    const ws = new WebSocketServer({ server: provider });
    ws.on('connection', socket => { onConnect?.(); connection.resolve(socket); });
    await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
    const app = express(); app.use(express.json()); app.use((_req, res, next) => { res.locals.voiceOwner = 'alice'; next(); });
    const router = express.Router();
    registerCallRoutes(router, async () => ({ enabled: true, baseUrl: `${addressOf(provider)}/v1`, model: 'live', voice: 'cedar', apiKey: 'secret', transport: 'sideband' }));
    app.use(router);
    const server = createServer(app); servers.push(server); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = addressOf(server);
    const start = () => fetch(`${base}/calls`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sdp: 'v=0', instructions: 'test' }) });
    return { base, start, hungUp: hangup.promise, connected: connection.promise, ws };
  }

  it('releases an offer when policy turns on before its answer', async () => {
    const fixture = await setup(() => { process.env.OPENCHAMBER_ENTERPRISE_MODE = '1'; });
    const response = await fixture.start();
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain('secret-sdp');
    await fixture.hungUp;
    fixture.ws.close();
  });

  it('closes an active sideband and discards events when policy turns on', async () => {
    const fixture = await setup();
    const response = await fixture.start(); expect(response.status).toBe(200);
    const call = callSchema.parse(await response.json());
    const socket = await fixture.connected;
    process.env.OPENCHAMBER_ENTERPRISE_MODE = '1';
    socket.send(JSON.stringify({ type: 'private-event' }));
    await fixture.hungUp;
    const events = await fetch(`${fixture.base}/calls/${call.callId}/events`);
    expect(await events.text()).not.toContain('private-event');
    expect(events.status).not.toBe(200);
    fixture.ws.close();
  });

  it('refuses the answer when policy turns on as the sideband connects', async () => {
    const fixture = await setup(undefined, () => { process.env.OPENCHAMBER_ENTERPRISE_MODE = '1'; });
    const response = await fixture.start();
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain('secret-sdp');
    await fixture.hungUp;
    fixture.ws.close();
  });

  it('closes an idle call after policy activation', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const fixture = await setup();
    const response = await fixture.start(); expect(response.status).toBe(200);
    process.env.OPENCHAMBER_ENTERPRISE_MODE = '1';
    await vi.advanceTimersByTimeAsync(1000);
    await fixture.hungUp;
    fixture.ws.close();
  });

  it('closes an owned call when hangup arrives after policy activation', async () => {
    const fixture = await setup();
    const response = await fixture.start(); expect(response.status).toBe(200);
    const call = callSchema.parse(await response.json());
    process.env.OPENCHAMBER_ENTERPRISE_MODE = '1';
    const result = await fetch(`${fixture.base}/calls/${call.callId}/hangup`, { method: 'POST' });
    expect(result.status).toBe(403);
    await fixture.hungUp;
    fixture.ws.close();
  });
});

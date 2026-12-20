import express from 'express';
import request from 'supertest';
import { mkdtemp, rm } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { createUiAuth } from '../ui-auth/ui-auth.js';
import { registerVoiceCallRoutes } from './routes.js';

const directories = [];
const servers = [];
afterEach(async () => {
  delete process.env.OPENCHAMBER_ENTERPRISE_MODE;
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('voice call registration', () => {
  it('restricts configuration and scopes calls to each authenticated browser', async () => {
    const directory = await mkdtemp('/tmp/opencode/voice-routes-'); directories.push(directory);
    const app = express(); app.use(express.json());
    const uiAuth = createUiAuth({ clientAuthController: {
      authenticateBearerToken: async (token) => token === 'oc_client_phone' ? { ok: true, clientId: 'phone', client: { id: 'phone', clientKind: 'phone' } } : null,
    } });
    registerVoiceCallRoutes(app, express, { directory, uiAuth, tunnelAuth: { classifyRequestScope: () => 'local' }, readSession: async (_req, id, dir) => ({ id, directory: dir }) });
    const server = await new Promise((resolve) => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
    servers.push(server);
    const browser = request.agent(server);
    const initial = await browser.get('/api/voice-call/config');
    expect(initial.status).toBe(200);
    expect(initial.body).toMatchObject({ enabled: false, canConfigure: true, hasApiKey: false });
    const saved = await browser.put('/api/voice-call/config').send({ enabled: true, baseUrl: 'https://example.test/v1', model: 'codex/gpt-live-1.1', voice: 'alloy', apiKey: 'secret' });
    expect(saved.status).toBe(200);
    expect(JSON.stringify(saved.body)).not.toContain('secret');
    expect(saved.body).toMatchObject({ hasApiKey: true, transport: 'sideband' });
    const phone = await request(server).put('/api/voice-call/config').set('Authorization', 'Bearer oc_client_phone').send({ baseUrl: 'https://other.test' });
    expect(phone.status).toBe(403);
    const item = { id: 'entry', callId: 'call', role: 'user', text: 'private', createdAt: 1 };
    expect((await browser.post('/api/voice-call/history').send({ sessionId: 'ses_1', directory: '/project', items: [item] })).status).toBe(200);
    const phoneHistory = await request(server).get('/api/voice-call/history').set('Authorization', 'Bearer oc_client_phone').query({ sessionId: 'ses_1', directory: '/project' });
    expect(phoneHistory.body.items).toEqual([]);
    expect((await browser.put('/api/voice-call/config').send({ enabled: false })).body.enabled).toBe(false);
    const savedHistory = await browser.get('/api/voice-call/history').query({ sessionId: 'ses_1', directory: '/project' });
    expect(savedHistory.status).toBe(200);
    expect(savedHistory.body.items).toEqual([item]);
    expect((await browser.get('/api/voice-call/history').query({ sessionId: 'ses_2', directory: '/project' })).body.items).toEqual([]);
    const changed = await browser.put('/api/voice-call/config').send({ baseUrl: 'https://other.test' });
    expect(changed.body.hasApiKey).toBe(false);
    let contacts = 0;
    const upstream = express(); upstream.use((_req, res) => { contacts++; res.sendStatus(500); });
    const upstreamServer = await new Promise((resolve) => { const listener = upstream.listen(0, '127.0.0.1', () => resolve(listener)); });
    servers.push(upstreamServer);
    const url = `http://127.0.0.1:${upstreamServer.address().port}/v1`;
    expect((await browser.put('/api/voice-call/config').send({ enabled: true, baseUrl: url, apiKey: 'secret' })).status).toBe(200);
    process.env.OPENCHAMBER_ENTERPRISE_MODE = '1';
    expect((await browser.get('/api/voice-call/config')).status).toBe(403);
    expect((await browser.put('/api/voice-call/config').send({ enabled: false })).status).toBe(403);
    expect((await browser.post('/api/voice-call/calls').send({ sdp: 'offer', instructions: '' })).status).toBe(403);
    expect(contacts).toBe(0);
    delete process.env.OPENCHAMBER_ENTERPRISE_MODE;
    expect((await browser.get('/api/voice-call/config')).body).toMatchObject({ enabled: true, baseUrl: url, hasApiKey: true });
  });
});

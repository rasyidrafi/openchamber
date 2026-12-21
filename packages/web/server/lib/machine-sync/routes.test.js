import express from 'express';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { afterEach, expect, it, vi } from 'vitest';
import { createGitIdentityStore } from '../git/identity-storage.js';
import { createDelegation } from '../nodes/delegation.js';
import { classifyNodeRoute } from '../nodes/policy.js';
import { createGitAdapter } from './git.js';
import { registerMachineSync } from './routes.js';

const bull = 'abc123abc123';
const peer = '/api/openchamber/node/sync';
const hub = '/api/openchamber/nodes/sync';
const scope = { collection: 'gitIdentities' };
const work = { name: 'Work', userName: 'Example', userEmail: 'work@example.test', color: 'keyword', icon: 'branch' };
const input = { scope, source: 'local', destinations: [bull] };
const cleanups = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function machine(profiles, remote, adapter) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-machine-sync-'));
  const store = createGitIdentityStore({ dataDir });
  store.saveProfiles({ profiles });
  const app = express();
  const paired = async req => req.headers['x-fixture-peer'] === 'yes';
  const local = adapter ?? createGitAdapter({ store });
  registerMachineSync(app, express, { local, paired, fromHub: paired, remote });
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  cleanups.push(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (route, body, fromPeer = false) => fetch(url + route, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-peer': fromPeer ? 'yes' : 'no' },
    body: JSON.stringify(body),
  });
  const host = {
    want: () => {},
    request: async (id, request) => {
      expect(id).toBe(bull);
      const response = await post(request.path, JSON.parse(request.body.toString()), true);
      return { status: response.status, body: Readable.fromWeb(response.body) };
    },
  };
  return { store, post, call: createDelegation({ host }).callJson };
}

it('reviews and applies changes across HTTP servers without moving account bindings or deleting local identities', async () => {
  const other = { ...work, id: 'other', name: 'Other' };
  const local = { ...work, id: 'local-work', userEmail: 'old@example.test', transport: 'ssh', sshCredentialId: 'fixture-local' };
  const destination = await machine([local, other]);
  const source = await machine([{ id: 'work', ...work }, { id: 'personal', ...work, name: 'Personal' }], destination.call);
  const request = { ...input, gitMappings: [
    { machine: bull, sourceId: 'work', destinationId: 'local-work' },
    { machine: bull, sourceId: 'personal', destinationId: null },
  ] };
  const result = await source.post(`${hub}/compare`, request);
  expect(result.headers.get('cache-control')).toBe('no-store');
  const diff = await result.json();
  expect(diff.rows).toHaveLength(3);
  expect(JSON.stringify(diff)).not.toContain('fixture-local');
  const plan = await (await source.post(`${hub}/preview`, request)).json();
  expect(plan.changes.map(row => row.action).sort()).toEqual(['create', 'keep', 'update']);
  expect(destination.store.getProfiles()).toEqual([local, other]);
  const apply = () => source.post(`${hub}/apply`, { token: plan.token });
  const saved = await (await apply()).json();
  expect(saved.results.map(row => row.status)).toEqual(['applied', 'applied']);
  expect(destination.store.getProfile('local-work')).toEqual({ ...local, userEmail: work.userEmail });
  expect(destination.store.getProfile('other')).toEqual(other);
  expect(destination.store.getProfiles()).toHaveLength(3);
  expect((await apply()).status).toBe(409);
  const reverse = { scope, source: bull, destinations: ['local'], gitMappings: [
    { machine: 'local', sourceId: 'other', destinationId: null },
  ], selection: [{ id: 'other' }] };
  const { token } = await (await source.post(`${hub}/preview`, reverse)).json();
  expect((await (await source.post(`${hub}/apply`, { token })).json()).results[0].status).toBe('applied');
  expect(source.store.getProfiles().map(item => item.name)).toContain('Other');
});

it('reviews a collection larger than the transport limit and checks each downloaded logo against its reviewed icon', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  const chunk = Buffer.alloc(900_000);
  chunk.writeUInt32BE(chunk.length - 12);
  chunk.write('raNd', 4);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  const bytes = Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
  const image = { mime: 'image/png', base64: bytes.toString('base64') };
  const summary = { mime: image.mime, digest: createHash('sha256').update(bytes).digest('hex') };
  const rows = Array.from({ length: 8 }, (_, index) => ({ id: `p${index}`, fields: { icon: 'cloud', image: summary } }));
  const downloads = [];
  const source = await machine([], null, {
    read: async (_, id) => {
      if (!id) return rows;
      downloads.push(id);
      return [{ id, fields: { icon: id === 'p0' ? 'server' : 'cloud', image } }];
    },
  });
  const writes = [];
  const destination = await machine([], null, {
    read: async () => [],
    write: async ({ id, fields }) => {
      writes.push([id, fields.image.base64 === image.base64]);
      return { id, fields: { icon: fields.icon, image: summary } };
    },
  });
  const studio = 'bbb111bbb111';
  const client = await machine([], (id, req) => (id === bull ? source : destination).call(bull, req));
  const args = { scope: { collection: 'logos' }, source: bull, destinations: [studio] };
  const plan = await (await client.post(`${hub}/preview`, args)).json();
  expect(plan.changes).toHaveLength(8);
  expect(JSON.stringify(plan)).not.toMatch(/base64|digest/);
  expect(downloads).toHaveLength(0);
  const result = await (await client.post(`${hub}/apply`, { token: plan.token })).json();
  expect(result.results.map(row => row.status)).toEqual(['conflict', ...Array(7).fill('applied')]);
  expect(downloads).toEqual(rows.map(row => row.id));
  expect(writes).toEqual(rows.slice(1).map(row => [row.id, true]));
});

it('rejects transit, non-peer internal calls, invalid writes and disabled machine access', async () => {
  const { post } = await machine([]);
  expect(classifyNodeRoute('POST', `${peer}/write`)?.status).toBe(403);
  expect(classifyNodeRoute('POST', `${hub}/apply`)?.status).toBe(403);
  expect((await post(`${hub}/preview`, input, true)).status).toBe(403);
  expect((await post(`${peer}/read`, scope)).status).toBe(403);
  expect((await post(`${peer}/write`, { ...input, fields: work }, true)).status).toBe(400);
  expect((await post(`${hub}/apply`, { ...input, fields: work })).status).toBe(400);
  expect((await post(`${hub}/compare`, { ...input, scope: { ...scope, directory: '/project' } })).status).toBe(400);
  vi.stubEnv('OPENCHAMBER_ENTERPRISE_MODE', '1');
  expect((await post(`${peer}/read`, scope, true)).status).toBe(403);
  expect((await post(`${hub}/compare`, input)).status).toBe(403);
  vi.stubEnv('OPENCHAMBER_ALLOW_REMOTE_MACHINES', '1');
  expect((await post(`${peer}/read`, scope, true)).status).toBe(200);
  const write = { scope: { collection: 'providers' }, id: 'demo', fields: { name: 'Demo' }, before: null, sourceId: 'demo', sourceMachine: 'local' };
  expect((await post(`${peer}/write`, write, true)).status).toBe(403);
});

it('keeps unsupported peers and malformed private snapshots distinct from missing items', async () => {
  const remote = vi.fn().mockRejectedValueOnce({ statusCode: 404 }).mockResolvedValueOnce([
    { id: 'work', fields: { ...work, account: 'private' } },
  ]);
  const { post } = await machine([{ id: 'work', ...work }], remote);
  for (const status of ['unsupported', 'invalid']) {
    const diff = await (await post(`${hub}/compare`, input)).json();
    expect(diff.machines[1].status).toBe(status);
    expect(diff.rows[0].cells[1].status).toBe('unavailable');
    expect(JSON.stringify(diff)).not.toContain('private');
  }
});

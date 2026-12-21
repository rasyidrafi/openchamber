import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { machineNameStore, registerMachinePreferences } from './preferences.js';
import { classifyNodeRoute } from './policy.js';

const local = '/api/openchamber/nodes/preferences/local';
const peer = '/api/openchamber/node/preferences';
const other = '/api/openchamber/nodes/preferences/0123456789ab';
const servers = [];
const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  for (const server of servers.splice(0)) server.close();
});

async function start({ paired = false, fail = false } = {}) {
  const app = express();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'machine-name-'));
  dirs.push(dir);
  const hostname = () => 'test-host';
  const label = machineNameStore(dir, hostname);
  if (fail) fs.mkdirSync(path.join(dir, 'display-name.json'));
  let disk = { nodeProjectsRoot: '~/work', privateSetting: 'private', autoIncludesLocal: false };
  const remote = vi.fn(async () => ({ ...disk, autoIncludesLocal: false, nodeAgentSlots: 2, machinePreviewDomain: '' }));
  registerMachinePreferences(app, express, {
    read: async () => disk, update: async mutate => {
      const next = await mutate(disk);
      if (fail) throw new Error('write failed');
      disk = next;
      return disk;
    },
    defaultSlots: () => 4, hostname, label, version: '1', busy: async () => 0,
    paired: async () => paired, fromHub: async () => paired, remote,
  });
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  servers.push(server);
  const request = (path, body, method = body ? 'PUT' : 'GET') => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
  });
  return { request, remote, read: () => disk, restart: () => machineNameStore(dir, hostname).read() };
}

it('persists the display name alone and does not commit a failed write', async () => {
  for (const fail of [true, false]) {
    const { request, restart } = await start({ fail });
    expect((await request(local, { name: 'Room (Hub)' }, 'PATCH')).status).toBe(400);
    expect((await request(local, { name: 'Room' }, 'PATCH')).ok).toBe(!fail);
    expect(await (await request(local)).json()).toMatchObject({ name: fail ? 'test-host' : 'Room', hostname: 'test-host' });
    if (!fail) expect(restart()).toBe('Room');
  }
});

it('limits a paired write to one reviewed field and refuses stale, extra and transitive changes', async () => {
  const { request, read, remote } = await start({ paired: true });
  const patch = { field: 'nodeAgentSlots', expected: 4, value: 8 };
  expect((await request(peer, { ...patch, machineDisplayName: 'other' })).status).toBe(400);
  expect((await request(peer, { ...patch, field: 'machineDisplayName' })).status).toBe(400);
  expect(await (await request(peer, patch)).json()).toEqual({ nodeAgentSlots: 8, nodeProjectsRoot: '~/work', machinePreviewDomain: '', autoIncludesLocal: true });
  expect((await request(peer, { ...patch, value: 2 })).status).toBe(409);
  expect((await request(peer, { field: 'autoIncludesLocal', expected: true, value: false })).status).toBe(400);
  expect(read()).toEqual({ nodeAgentSlots: 8, nodeProjectsRoot: '~/work', privateSetting: 'private', autoIncludesLocal: false });
  expect((await request(other, patch)).status).toBe(403);
  expect((await request(local, { name: 'other' }, 'PATCH')).status).toBe(403);
  expect(remote).not.toHaveBeenCalled();
});

it('refuses unpaired and enterprise requests and filters remote answers', async () => {
  const { request, remote } = await start();
  expect(classifyNodeRoute('PUT', peer)?.status).toBe(403);
  expect((await request(peer)).status).toBe(403);
  expect(await (await request(other)).json()).not.toHaveProperty('privateSetting');
  vi.stubEnv('OPENCHAMBER_ENTERPRISE_MODE', '1');
  expect((await request(other)).status).toBe(403);
  expect(remote).toHaveBeenCalledTimes(1);
  expect((await (await start({ paired: true })).request(peer)).status).toBe(403);
});

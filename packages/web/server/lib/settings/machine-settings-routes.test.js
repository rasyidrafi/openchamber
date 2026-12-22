import express from 'express';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergePersistedProjects, readProjectMembershipChanges, withProjectMembership } from './settings-projects.js';
import { createProjectIdFromPath } from '../projects/project-id.js';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { createNodeDispatcher } from '../nodes/dispatcher.js';
import { registerCommonRequestMiddleware } from '../server-frame/common-request-middleware.js';
import { registerMachineSettingsRoutes } from './machine-settings-routes.js';

async function withMachine(run) {
  const id = 'a1b2c3d4e5f6';
  const machine = express();
  const settings = { defaultGitIdentityId: 'work', gitmojiEnabled: true };
  registerCommonRequestMiddleware(machine, { express });
  registerMachineSettingsRoutes(machine, {
    readSettingsFromDiskMigrated: async () => settings,
    persistResolvedSettings: async resolve => {
      const changes = resolve(settings);
      const next = { ...settings, ...changes };
      mergePersistedProjects(settings, next, changes, items => items, readProjectMembershipChanges(changes));
      Object.assign(settings, next);
      return withProjectMembership(next, next);
    },
  });
  const remote = machine.listen(0, '127.0.0.1');
  await once(remote, 'listening');
  const dispatcher = createNodeDispatcher({
    nodes: {
      isKnown: async key => key === id, reachOf: () => 'online', want: () => {},
      tokenOf: async () => 'test', capabilitiesOf: async () => ['node.hub.v1'],
      requester: {
        hostFor: () => 'machine.test',
        request: async (key, { method, path, headers, body }) => {
          expect(key).toBe(id);
          const response = await fetch(`http://127.0.0.1:${remote.address().port}${path}`, { method, headers, body, duplex: 'half' });
          return { status: response.status, headers: Object.fromEntries(response.headers), body: Readable.fromWeb(response.body) };
        },
      },
    },
    sessions: { holderOf: () => null, isConflicting: () => false },
  });
  const hub = express();
  hub.use(dispatcher.middleware);
  hub.use((_req, res) => res.sendStatus(409));
  const server = hub.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const send = (data, route = '/api/git/default-identity') => fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    method: data ? 'PUT' : 'GET', body: JSON.stringify(data),
    headers: { 'content-type': 'application/json', 'x-opencode-directory': encodeURIComponent(`/nodes/${id}@settings`), 'x-opencode-directory-encoding': 'uri' },
  });
  try {
    await run(send, settings);
  } finally {
    server.closeAllConnections(); server.close();
    remote.closeAllConnections(); remote.close();
  }
}

it('edits only the chosen field on a paired machine and rejects stale values', () => withMachine(async (send, settings) => {
  settings.defaultModel = 'test/one';
  settings.defaultVariant = 'high';
  settings.terminalShell = 'bash';
  settings.terminalLoginShells = ['zsh'];
  const path = area => `/api/config/machine-fields/${area}`;
  const read = async area => (await (await send(undefined, path(area))).json()).fields;
  expect(await read('chat')).toEqual({ messageSearchEnabled: true });
  for (const [area, field, expected, value] of [
    ['chat', 'messageSearchEnabled', true, false], ['sessions', 'defaultModel', 'test/one', 'test/two'],
    ['general', 'terminalLogin', false, true], ['voice', 'localTtsVoiceId', 3, 0], ['connections', 'sttServerUrl', '', 'https://voice.example'],
  ]) {
    const change = { field, expected, value, ...(field === 'terminalLogin' && { shell: 'bash' }) };
    expect((await send(change, path(area))).status, field).toBe(200);
    expect((await read(area))[field]).toBe(value);
    expect((await send({ ...change, expected: 'stale', value: expected }, path(area))).status).toBe(409);
    expect((await read(area))[field]).toBe(value);
  }
  expect(settings.defaultVariant).toBe('');
  expect(settings.terminalLoginShells).toEqual(['zsh', 'bash']);
  expect((await send({ field: 'gitmojiEnabled', expected: true, value: false }, path('general'))).status).toBe(400);
  expect((await send({ field: 'autoDeleteAfterDays', expected: 30, value: 0 }, path('sessions'))).status).toBe(400);
  expect((await send({ field: 'sttServerUrl', expected: 'https://voice.example', value: 'https://voice.example/?private=1' }, path('connections'))).status).toBe(400);
  expect(settings.gitmojiEnabled).toBe(true);
}));

it('routes the Git default to just the selected machine without opening its general settings', () => withMachine(async (send, settings) => {
    expect(await (await send()).json()).toEqual({ defaultGitIdentityId: 'work' });
    expect((await send({ defaultGitIdentityId: 'other', gitmojiEnabled: false })).status).toBe(400);
    expect((await send(undefined, '/api/config/settings')).status).toBe(403);
    for (const defaultGitIdentityId of ['global', null]) {
      expect(await (await send({ defaultGitIdentityId })).json()).toEqual({ defaultGitIdentityId });
      expect(await (await send()).json()).toEqual({ defaultGitIdentityId });
    }
    expect(settings.gitmojiEnabled).toBe(true);
}));

it('adds, edits, closes and reopens a project on the selected machine only', () => withMachine(async (send, settings) => {
  const root = await mkdtemp(join(tmpdir(), 'machine-projects-'));
  const request = change => send(change, '/api/machine-projects');
  try {
    const path = join(root, 'new project');
    const add = { action: 'add', paths: [path], create: true, revision: 0 };
    expect(await (await request()).json()).toMatchObject({ projects: [], revision: 0 });
    expect((await request({ ...add, paths: ['/nodes/another/project'] })).status).toBe(400);
    const response = await request(add);
    expect(response.status).toBe(200);
    const created = await response.json();
    expect(created.projects).toHaveLength(1);
    expect(settings.projects[0]).toMatchObject({ label: 'new project', labelSource: 'auto' });
    const id = createProjectIdFromPath(created.projects[0].path);
    expect(created.added).toEqual([id]);
    const edit = { action: 'update', id, version: 0, patch: { label: 'Workshop' } };
    expect((await request({ ...edit, patch: { path: root } })).status).toBe(400);
    expect((await request(edit)).ok).toBe(true);
    expect(settings.projects[0]).toMatchObject({ label: 'Workshop', labelSource: 'manual' });
    expect((await request({ action: 'add', paths: [root], create: false, revision: 0 })).ok).toBe(true);
    const closed = await (await request({ action: 'close', id, version: 0 })).json();
    expect(closed.projects).toHaveLength(1);
    expect(closed.projects[0].id).not.toBe(id);
    expect((await stat(path)).isDirectory()).toBe(true);
    expect((await request(add)).status).toBe(409);
    expect((await request({ ...add, create: false, revision: closed.revision })).ok).toBe(true);
    expect((await request(edit)).status).toBe(409);
    expect((await send({ projects: [] }, '/api/config/settings')).status).toBe(403);
    expect((await send({}, `/api/projects/${id}/scheduled-tasks`)).status).toBe(403);
  } finally { await rm(root, { recursive: true, force: true }); }
}));

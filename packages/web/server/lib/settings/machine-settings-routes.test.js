import express from 'express';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { createNodeDispatcher } from '../nodes/dispatcher.js';
import { registerMachineSettingsRoutes } from './machine-settings-routes.js';

it('routes the Git default to just the selected machine without opening its general settings', async () => {
  const id = 'a1b2c3d4e5f6';
  const machine = express();
  const settings = { defaultGitIdentityId: 'work', gitmojiEnabled: true };
  machine.use(express.json());
  registerMachineSettingsRoutes(machine, {
    readSettingsFromDiskMigrated: async () => settings,
    persistResolvedSettings: async resolve => Object.assign(settings, resolve(settings)),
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
    expect(await (await send()).json()).toEqual({ defaultGitIdentityId: 'work' });
    expect((await send({ defaultGitIdentityId: 'other', gitmojiEnabled: false })).status).toBe(400);
    expect((await send(undefined, '/api/config/settings')).status).toBe(403);
    for (const defaultGitIdentityId of ['global', null]) {
      expect(await (await send({ defaultGitIdentityId })).json()).toEqual({ defaultGitIdentityId });
      expect(await (await send()).json()).toEqual({ defaultGitIdentityId });
    }
    expect(settings.gitmojiEnabled).toBe(true);
  } finally {
    server.closeAllConnections(); server.close();
    remote.closeAllConnections(); remote.close();
  }
});

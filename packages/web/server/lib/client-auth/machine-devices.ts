import { z } from 'zod';
import { areDevicesBlocked, areRemoteMachinesBlocked } from '../enterprise-mode.js';
import { NODE_ID } from '../nodes/registry.js';
import { MachineCallError } from '../nodes/delegation.js';
import type { registerAuthAndAccessRoutes } from '../server-frame/core-routes.js';
import type { Application, ExpressFactory } from '../shared/http-contracts.js';
import type { ClientRevoker } from './client-revoker.js';
import type { createRemoteClientAuthRuntime } from './remote-clients.js';

const id = z.string().min(1).max(128);
const operation = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({ action: z.literal('revoke'), id }),
  z.strictObject({ action: z.literal('agents'), id, agentsOff: z.boolean() }),
]);
const device = z.object({
  id, label: z.string(), createdAt: z.string(), clientKind: z.string().nullable(), authMethod: z.string().nullable(),
  issuedBy: id.nullish(), agentsOff: z.boolean().optional(), protected: z.boolean(), current: z.boolean(),
});
export const machineDeviceList = z.object({ clients: z.array(device).refine(rows => rows.some(row => row.current && row.protected)) });
export type MachineDeviceAccess = (id: string, body: z.infer<typeof operation>) => Promise<z.infer<typeof machineDeviceList>>;

export function registerMachineDeviceAccess(app: Application, { express, runWithClientManagementAuth, remoteClientAuthRuntime: runtime, clientRevoker, remote }: {
  remote: MachineDeviceAccess;
  express: ExpressFactory;
  runWithClientManagementAuth: ReturnType<typeof registerAuthAndAccessRoutes>['runWithClientManagementAuth'];
  remoteClientAuthRuntime: ReturnType<typeof createRemoteClientAuthRuntime>;
  clientRevoker: ClientRevoker;
}) {
  const parser = express.json({ limit: '2kb' });
  app.post('/api/openchamber/nodes/:id/device-access', parser, (req, res, next) => runWithClientManagementAuth(req, res, next, async context => {
    res.setHeader('Cache-Control', 'no-store');
    if (areDevicesBlocked() || areRemoteMachinesBlocked()) return res.status(403).json({ code: 'enterprise_mode' });
    if (context.type !== 'session' && context.client?.clientKind !== 'desktop-local') return res.sendStatus(403);
    const op = operation.safeParse(req.body);
    const node = req.params.id;
    if (!op.success || !node || !NODE_ID.test(node)) return res.sendStatus(400);
    try {
      return res.json(await remote(node, op.data));
    } catch (error) {
      if (error instanceof MachineCallError && error.statusCode === 404 && op.data.action === 'list') return res.sendStatus(404);
      if (error instanceof MachineCallError && error.statusCode === 403) return res.sendStatus(403);
      return res.status(502).json({ code: 'device_access_unavailable' });
    }
  }));
  app.post('/api/client-auth/hub-devices', parser, (req, res, next) => runWithClientManagementAuth(req, res, next, async context => {
    res.setHeader('Cache-Control', 'no-store');
    if (areDevicesBlocked() || areRemoteMachinesBlocked()) return res.status(403).json({ code: 'enterprise_mode' });
    const caller = context.client;
    if (context.type !== 'client' || caller?.clientKind !== 'hub') return res.sendStatus(403);
    const op = operation.safeParse(req.body);
    if (!op.success) return res.sendStatus(400);
    let clients = await runtime.devicesForHub(caller.id);
    if (!clients) return res.sendStatus(403);
    const change = op.data;
    if (change.action !== 'list') {
      const target = clients.find(row => row.id === change.id);
      if (!target) return res.sendStatus(404);
      if (target.protected) return res.sendStatus(403);
      if (change.action === 'revoke') {
        const [removed] = await clientRevoker.revoke([target.id], 'revoked by paired hub', true);
        if (!removed) return res.sendStatus(404);
      } else if (target.agentsOff === undefined || !await runtime.setAgentsOff(target.id, change.agentsOff)) return res.sendStatus(400);
      clients = await runtime.devicesForHub(caller.id);
      if (!clients) return res.sendStatus(403);
    }
    return res.json(machineDeviceList.parse({ clients: clients.map(client => ({ ...client,
      label: client.authMethod === 'account-grant' && client.deviceName ? client.deviceName : client.label,
    })) }));
  }));
}

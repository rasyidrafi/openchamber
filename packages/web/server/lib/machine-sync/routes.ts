import { z } from 'zod';
import { areRemoteMachinesBlocked, isEnterpriseMode } from '../enterprise-mode.js';
import type { Application, ExpressFactory, Request, Response } from '../shared/http-contracts.js';
import type { createDelegation } from '../nodes/delegation.js';
import { createCoordinator } from './coordinator.js';
import { SyncError, syncCode, syncItem, syncScope, syncWrite, type Adapter, type Collection, type Scope, type Write, type Item } from './contract.js';
import type { JsonValue } from '../shared/json-values.js';
import { modelFields, providerFields } from './providers.js';
import { logoFields, logoSummary, visibilityFields } from './presentation.js';

const peerPath = '/api/openchamber/node/sync';
const hubPath = '/api/openchamber/nodes/sync';
const text = z.string().max(512).nullable();
const author = z.strictObject({ userName: text, userEmail: text });
const portable = {
  gitIdentities: author.extend({ name: text, color: text, icon: text }),
  gitDefault: z.strictObject({ profileId: text }), gitSystem: author,
  providers: providerFields, models: modelFields, visibility: visibilityFields, logos: logoSummary,
} satisfies Record<Collection, z.ZodType>;
const status = { conflict: 409, unavailable: 503, unsupported: 501, forbidden: 403, needsSetup: 422, invalid: 400 };
const peerError = z.object({ statusCode: z.number(), code: z.unknown().optional() });

type Dependencies = {
  local: Adapter;
  paired: (req: Request) => Promise<boolean>;
  fromHub: (req: Request) => Promise<boolean>;
  remote: ReturnType<typeof createDelegation>['callJson'];
};

function checkPolicy(scope: Scope, write: boolean) {
  if (areRemoteMachinesBlocked() || (write && (scope.collection === 'providers' || scope.collection === 'models') && isEnterpriseMode())) {
    throw new SyncError('forbidden');
  }
}

function checkedItem(scope: Scope, data: Item | JsonValue, logoId?: string) {
  const item = syncItem.safeParse(data);
  const schema = logoId === undefined ? portable[scope.collection] : logoFields;
  if (!item.success || (logoId !== undefined && item.data.id !== logoId) || !schema.safeParse(item.data.fields).success) throw new SyncError('invalid');
  return item.data;
}

function forMachine(machine: string, deps: Dependencies): Adapter {
  async function call(action: 'read' | 'write', body: Scope | Write | { logoId: string }) {
    try {
      return await deps.remote(machine, { method: 'POST', path: `${peerPath}/${action}`, body, timeoutMs: 15_000 });
    } catch (error) {
      const failure = peerError.safeParse(error).data;
      if (failure?.statusCode === 404 || failure?.statusCode === 501) throw new SyncError('unsupported');
      if (failure?.statusCode === 401 || failure?.statusCode === 403) throw new SyncError('forbidden');
      throw new SyncError(syncCode.safeParse(failure?.code).data ?? 'unavailable');
    }
  }
  return {
    async read(scope, logoId) {
      checkPolicy(scope, false);
      const items = machine === 'local' ? await deps.local.read(scope, logoId) : await call('read', logoId === undefined ? scope : { logoId });
      if (!Array.isArray(items) || (logoId !== undefined && items.length > 1)) throw new SyncError('unavailable');
      return items.map(item => checkedItem(scope, item, logoId));
    },
    async write(change) {
      checkPolicy(change.scope, true);
      const saved = machine === 'local' ? await deps.local.write(change) : await call('write', change);
      const item = checkedItem(change.scope, saved);
      if (item.id !== change.id) throw new SyncError('conflict');
      return item;
    },
  };
}

export function registerMachineSync(app: Application, express: ExpressFactory, deps: Dependencies) {
  const coordinator = createCoordinator(machine => forMachine(machine, deps));
  const local = forMachine('local', deps);
  type Reply = Item | Item[] | Awaited<ReturnType<typeof coordinator[keyof typeof coordinator]>>;
  const handle = (peer: boolean, run: (body: JsonValue) => Promise<Reply>) => async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (areRemoteMachinesBlocked()) return res.status(403).json({ code: 'enterprise_mode' });
      if (peer ? !await deps.paired(req) : await deps.fromHub(req)) throw new SyncError('forbidden');
      return res.json(await run(z.json().parse(req.body)));
    } catch (error) {
      const code = error instanceof SyncError ? error.code : error instanceof z.ZodError ? 'invalid' : 'unavailable';
      return res.status(status[code]).json({ error: code, code });
    }
  };
  for (const action of ['compare', 'preview', 'apply'] as const) {
    app.post(`${hubPath}/${action}`, express.json({ limit: '512kb' }), handle(false, coordinator[action]));
  }
  const readInput = z.union([syncScope, z.strictObject({ logoId: z.string().min(1).max(128) })]);
  app.post(`${peerPath}/read`, express.json({ limit: '4kb' }), handle(true, body => {
    const input = readInput.parse(body);
    return 'logoId' in input ? local.read({ collection: 'logos' }, input.logoId) : local.read(input);
  }));
  app.post(`${peerPath}/write`, express.json({ limit: '3mb' }), handle(true, body => local.write(syncWrite.parse(body))));
}

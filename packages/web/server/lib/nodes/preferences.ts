import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { writePrivateFileAtomic } from '../opencode/atomic-write.js';
import { areRemoteMachinesBlocked } from '../enterprise-mode.js';
import type { Application, ExpressFactory, Request, Response } from '../shared/http-contracts.js';
import type { UpdateSettingsFromDisk } from '../settings/settings-write-queue.js';
import { NODE_ID } from './registry.js';
import type { createDelegation } from './delegation.js';

const slots = z.number().int().min(1).max(64);
const root = z.string().trim().max(4096).refine(value => !value.includes('\0'));
const domain = z.string().trim().max(512);
const enabled = z.boolean();
const preferences = z.object({
  nodeAgentSlots: slots, nodeProjectsRoot: root, machinePreviewDomain: domain, autoIncludesLocal: enabled,
});
const change = z.discriminatedUnion('field', [
  z.strictObject({ field: z.literal('nodeAgentSlots'), expected: slots, value: slots }),
  z.strictObject({ field: z.literal('nodeProjectsRoot'), expected: root, value: root }),
  z.strictObject({ field: z.literal('machinePreviewDomain'), expected: domain, value: domain.refine(value => !value || (URL.canParse(value) && /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?\/?$/i.test(value))) }),
  z.strictObject({ field: z.literal('autoIncludesLocal'), expected: enabled, value: enabled }),
]);
const snapshot = preferences.partial();
const displayName = z.string().trim().min(1).max(80).regex(/^(?!.*\(hub\)$).+$/i);
const internal = '/api/openchamber/node/preferences';

export function machineNameStore(directory: string, hostname: () => string) {
  const file = path.join(directory, 'display-name.json');
  let name: string | undefined;
  if (fs.existsSync(file)) {
    try { name = displayName.parse(JSON.parse(fs.readFileSync(file, 'utf8'))); }
    catch { console.warn('Cannot read the machine display name. Using the hostname.'); }
  }
  return {
    read: () => name ?? hostname(),
    rename: (next: string) => {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      writePrivateFileAtomic(file, JSON.stringify(next));
      name = next;
    },
  };
}

export function registerMachinePreferences<Settings>(app: Application, parser: ExpressFactory, deps: {
  read: () => Promise<Settings>;
  update: UpdateSettingsFromDisk;
  defaultSlots: () => number;
  hostname: () => string;
  label: ReturnType<typeof machineNameStore>;
  version: string;
  busy: () => Promise<number>;
  paired: (request: Request) => Promise<boolean>;
  fromHub: (request: Request) => Promise<boolean>;
  remote: ReturnType<typeof createDelegation>['callJson'];
}) {
  const resolve = (input: z.infer<typeof snapshot>) => preferences.parse({
    nodeAgentSlots: deps.defaultSlots(), nodeProjectsRoot: '', machinePreviewDomain: '', autoIncludesLocal: true,
    ...input,
  });
  const handle = (peer: boolean) => async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (areRemoteMachinesBlocked() || (peer ? !await deps.paired(req) : await deps.fromHub(req))) {
        return res.status(403).json({ code: 'forbidden' });
      }
      const id = peer ? 'local' : req.params.id;
      if (!peer && id === 'local' && req.method === 'PATCH') {
        const { name } = z.strictObject({ name: displayName }).parse(req.body);
        deps.label.rename(name);
        return res.json({ name });
      }
      const patch = req.method === 'PUT' ? change.parse(req.body) : undefined;
      if (id !== 'local') {
        if (!id || !NODE_ID.test(id)) return res.status(400).json({ code: 'invalid_machine' });
        const result = await deps.remote(id, { method: patch ? 'PUT' : 'GET', path: internal, ...(patch && { body: patch }), timeoutMs: 10000 });
        return res.json(preferences.parse(result));
      }
      if (!patch) {
        const current = snapshot.parse(await deps.read());
        if (peer) return res.json(resolve(current));
        return res.json({ ...resolve(current), name: deps.label.read(), hostname: deps.hostname(), version: deps.version, busy: await deps.busy() });
      }
      const saved = await deps.update(current => {
        const actual = resolve(snapshot.parse(current))[patch.field];
        if (actual === patch.value) return current;
        if (actual !== patch.expected) throw new Error('changed');
        return { ...current, [patch.field]: patch.value };
      });
      return res.json(resolve(snapshot.parse(saved)));
    } catch (error) {
      const status = error instanceof z.ZodError ? 400 : error instanceof Error && error.message === 'changed' ? 409 : 502;
      return res.status(status).json({ code: 'preferences_unavailable' });
    }
  };
  app.patch('/api/openchamber/nodes/preferences/:id', parser.json({ limit: '1kb' }), (req, res) => {
    if (req.params.id !== 'local') return res.sendStatus(403);
    return handle(false)(req, res);
  });
  for (const peer of [true, false]) {
    const path = peer ? internal : '/api/openchamber/nodes/preferences/:id';
    app.get(path, handle(peer));
    app.put(path, parser.json({ limit: '32kb' }), handle(peer));
  }
}

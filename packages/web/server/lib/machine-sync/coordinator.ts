import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { isString, isRecord } from '../shared/guards.js';
import type { JsonValue } from '../shared/json-values.js';

import { machineId, SyncError, syncScope } from './contract.js';
import type { Adapter, Fields, Item, Scope, Write } from './contract.js';

const itemId = z.string().min(1).max(512).refine((id) => !id.includes('\0'));
const unique = (ids: string[]) => new Set(ids).size === ids.length;
const requestFields = {
  scope: syncScope,
  source: machineId,
  destinations: z.array(machineId).min(1).max(16),
  gitMappings: z.array(z.strictObject({ machine: machineId, sourceId: itemId, destinationId: itemId.nullable() })).max(2048).optional(),
};
const compareSchema = z.strictObject(requestFields);
const previewSchema = z.strictObject({
  ...requestFields,
  selection: z.array(z.strictObject({
    id: itemId,
    fields: z.array(itemId).min(1).max(64).refine(unique).optional(),
  })).min(1).max(2048).optional(),
});
const applySchema = z.strictObject({ token: z.uuid(), confirmedSystem: z.boolean().optional(), retryFailed: z.boolean().optional() });
type Request = z.infer<typeof compareSchema>;
type Selection = NonNullable<z.infer<typeof previewSchema>['selection']>;
type Failure = 'conflict' | 'unavailable' | 'unsupported' | 'forbidden' | 'needsSetup' | 'invalid';
type Snapshot = { machine: string } & ({ status: 'available'; items: Map<string, Item> } | { status: Failure });
type Change = {
  machine: string;
  id: string;
  sourceId?: string;
  action: Failure | 'create' | 'update' | 'unchanged' | 'keep';
  before: Fields | null;
  after: Fields | null;
};
type Result = { machine: string; id: string; sourceId: string; status: Failure | 'applied' };
type Pending = {
  machine: string;
  source: Item | null;
  profile?: { source: Item; destination: Item } | undefined;
  owner?: Item | undefined;
  write: Write;
};
type Plan = {
  expiresAt: number;
  busy: boolean;
  operations: { pending: Pending; result?: Result }[];
};

const PLAN_TTL = 5 * 60_000;
const MAX_PLANS = 32;
const MAX_PLAN_BYTES = 4 * 1024 * 1024;
const gitScope: Scope = { collection: 'gitIdentities' };
const providerScope: Scope = { collection: 'providers' };

function parse<T>(schema: z.ZodType<T>, input: JsonValue): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new SyncError('invalid');
  return result.data;
}

function failure(code: string): Failure {
  switch (code) {
    case 'conflict': case 'unavailable': case 'unsupported': case 'forbidden': case 'needsSetup': case 'invalid': return code;
    default: return 'unavailable';
  }
}

function validateTargets(request: Request) {
  const { source, destinations, scope, gitMappings = [] } = request;
  if (!unique([source, ...destinations])) throw new SyncError('invalid');
  if (gitMappings.length && scope.collection !== 'gitIdentities' && scope.collection !== 'gitDefault') throw new SyncError('invalid');
  const sources: string[] = [];
  const targets: string[] = [];
  for (const mapping of gitMappings) {
    if (!destinations.includes(mapping.machine) || (scope.collection === 'gitDefault' && mapping.destinationId === null)) {
      throw new SyncError('invalid');
    }
    sources.push(JSON.stringify([mapping.machine, mapping.sourceId]));
    if (mapping.destinationId !== null) targets.push(JSON.stringify([mapping.machine, mapping.destinationId]));
  }
  if (!unique(sources) || !unique(targets)) throw new SyncError('invalid');
}

function effectiveItem(scope: Scope, id: string, item: Item | null): Item | null {
  return item ?? (scope.collection === 'visibility' ? { id, fields: { hidden: false } } : null);
}

function safeFields(scope: Scope, item: Item | null): Fields | null {
  if (!item) return null;
  return scope.collection === 'logos' ? { present: true } : structuredClone(item.fields);
}

function safeItem(scope: Scope, item: Item) {
  const value = { id: item.id, fields: safeFields(scope, item) };
  return item.blocked ? { ...value, blocked: failure(item.blocked) } : value;
}

function comparisonCells(request: Request, id: string, snapshots: Snapshot[], getItem: (snapshot: Snapshot) => Item | undefined) {
  const { scope, source, gitMappings } = request;
  const groups: Fields[] = [];
  return snapshots.map((snapshot) => {
    const { machine } = snapshot;
    if (snapshot.status !== 'available') return { machine, status: 'unavailable' as const };
    const value = effectiveItem(scope, id, getItem(snapshot) ?? null);
    if (!value) return { machine, status: 'missing' as const };
    let comparable = value.fields;
    const profileId = value.fields.profileId;
    if (scope.collection === 'gitDefault' && isString(profileId) && profileId !== 'global') {
      const mapping = gitMappings?.find(link => link.machine === machine && link.destinationId === profileId);
      comparable = { machine: mapping ? source : machine, profileId: mapping?.sourceId ?? profileId };
    }
    const matched = groups.findIndex((fields) => isDeepStrictEqual(fields, comparable));
    const group = matched === -1 ? groups.push(comparable) - 1 : matched;
    return { machine, group, status: value.blocked ? 'blocked' as const : 'present' as const, item: safeItem(scope, value) };
  });
}

function compareRows(request: Request, snapshots: Snapshot[]) {
  const { scope, source, gitMappings = [] } = request;
  if (scope.collection !== 'gitIdentities') {
    const ids = new Set(snapshots.flatMap((snapshot) => snapshot.status === 'available' ? [...snapshot.items.keys()] : []));
    return [...ids].map((id) => ({ id, cells: comparisonCells(request, id, snapshots, (snapshot) => (
      snapshot.status === 'available' ? snapshot.items.get(id) : undefined
    )) }));
  }

  const rows = new Map<string, { id: string; items: Map<string, Item> }>();
  const links = new Map(gitMappings.flatMap(({ machine, sourceId, destinationId }) => (
    destinationId === null ? [] : [[`${machine}:${destinationId}`, sourceId] as const]
  )));
  for (const snapshot of snapshots) {
    if (snapshot.status !== 'available') continue;
    for (const item of snapshot.items.values()) {
      const sourceId = snapshot.machine === source ? item.id : links.get(`${snapshot.machine}:${item.id}`);
      const id = sourceId ?? `${snapshot.machine}:${item.id}`;
      const key = sourceId === undefined ? `unlinked:${id}` : `source:${id}`;
      const row = rows.get(key) ?? { id, items: new Map<string, Item>() };
      row.items.set(snapshot.machine, item);
      rows.set(key, row);
    }
  }
  return [...rows.values()].map(({ id, items }) => ({ id, cells: comparisonCells(request, id, snapshots, (snapshot) => items.get(snapshot.machine)) }));
}

function ownedFields(source: Fields, fields: string[] | undefined): Fields | null {
  if (!fields) return source;
  if (fields.some((field) => !Object.hasOwn(source, field))) return null;
  return Object.fromEntries(fields.map((field) => [field, source[field]]));
}

export function createCoordinator(resolve: (machine: string) => Adapter) {
  const plans = new Map<string, Plan>();

  async function read(machine: string, scope: Scope): Promise<Snapshot> {
    try {
      const items = await resolve(machine).read(scope);
      const indexed = new Map(items.map((item) => [item.id, structuredClone(item)]));
      if (indexed.size !== items.length) throw new SyncError('invalid');
      return { machine, status: 'available', items: indexed };
    } catch (error) {
      return { machine, status: error instanceof SyncError ? failure(error.code) : 'unavailable' };
    }
  }

  const readRequest = (request: Request, scope = request.scope) => Promise.all(
    [request.source, ...request.destinations].map((machine) => read(machine, scope)),
  );

  function remember(pending: Pending[]) {
    if (!pending.length) return { token: null, expiresAt: null };
    if (Buffer.byteLength(JSON.stringify(pending)) > MAX_PLAN_BYTES) throw new SyncError('invalid');
    const now = Date.now();
    for (const [token, plan] of plans) if (!plan.busy && plan.expiresAt <= now) plans.delete(token);
    if (plans.size >= MAX_PLANS) {
      const entry = [...plans].find(([, plan]) => !plan.busy);
      if (!entry) throw new SyncError('unavailable');
      plans.delete(entry[0]);
    }
    const token = randomUUID();
    const expiresAt = now + PLAN_TTL;
    plans.set(token, { expiresAt, busy: false, operations: pending.map((entry) => ({ pending: entry })) });
    return { token, expiresAt };
  }

  async function compare(input: JsonValue) {
    const request = parse(compareSchema, input);
    validateTargets(request);
    const snapshots = await readRequest(request);
    return { scope: request.scope, source: request.source, machines: summaries(snapshots), rows: compareRows(request, snapshots) };
  }

  async function preview(input: JsonValue) {
    const request = parse(previewSchema, input);
    validateTargets(request);
    if (request.selection && !unique(request.selection.map(({ id }) => id))) throw new SyncError('invalid');
    const { scope, source, gitMappings = [], selection } = request;
    const snapshots = await readRequest(request);
    const [origin, ...destinations] = snapshots;
    if (!origin) throw new SyncError('invalid');
    const profileId = origin.status === 'available' && scope.collection === 'gitDefault'
      ? origin.items.get('default')?.fields.profileId : null;
    const profiles = isString(profileId) && profileId !== 'global' ? await readRequest(request, gitScope) : [];
    const profilesByMachine = new Map(profiles.map((snapshot) => [snapshot.machine, snapshot]));
    const owners = scope.collection === 'models' && origin.status === 'available' && origin.items.size
      ? await Promise.all(destinations.filter((snapshot) => snapshot.status === 'available').map((snapshot) => read(snapshot.machine, providerScope)))
      : [];
    const ownersByMachine = new Map(owners.map((snapshot) => [snapshot.machine, snapshot]));
    const changes: Change[] = [];
    const pending: Pending[] = [];
    for (const destination of destinations) {
      const mappings = new Map(gitMappings.filter(({ machine }) => machine === destination.machine)
        .map(({ sourceId, destinationId }) => [sourceId, destinationId]));
      planDestination({ scope, origin, destination, selection, mappings, profilesByMachine, owner: ownersByMachine.get(destination.machine), changes, pending });
    }
    return { scope, source, machines: summaries(snapshots), changes, ...remember(pending) };
  }

  async function apply(input: JsonValue) {
    const { token, confirmedSystem, retryFailed } = parse(applySchema, input);
    const plan = plans.get(token);
    if (!plan || plan.expiresAt <= Date.now() || plan.busy) throw new SyncError('conflict');
    const started = plan.operations.some(({ result }) => result !== undefined);
    if (Boolean(retryFailed) !== started) throw new SyncError('conflict');
    const eligible = plan.operations.filter(({ result }) => !result || result.status === 'unavailable');
    if (!eligible.length) throw new SyncError('conflict');
    if (!confirmedSystem && eligible.some(({ pending }) => pending.write.scope.collection === 'gitSystem')) throw new SyncError('forbidden');

    plan.busy = true;
    try {
      const snapshots = new Map<string, Promise<Snapshot>>();
      const reread = (machine: string, scope: Scope) => {
        const key = JSON.stringify([machine, scope.collection, scope.providerId]);
        const existing = snapshots.get(key);
        if (existing) return existing;
        const snapshot = read(machine, scope);
        snapshots.set(key, snapshot);
        return snapshot;
      };
      const batches = new Map<string, typeof eligible>();
      for (const operation of eligible) {
        const { machine } = operation.pending;
        const batch = batches.get(machine) ?? [];
        batch.push(operation);
        batches.set(machine, batch);
      }
      for (const batch of batches.values()) {
        snapshots.clear();
        const validation = await Promise.all(batch.map(({ pending }) => check(pending, reread)));
        for (const [index, operation] of batch.entries()) {
          operation.result = await execute(operation.pending, validation[index], confirmedSystem);
        }
      }
      return {
        results: plan.operations.flatMap(({ result }) => result ? [result] : []),
        retryable: plan.operations.some(({ result }) => result?.status === 'unavailable'),
      };
    } finally {
      plan.busy = false;
      if (plan.operations.every(({ result }) => result && result.status !== 'unavailable')) plans.delete(token);
    }
  }

  async function check(pending: Pending, reread: typeof read): Promise<Failure | undefined> {
    const { machine, write, source, profile, owner } = pending;
    const { scope, sourceMachine, sourceId, id, before } = write;
    try {
      const [origin, destination] = await Promise.all([reread(sourceMachine, scope), reread(machine, scope)]);
      checkSnapshot(origin, sourceId, source);
      checkSnapshot(destination, id, before);
      if (profile) {
        const [originProfiles, targetProfiles] = await Promise.all([reread(sourceMachine, gitScope), reread(machine, gitScope)]);
        checkSnapshot(originProfiles, profile.source.id, profile.source);
        checkSnapshot(targetProfiles, profile.destination.id, profile.destination);
      }
      if (owner) checkSnapshot(await reread(machine, providerScope), owner.id, owner);
      return undefined;
    } catch (error) {
      return error instanceof SyncError ? failure(error.code) : 'unavailable';
    }
  }

  async function execute({ machine, write, source }: Pending, stale: Failure | undefined, confirmedSystem: boolean | undefined): Promise<Result> {
    const { scope, sourceId, id } = write;
    const result = { machine, id, sourceId };
    if (stale) return { ...result, status: stale };
    try {
      const change = structuredClone(write);
      if (scope.collection === 'gitSystem') change.confirmedSystem = confirmedSystem === true;
      if (scope.collection === 'logos' && change.fields.image) {
        if (isDeepStrictEqual(change.fields.image, write.before?.fields.image)) delete change.fields.image;
        else {
          const [item] = await resolve(write.sourceMachine).read(scope, sourceId);
          if (item?.blocked) throw new SyncError(failure(item.blocked));
          const image = z.object({ mime: z.string(), base64: z.string() }).safeParse(item?.fields.image).data;
          if (!image || item?.fields.icon !== source?.fields.icon || !isDeepStrictEqual(change.fields.image, {
            mime: image.mime, digest: createHash('sha256').update(image.base64, 'base64').digest('hex'),
          })) throw new SyncError('conflict');
          change.fields.image = image;
        }
      }
      const applied = await resolve(machine).write(change);
      return { ...result, id: applied.id, status: 'applied' };
    } catch (error) {
      return { ...result, status: error instanceof SyncError ? failure(error.code) : 'unavailable' };
    }
  }

  return { compare, preview, apply };
}

function summaries(snapshots: Snapshot[]) {
  return snapshots.map(({ machine, status }) => ({ machine, status }));
}

function checkSnapshot(snapshot: Snapshot, id: string, expected: Item | null) {
  if (snapshot.status !== 'available') throw new SyncError(snapshot.status);
  if (!isDeepStrictEqual(snapshot.items.get(id) ?? null, expected)) throw new SyncError('conflict');
}

function planDestination({ scope, origin, destination, selection, mappings, profilesByMachine, owner, changes, pending }: {
  scope: Scope;
  origin: Snapshot;
  destination: Snapshot;
  selection: Selection | undefined;
  mappings: Map<string, string | null>;
  profilesByMachine: Map<string, Snapshot>;
  owner: Snapshot | undefined;
  changes: Change[];
  pending: Pending[];
}) {
  const machine = destination.machine;
  if (destination.status !== 'available') {
    changes.push({ machine, id: '', action: destination.status, before: null, after: null });
    return;
  }
  if (origin.status !== 'available') {
    changes.push({ machine, id: '', action: origin.status, before: null, after: null });
    return;
  }
  const { collection } = scope;
  const ids = new Set(origin.items.keys());
  if (collection === 'visibility') for (const id of destination.items.keys()) ids.add(id);
  const selected: Selection = selection ?? [...ids].map((id) => ({ id }));
  const matched = new Set<string>();
  for (const { id: sourceId, fields } of selected) {
    const mapping = mappings.get(sourceId);
    const source = origin.items.get(sourceId) ?? null;
    const sourceValue = effectiveItem(scope, sourceId, source);
    const id = collection === 'gitIdentities' ? mapping ?? sourceId : sourceId;
    const before = collection === 'gitIdentities' && !isString(mapping) ? null : destination.items.get(id) ?? null;
    if (before) matched.add(id);
    const beforeFields = safeFields(scope, effectiveItem(scope, id, before));
    const base = { machine, id, sourceId, before: beforeFields, after: beforeFields };
    const blocked = [source?.blocked, before?.blocked].find((code) => code && !(collection === 'gitIdentities' && before && code === 'needsSetup'));
    if (blocked) {
      changes.push({ ...base, action: failure(blocked) });
      continue;
    }
    if (!sourceValue || (collection === 'gitIdentities' && (mapping === undefined || (mapping !== null && !before)))) {
      changes.push({ ...base, action: 'conflict' });
      continue;
    }
    const chosen = ownedFields(sourceValue.fields, fields);
    if (collection === 'providers' && (!before || (chosen && ['package', 'baseURL'].some((key) => (
      Object.hasOwn(chosen, key) && !isDeepStrictEqual(chosen[key], before.fields[key])
    ))))) {
      changes.push({ ...base, action: 'needsSetup' });
      continue;
    }
    const target = scope.providerId && owner?.status === 'available' ? owner.items.get(scope.providerId) : undefined;
    if (collection === 'models' && owner) {
      if (owner.status !== 'available' || !target || target.blocked) {
        changes.push({ ...base, action: owner.status !== 'available' ? owner.status : target?.blocked ? failure(target.blocked) : 'needsSetup' });
        continue;
      }
    }
    if (!chosen || (fields && !before && collection !== 'visibility')) {
      changes.push({ ...base, action: 'invalid' });
      continue;
    }
    const merged = { ...before?.fields, ...chosen };
    if (collection === 'models' && isRecord(before?.fields.limit) && isRecord(chosen.limit)) {
      merged.limit = { ...before.fields.limit, ...chosen.limit };
    }
    if (collection === 'gitSystem' && (!merged.userName || !merged.userEmail)) {
      changes.push({ ...base, action: 'needsSetup' });
      continue;
    }
    if (collection === 'models' && merged.type !== undefined && merged.type !== (before?.fields.type ?? 'chat')) {
      changes.push({ ...base, action: 'needsSetup' });
      continue;
    }
    let profile: Pending['profile'];
    if (collection === 'gitDefault' && isString(merged.profileId) && merged.profileId !== 'global') {
      const target = mappings.get(merged.profileId);
      const originProfiles = profilesByMachine.get(origin.machine);
      const targetProfiles = profilesByMachine.get(machine);
      const sourceProfile = originProfiles?.status === 'available' ? originProfiles.items.get(merged.profileId) : undefined;
      const targetProfile = isString(target) && targetProfiles?.status === 'available' ? targetProfiles.items.get(target) : undefined;
      if (!sourceProfile || !targetProfile) {
        const unread = [originProfiles, targetProfiles].find((snapshot) => snapshot && snapshot.status !== 'available');
        changes.push({ ...base, action: unread && unread.status !== 'available' ? unread.status : 'needsSetup' });
        continue;
      }
      profile = { source: sourceProfile, destination: targetProfile };
      merged.profileId = targetProfile.id;
    }
    const effectiveBefore = effectiveItem(scope, id, before);
    if (effectiveBefore && isDeepStrictEqual(effectiveBefore.fields, merged)) {
      changes.push({ ...base, action: 'unchanged' });
      continue;
    }
    const writeId = collection === 'gitIdentities' && mapping === null ? randomUUID() : id;
    pending.push({ machine, source, profile, owner: target, write: { scope, id: writeId, fields: merged, before, sourceId, sourceMachine: origin.machine } });
    changes.push({
      ...base,
      id: writeId,
      action: before || collection === 'visibility' ? 'update' : 'create',
      after: safeFields(scope, { id: writeId, fields: merged }),
    });
  }
  for (const item of destination.items.values()) {
    if (matched.has(item.id)) continue;
    const fields = safeFields(scope, item);
    changes.push({ machine, id: item.id, action: 'keep', before: fields, after: fields });
  }
}

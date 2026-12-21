import { z } from 'zod';
import { runtimeFetch } from '@/lib/runtime-fetch';

const nodesPath = '/api/openchamber/nodes';
const routeKind = z.enum(['direct', 'ssh', 'relay']);
const slots = z.object({
  total: z.number().int().positive(),
  busy: z.number().int().nonnegative(),
  free: z.number().int().nonnegative(),
});
const satelliteProject = z.object({
  identity: z.string(),
  files: z.array(z.string()),
  state: z.enum(['cloning', 'ready', 'needs_sign_in', 'failed', 'unknown', 'sending_files', 'files_refused', 'removing']),
  directory: z.string().nullable(),
  fetchedAt: z.string().nullable(),
  error: z.string().nullable(),
  refusedFiles: z.array(z.object({ path: z.string(), reason: z.string(), code: z.literal('insecure_route').optional() })).optional(),
  keptFiles: z.array(z.string()).optional(),
});
const machine = z.object({
  id: z.string(),
  linked: z.boolean().default(true),
  removal: z.literal('pending').nullable().default(null),
  name: z.string(),
  serverId: z.string(),
  source: z.string(),
  routes: z.array(z.object({ kind: routeKind, label: z.string(), url: z.string().nullable().optional() })),
  auto: z.boolean(),
  agents: z.boolean().default(true),
  hasChatPermissions: z.boolean().optional(),
  addedAt: z.string(),
  lastSeenAt: z.string().nullable(),
  last: z.object({ version: z.string(), platform: z.string(), capabilities: z.array(z.string()) }).nullable(),
  reach: z.enum(['checking', 'online', 'unreachable', 'needs_update', 'refused']),
  route: routeKind.nullable(),
  error: z.string().nullable(),
  errorCode: z.string().nullable().default(null),
  slots: slots.nullable(),
  projects: z.array(z.object({
    directory: z.string(),
    name: z.string(),
    identity: z.string().nullable(),
    defaultBranch: z.string().nullable(),
    worktrees: z.array(z.object({ directory: z.string(), branch: z.string().nullable() })),
  })).nullable(),
  satellite: z.array(satelliteProject).default([]),
  checkedAt: z.string().nullable(),
});
const serverError = z.object({ error: z.string(), code: z.string().optional() });

export type Machine = z.infer<typeof machine>;
export type SatelliteProject = z.infer<typeof satelliteProject>;
export type AddMachineRequest =
  | { method: 'pairing'; link: string }
  | { method: 'password'; url: string; password?: string }
  | { method: 'ssh'; destination: string; port: number; command?: string; install?: boolean };

export class MachineRequestError extends Error {
  constructor(message: string, readonly code?: string, readonly status?: number) {
    super(message);
  }
}

async function request<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  const response = await runtimeFetch(path, {
    ...init,
    headers: init?.body == null
      ? { Accept: 'application/json' }
      : { Accept: 'application/json', 'Content-Type': 'application/json' },
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsed = serverError.safeParse(payload);
    if (parsed.success) throw new MachineRequestError(parsed.data.error, parsed.data.code, response.status);
    throw new MachineRequestError(`Machine request failed (${response.status})`, undefined, response.status);
  }
  return schema.parse(payload);
}

const machinePath = (id: string) => `${nodesPath}/${encodeURIComponent(id)}`;

const deviceAccess = z.object({ clients: z.array(z.object({
  id: z.string(), label: z.string(), createdAt: z.string(), clientKind: z.string().nullable(), authMethod: z.string().nullable(),
  issuedBy: z.string().nullish(), agentsOff: z.boolean().optional(), protected: z.boolean(), current: z.boolean(),
}).transform(client => ({ ...client, lastUsedAt: null, revokedAt: null }))).refine(rows => rows.some(row => row.current && row.protected)) });

export function machineDevices(id: string, operation: { action: 'list' } | { action: 'agents'; id: string; agentsOff: boolean } | { action: 'revoke'; id: string }, signal?: AbortSignal) {
  return request(`${machinePath(id)}/device-access`, deviceAccess, { method: 'POST', body: JSON.stringify(operation), signal });
}

export async function listMachines(signal: AbortSignal): Promise<Machine[]> {
  const result = await request(nodesPath, z.object({ nodes: z.array(machine) }), { signal });
  return result.nodes;
}

export function addMachine(input: AddMachineRequest) {
  return request(nodesPath, z.object({ node: machine, updated: z.boolean() }), {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateMachine(id: string, input: { name: string } | { slots: number }) {
  return request(machinePath(id), z.object({ ok: z.literal(true) }), {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function retryMachine(id: string) {
  return request(`${machinePath(id)}/retry`, z.object({ node: machine }), { method: 'POST' });
}

export function removeMachine(id: string) {
  return request(machinePath(id), z.object({ removed: z.literal(true), revoked: z.boolean() }), { method: 'DELETE' });
}

export function readThisMachine(signal: AbortSignal) {
  return request('/api/openchamber/node/status', z.object({ name: z.string().optional(), slots }), { signal });
}

const preferences = z.object({
  nodeAgentSlots: z.number().int().min(1).max(64), nodeProjectsRoot: z.string(),
  machinePreviewDomain: z.string(),
});
const hub = preferences.extend({ name: z.string().min(1), hostname: z.string(), version: z.string(), busy: z.number() });
export type MachinePreferences = z.infer<typeof preferences>;
export type Hub = z.infer<typeof hub>;
const preferencePath = (id: string) => `${nodesPath}/preferences/${encodeURIComponent(id)}`;
export const readHub = (signal?: AbortSignal) => request(preferencePath('local'), hub, { signal });
export const renameHub = (name: string) => request(preferencePath('local'), z.object({ name: z.string() }), {
  method: 'PATCH', body: JSON.stringify({ name }),
});
export const readPreferences = (id: string, signal: AbortSignal) => request(preferencePath(id), preferences, { signal });
export const savePreference = (id: string, field: keyof MachinePreferences, expected: string | number | boolean, value: string | number | boolean) =>
  request(preferencePath(id), preferences, { method: 'PUT', body: JSON.stringify({ field, expected, value }) });

const autoChoice = z.object({
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('local') }),
    z.object({ kind: z.literal('node'), nodeId: z.string(), name: z.string() }),
  ]).nullable(),
  directory: z.string().nullable().optional(),
  passed: z.array(z.object({ name: z.string(), reason: z.string() })),
});

export function chooseAutoTarget(directory: string, model: string | null, signal?: AbortSignal) {
  return request(`${nodesPath}/auto`, autoChoice, { method: 'POST', body: JSON.stringify({ directory, model }), signal });
}

const satelliteAnswer = z.object({ satellite: z.array(satelliteProject) });

export function bindSatelliteProject(id: string, input: { directory: string; files: string[] }) {
  return request(`${machinePath(id)}/satellite`, satelliteAnswer, { method: 'PUT', body: JSON.stringify(input) });
}

export function unbindSatelliteProject(id: string, identity: string) {
  return request(`${machinePath(id)}/satellite?identity=${encodeURIComponent(identity)}`, satelliteAnswer, { method: 'DELETE' });
}


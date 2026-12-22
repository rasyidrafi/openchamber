import { z } from 'zod';
import { runtimeFetch } from './runtime-fetch';
import { captureRuntimeInstance } from './runtime-switch';
import { createProjectIdFromPath, projectLabelFromPath, projectPathFromId } from './projectId';
import { locationOf, nodeDirectoryKey } from './locations/location';
import type { ProjectEntry } from './api/types';
import { FilesystemError, parseFilesystemErrorReason } from './api/files-errors';

const row = z.object({
  id: z.string(), path: z.string().min(1), membershipVersion: z.number().int().nonnegative(),
  label: z.string().optional(), icon: z.string().nullish(), color: z.string().nullish(), iconBackground: z.string().nullish(),
  iconImage: z.object({ mime: z.string(), updatedAt: z.number(), source: z.enum(['auto', 'custom']) }).nullish(),
  defaultAgent: z.string().optional(), defaultModel: z.string().optional(), defaultVariant: z.string().optional(),
});
const snapshot = z.object({ home: z.string().min(1), projects: z.array(row), revision: z.number().int().nonnegative(), added: z.array(z.string()).optional() });
export type MachineProjects = z.infer<typeof snapshot>;

const listing = z.object({ entries: z.array(z.object({ name: z.string(), path: z.string(), isDirectory: z.boolean() })) });
export async function listMachineDirectory(directory: string, path: string) {
  const response = await runtimeFetch('/api/fs/list', { directory, query: { path }, isCurrentVisit: captureRuntimeInstance() });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new FilesystemError('Directory unavailable', { reason: parseFilesystemErrorReason(error?.reason), status: response.status });
  }
  return listing.parse(await response.json()).entries;
}

export function projectRoute(id: string) {
  const location = locationOf(projectPathFromId(id));
  return location.kind === 'node' ? { id: createProjectIdFromPath(location.path), directory: location.directory } : { id, directory: null };
}

export function keyedProject(machine: string, entry: ProjectEntry): ProjectEntry {
  const path = nodeDirectoryKey(machine, entry.path);
  const label = entry.label?.trim() || projectLabelFromPath(entry.path);
  return { ...entry, id: createProjectIdFromPath(path), path, label };
}

type Change = { action: 'add'; paths: string[]; create: boolean; revision: number }
  | { action: 'close'; id: string; version: number }
  | { action: 'update'; id: string; version: number; patch: Record<string, string | null> };

export async function machineProjects(machine: string, change?: Change) {
  if (!/^[0-9a-f]{12}$/.test(machine)) throw new Error('Invalid machine');
  const current = captureRuntimeInstance();
  const response = await runtimeFetch('/api/machine-projects', {
    directory: `/nodes/${machine}@settings`, isCurrentVisit: current, cache: 'no-store',
    ...(change && { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) }),
  });
  if (!response.ok) throw new Error(`Project request failed (${response.status})`);
  const data = snapshot.parse(await response.json());
  if (!current() || data.projects.some(item => item.id !== createProjectIdFromPath(item.path))) throw new Error('Project target changed');
  return data;
}

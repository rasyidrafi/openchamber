import { mkdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, normalize } from 'node:path';
import { z } from 'zod';
import { createProjectIdFromPath } from '../projects/project-id.js';
import type { Application } from '../shared/http-contracts.js';
import type { SettingsDocument } from './settings-helpers.js';
import { readProjectRemovalVersions } from './settings-projects.js';
import type { createSettingsRuntime } from './settings-runtime.js';

const route = '/api/machine-projects';
const text = z.string().max(4096).nullish();
const identity = z.strictObject({ label: text, icon: text, iconBackground: text, color: text, defaultAgent: text, defaultModel: text, defaultVariant: text });
const project = identity.strip().extend({
  id: z.string().min(1), path: z.string().min(1), labelSource: z.enum(['auto', 'manual']).optional(),
  iconImage: z.object({ mime: z.string(), updatedAt: z.number(), source: z.enum(['custom', 'auto']) }).nullish(),
  addedAt: z.number().optional(), lastOpenedAt: z.number().optional(), sidebarCollapsed: z.boolean().optional(),
  membershipVersion: z.number().optional(),
});
const version = z.number().int().nonnegative();
const entry = { id: z.string().min(1).max(4096), version };
const change = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('add'), paths: z.array(z.string().min(1).max(4096)).min(1).max(256), create: z.boolean(), revision: version }),
  z.strictObject({ action: z.literal('update'), ...entry, patch: identity }),
  z.strictObject({ action: z.literal('close'), ...entry }),
]);

function snapshot(settings: SettingsDocument) {
  const versions = readProjectRemovalVersions(settings.projectRemovalVersions);
  const projects = z.array(project).parse(settings.projects ?? []).map(item => ({
    ...item, membershipVersion: versions[createProjectIdFromPath(item.path)] ?? item.membershipVersion ?? 0,
  }));
  return { projects, home: homedir(), revision: version.parse(settings.projectMembershipRevision ?? Math.max(0, ...Object.values(versions))) };
}

class Conflict extends Error {}
const reserved = (path: string) => /^\/(?:nodes|spaces)(?:\/|$)/.test(normalize(path).replaceAll('\\', '/'));

export function registerMachineProjects(app: Application, storage: Pick<ReturnType<typeof createSettingsRuntime>, 'readSettingsFromDiskMigrated' | 'persistResolvedSettings'>) {
  app.get(route, async (_req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      return res.json(snapshot(await storage.readSettingsFromDiskMigrated()));
    } catch { return res.sendStatus(500); }
  });
  app.put(route, async (req, res) => {
    const input = change.safeParse(req.body);
    if (!input.success) return res.sendStatus(400);
    const operation = input.data;
    try {
      const additions = new Map<string, string>();
      if (operation.action === 'add') {
        if (operation.create && operation.paths.length !== 1) return res.sendStatus(400);
        for (const path of operation.paths) {
          if (!isAbsolute(path) || reserved(path)) return res.sendStatus(400);
          if (operation.create) await mkdir(path, { recursive: true });
          const canonical = (await realpath(path)).replaceAll('\\', '/');
          if (reserved(canonical) || !(await stat(canonical)).isDirectory()) return res.sendStatus(400);
          additions.set(createProjectIdFromPath(canonical), canonical);
        }
      }
      const result = await storage.persistResolvedSettings(current => {
        const { projects, revision } = snapshot(current);
        if (operation.action === 'add') {
          if (revision !== operation.revision) throw new Conflict();
          const added = [...additions].filter(([id]) => !projects.some(item => item.id === id));
          return { projects: added.map(([id, path]) => ({ id, path, label: basename(path), labelSource: 'auto', addedAt: Date.now() })),
            projectAdditions: Object.fromEntries(added.map(([id]) => [id, revision])) };
        }
        const item = projects.find(item => item.id === operation.id);
        if (!item || item.membershipVersion !== operation.version) throw new Conflict();
        if (operation.action === 'close') return { projectRemovals: { [item.id]: item.membershipVersion } };
        return { projects: [{ ...item, ...operation.patch, labelSource: operation.patch.label ? 'manual' : item.labelSource }] };
      });
      const saved = snapshot(result);
      if ([...additions.keys()].some(id => !saved.projects.some(item => item.id === id))) return res.sendStatus(409);
      return res.json({ ...saved, added: [...additions.keys()] });
    } catch (error) {
      return res.sendStatus(error instanceof Conflict ? 409 : 500);
    }
  });
}

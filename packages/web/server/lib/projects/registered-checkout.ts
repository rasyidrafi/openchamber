import path from 'node:path';
import { z } from 'zod';
import type { createProjectDirectoryRuntime, ProjectDirectoryRequest } from './project-directory-runtime.js';

type RegisteredProject = { id: string; path: string };
type Resolver = ReturnType<typeof createProjectDirectoryRuntime>['resolveOptionalProjectDirectory'];

export type ResolveRegisteredCheckout = (request: ProjectDirectoryRequest) => Promise<{
  project: RegisteredProject;
  directory: string;
} | null>;

export const namesCheckout = (req: ProjectDirectoryRequest) => req.query?.directory !== undefined
  || req.query?.projectId !== undefined || req.get?.('x-opencode-directory') != null;

const checkoutSelectorSchema = z.object({
  projectId: z.string().min(1).optional(),
  queryPath: z.string().refine(path.isAbsolute).optional(),
  headerPath: z.string().nullish(),
});

export function createRegisteredCheckoutResolver(resolveDirectory: Resolver, listProjects: () => Promise<readonly RegisteredProject[]>): ResolveRegisteredCheckout {
  return async (req) => {
    if (req.query?.machineOnly !== undefined) return null;
    const selector = checkoutSelectorSchema.safeParse({
      projectId: req.query?.projectId,
      queryPath: req.query?.directory,
      headerPath: req.get?.('x-opencode-directory'),
    });
    if (!selector.success) return null;
    const { projectId, queryPath, headerPath: rawHeader } = selector.data;
    let headerPath = rawHeader ?? null;
    if (headerPath && req.get?.('x-opencode-directory-encoding') === 'uri') {
      try { headerPath = decodeURIComponent(headerPath); } catch { return null; }
    }
    if (headerPath !== null && !path.isAbsolute(headerPath)) return null;
    if (headerPath && queryPath && path.resolve(headerPath) !== path.resolve(queryPath)) return null;
    const requested = headerPath || queryPath;
    if (!requested) return null;
    const resolved = await resolveDirectory(req);
    if (!resolved.directory || resolved.error || resolved.requestedDirectory !== path.resolve(requested)) return null;
    const projects = await listProjects();
    const matches = projects.filter((project) => path.resolve(project.path) === resolved.requestedDirectory);
    const [project] = matches;
    if (matches.length !== 1 || !project || (projectId !== undefined && project.id !== projectId)
      || projects.filter((entry) => entry.id === project.id).length !== 1) return null;
    return { project, directory: resolved.directory };
  };
}

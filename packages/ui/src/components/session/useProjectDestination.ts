import React from 'react';
import { RemoteProjects, notifyProjectsAdded } from '@/hooks/useRemoteProjects';
import { keyedProject, machineProjects } from '@/lib/machineProjects';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { opencodeClient } from '@/lib/opencode/client';

export async function resolveFreshFilesystemHome(): Promise<string | null> {
  try {
    const response = await runtimeFetch('/api/fs/home', { headers: { Accept: 'application/json' } });
    if (response.ok) {
      const data = await response.json();
      if (typeof data?.home === 'string' && data.home.trim()) return data.home.trim().replace(/\\/g, '/');
    }
  } catch {
    // Fall back to the client helper below.
  }
  return opencodeClient.getFilesystemHome().catch(() => null);
}

export function useProjectDestination() {
  const remote = React.useContext(RemoteProjects);
  const directory = remote ? `/nodes/${remote.machine}@settings` : undefined;
  const localHome = useDirectoryStore((s) => s.homeDirectory);
  const localProjects = useProjectsStore((s) => s.projects);
  const homeDirectory = remote?.data?.home.replaceAll('\\', '/') ?? localHome;
  const projects = remote?.data?.projects ?? localProjects;
  const addLocal = useProjectsStore((s) => s.addProject);
  const addLocalBatch = useProjectsStore((s) => s.addProjects);
  const register = React.useCallback(async (paths: string[], create: boolean) => {
    if (!remote?.data || !remote.current()) return [];
    const saved = await machineProjects(remote.machine, { action: 'add', paths, create, revision: remote.data.revision });
    notifyProjectsAdded(remote.machine, saved);
    return saved.projects.filter(item => saved.added?.includes(item.id)).map(item => keyedProject(remote.machine, item));
  }, [remote]);
  const addProject = React.useCallback(async (path: string, create = false) => remote ? (await register([path], create))[0] : addLocal(path), [remote, register, addLocal]);
  const addProjects = React.useCallback((paths: string[]) => remote ? register(paths, false) : addLocalBatch(paths), [remote, register, addLocalBatch]);
  return { remote, directory, homeDirectory, projects, addProject, addProjects };
}

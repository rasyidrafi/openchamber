import React from 'react';
import { ensureChatsRootDirectory } from '@/lib/chatDirectories';
import { opencodeClient } from '@/lib/opencode/client';
import { normalizePath } from '@/lib/pathNormalization';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { RemoteProjects } from '@/hooks/useRemoteProjects';
import { openCodeProjectCandidates, type OpenCodeProject } from './openCodeProjectCandidates';

const NONE: OpenCodeProject[] = [];

export function useOpenCodeProjects(enabled: boolean, runtimeKey: string): OpenCodeProject[] {
  const [loaded, setLoaded] = React.useState<{ runtimeKey: string; projects: OpenCodeProject[] } | null>(null);
  const hasServerSnapshot = useProjectsStore((state) => state.hasServerSnapshot);
  const remote = React.useContext(RemoteProjects);

  React.useEffect(() => {
    if (!enabled || (!remote && !hasServerSnapshot)) return;
    let cancelled = false;
    const load = async () => {
      if (!remote) await ensureChatsRootDirectory();
      const directory = remote ? `/nodes/${remote.machine}@settings` : undefined;
      const projects = await opencodeClient.listProjects(directory);
      if (cancelled) return;
      const configured = new Set((remote?.data?.projects ?? useProjectsStore.getState().projects).flatMap((project) => normalizePath(project.path) ?? []));
      const candidates = openCodeProjectCandidates(projects, configured);
      if (remote) {
        const paths = await opencodeClient.getDirectoryRealPaths(candidates.map(item => item.path), directory);
        if (!cancelled) setLoaded({ runtimeKey, projects: candidates.filter(item => paths.has(item.path)) });
        return;
      }
      const available = await Promise.all(candidates.map(async (candidate) =>
        await opencodeClient.getDirectoryAvailability(candidate.path) === 'available' ? candidate : null));
      if (!cancelled) setLoaded({ runtimeKey, projects: available.filter((candidate) => candidate !== null) });
    };
    void load().catch(() => {});
    return () => {
      cancelled = true;
      setLoaded(null);
    };
  }, [enabled, hasServerSnapshot, runtimeKey, remote]);

  return loaded?.runtimeKey === runtimeKey ? loaded.projects : NONE;
}

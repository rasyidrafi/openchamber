import React from 'react';
import { retryMachine } from '@/lib/locations/nodes-api';
import { useNodesStore } from '@/lib/locations/nodes-store';
import { fetchProjectIdentity } from '@/lib/projectIdentityApi';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import { libraryTargetKey, resolveLibraryTargets, type LibraryBulkProps, type LibraryProject, type LibraryTarget } from '@/lib/settings/library-target';
import { refreshRecentGlobalSessions } from '@/stores/useGlobalSessionsStore';
import { useProjectsStore } from '@/stores/useProjectsStore';

export const LibraryPageTargets = React.createContext<(Omit<LibraryBulkProps, 'setDirty'> & { setFieldDirty: (field: string, dirty: boolean) => void }) | null>(null);

export function useLibraryBulkScope({ projectPath, projectId, dirty, localLabel }: {
  projectPath: string | null;
  projectId: string | null;
  dirty: boolean;
  localLabel: string;
}) {
  const [project, setProject] = React.useState<LibraryProject | null>(null);
  const [revision, refreshIdentity] = React.useReducer((value: number) => value + 1, 0);
  const nodes = useNodesStore((state) => state.nodes);
  const reported = useNodesStore((state) => state.reportedCheckouts);
  const loaded = useNodesStore((state) => state.loaded);

  React.useEffect(() => {
    if (!projectPath || !projectId) return;
    let active = true;
    const runtimeActive = captureRuntimeInstance();
    void fetchProjectIdentity(projectPath).then(({ identity }) => {
      if (active && runtimeActive()) setProject({ path: projectPath, id: projectId, repository: identity?.kind === 'git' ? { url: identity.remote.url, prefix: identity.subpath } : null });
    }, () => {
      if (active && runtimeActive()) setProject({ path: projectPath, id: projectId, repository: null });
    });
    return () => { active = false; };
  }, [projectPath, projectId, revision]);

  const missingProject = !!projectPath && (!projectId || project?.id !== projectId || project.path !== projectPath || !project.repository);
  const resolution = resolveLibraryTargets({ label: localLabel, project, nodes, reported });
  const hasMachines = loaded && nodes.size > 0;
  const ready = !missingProject && hasMachines && resolution.problems.length === 0;
  const key = ready ? libraryTargetKey(resolution.targets) : null;
  const [snapshot, setSnapshot] = React.useState<{ key: string; targets: readonly LibraryTarget[] } | null>(null);
  if (key && (!snapshot || (!dirty && snapshot.key !== key) || (snapshot.key === key &&
    snapshot.targets.some((target, index) => target.label !== resolution.targets[index].label)))) {
    setSnapshot({ key, targets: resolution.targets });
  }
  const changed = ready && snapshot !== null && snapshot.key !== key;
  const expectedKey = snapshot?.key;

  const assertCurrent = React.useMemo(() => {
    const runtimeActive = captureRuntimeInstance();
    return () => {
      const current = useNodesStore.getState();
      const currentProject = projectPath ? useProjectsStore.getState().projects.find((item) => item.path === projectPath) : null;
      if (!runtimeActive() || !expectedKey || !current.loaded || !current.nodes.size ||
        (projectPath && (!project?.repository || project.path !== projectPath || currentProject?.id !== project.id))) throw new Error('Library targets changed.');
      const result = resolveLibraryTargets({ label: '', project, nodes: current.nodes, reported: current.reportedCheckouts });
      if (result.problems.length || expectedKey !== libraryTargetKey(result.targets)) throw new Error('Library targets changed.');
    };
  }, [expectedKey, project, projectPath]);

  const retry = () => {
    refreshIdentity();
    void Promise.allSettled(resolution.problems.map(({ machine }) => retryMachine(machine))).then(() => refreshRecentGlobalSessions());
  };

  return { snapshot, blocked: !ready || changed, missingProject, showUnknown: !hasMachines || changed, problems: resolution.problems, retry, assertCurrent };
}

export function useLibraryBulkEditorGuard(setDirty: (dirty: boolean) => void, assertCurrent: () => void) {
  const mounted = React.useRef(false);
  React.useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; setDirty(false); };
  }, [setDirty]);

  const assertMounted = React.useCallback(() => {
    if (!mounted.current) throw new Error('Library editor closed.');
    assertCurrent();
  }, [assertCurrent]);
  const setMountedDirty = React.useCallback((dirty: boolean) => {
    if (mounted.current) setDirty(dirty);
  }, [setDirty]);
  return { setDirty: setMountedDirty, assertCurrent: assertMounted };
}

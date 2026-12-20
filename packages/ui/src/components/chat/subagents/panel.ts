import React from 'react';
import { useShallow } from 'zustand/react/shallow';

import { isLeadSession } from '@/lib/sessionLead';
import { isSubagentPanelMember } from '@/lib/sessionWorkflowMetadata';
import type { WorkflowRun } from '@/lib/workflows/model';
import { useWorkflowRunsStore } from '@/lib/workflows/store';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useUIStore } from '@/stores/useUIStore';
import type { ChildStoreManager } from '@/sync/child-store';
import { collectSessionAndAncestorIds, hasActiveSubagent, useGlobalSessionStatusStore } from '@/sync/global-session-status';
import { subscribeChildLinks } from '@/sync/session-children-window';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSyncRuntime } from '@/sync/sync-context';
import type { State } from '@/sync/types';

export const openSubagentsPanel = (directory: string): void => {
  useUIStore.getState().openContextPanelTab(directory, { mode: 'subagents' });
};

const workflowAgentIdsOf = (runs: readonly WorkflowRun[]): ReadonlySet<string> => (
  new Set(runs.flatMap((run) => run.agents.flatMap((agent) => (agent.sessionId ? [agent.sessionId] : []))))
);

const hasLiveSubagent = (
  childStores: ChildStoreManager,
  sessionId: string | null,
  workflowAgentIds: ReadonlySet<string>,
): boolean => {
  if (!sessionId) return false;
  for (const store of childStores.children.values()) {
    if (store.getState().session.some((candidate) => (candidate.id === sessionId && isLeadSession(candidate)) || isSubagentPanelMember(candidate, sessionId, workflowAgentIds))) {
      return true;
    }
  }
  return false;
};

const hasListedSubagent = (
  state: ReturnType<typeof useGlobalSessionsStore.getState>,
  sessionId: string | null,
  workflowAgentIds: ReadonlySet<string>,
): boolean => {
  if (!sessionId) return false;
  if (isLeadSession(state.entityById.get(sessionId))) return true;
  const childIds = state.structure.activeChildrenByParentId.get(sessionId);
  if (!childIds) return false;
  for (const id of childIds) {
    const child = state.entityById.get(id);
    if (child && isSubagentPanelMember(child, sessionId, workflowAgentIds)) return true;
  }
  return false;
};

const EMPTY_RUNS: readonly WorkflowRun[] = [];
const NOOP_UNSUBSCRIBE = () => undefined;

const subscribeActiveChildren = (notify: () => void) => {
  const status = useGlobalSessionStatusStore.subscribe((next, prev) => {
    if (next.statusById !== prev.statusById) notify();
  });
  const sessions = useGlobalSessionsStore.subscribe((next, prev) => {
    if (next.structure !== prev.structure) notify();
  });
  const links = subscribeChildLinks(notify);
  return () => { status(); sessions(); links(); };
};

export const useActiveSubagents = (sessionId: string | null): ReadonlyMap<string, string> => {
  const select = useShallow((state: ReturnType<typeof useGlobalSessionStatusStore.getState>) => {
    const active = new Map<string, string>();
    if (!sessionId) return active;
    for (const id of state.activeSessionIds) {
      if (id !== sessionId && collectSessionAndAncestorIds(id).includes(sessionId)) {
        active.set(id, state.statusById.get(id)?.directory ?? '');
      }
    }
    return active;
  });
  const snapshot = () => select(useGlobalSessionStatusStore.getState());
  return React.useSyncExternalStore(subscribeActiveChildren, snapshot, snapshot);
};

export const useSubagentsSurfaceShown = (): boolean => {
  const sessionId = useSessionUIStore((state) => state.currentSessionId);
  const workflowRuns = useWorkflowRunsStore((state) => (sessionId ? state.bySession[sessionId]?.runs : undefined) ?? EMPTY_RUNS);
  const workflowAgentIds = React.useMemo(() => workflowAgentIdsOf(workflowRuns), [workflowRuns]);
  const listed = useGlobalSessionsStore(React.useCallback(
    (state) => hasListedSubagent(state, sessionId, workflowAgentIds),
    [sessionId, workflowAgentIds],
  ));
  const { childStores } = useSyncRuntime();
  const present = useActiveSubagents(sessionId).size > 0 || listed;
  const skipLive = present || !sessionId;
  const subscribe = React.useCallback(
    (notify: () => void) => (skipLive ? NOOP_UNSUBSCRIBE : childStores.subscribeAllSelected((state: State) => state.session, notify)),
    [childStores, skipLive],
  );
  const getSnapshot = React.useCallback(
    () => present || hasLiveSubagent(childStores, sessionId, workflowAgentIds),
    [childStores, present, sessionId, workflowAgentIds],
  );
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
};

export const isSubagentsSurfaceShown = (childStores: ChildStoreManager): boolean => {
  const sessionId = useSessionUIStore.getState().currentSessionId;
  if (!sessionId) return false;
  const workflowRuns = useWorkflowRunsStore.getState().bySession[sessionId]?.runs ?? [];
  const workflowAgentIds = workflowAgentIdsOf(workflowRuns);
  return hasActiveSubagent(sessionId, useGlobalSessionStatusStore.getState().activeSessionIds)
    || hasListedSubagent(useGlobalSessionsStore.getState(), sessionId, workflowAgentIds)
    || hasLiveSubagent(childStores, sessionId, workflowAgentIds);
};

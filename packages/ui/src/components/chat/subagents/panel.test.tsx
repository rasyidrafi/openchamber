import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import { OpenCode } from '@opencode/client';
import { I18nProvider } from '@/lib/i18n';
import type { Session } from '@/lib/opencode/model';
import { useWorkflowRunsStore } from '@/lib/workflows/store';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { SyncProvider } from '@/sync/sync-context';
import { getSyncChildStores } from '@/sync/sync-refs';
import { replaceGlobalSessionStatusById } from '@/sync/global-session-status';
import { isSubagentsSurfaceShown, useSubagentsSurfaceShown } from './panel';
import { SubagentsPanel } from './SubagentsPanel';

const directory = '/subagents-rail-test';
const parent: Session = {
  id: 'parent',
  projectID: 'project',
  directory,
  title: 'Parent',
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
};
const child: Session = { ...parent, id: 'child', parentID: parent.id, title: 'Subagent' };
const workflowChild: Session = { ...parent, id: 'wf-child', parentID: parent.id, title: 'Workflow agent' };

describe('subagents rail visibility', () => {
  let win: Window;
  let root: Root;
  let container: HTMLElement;
  let restoreGlobals: () => void;
  const sdk = OpenCode.make({ baseUrl: 'http://subagents-panel.test', fetch: () => new Promise<Response>(() => undefined) });

  beforeEach(() => {
    win = new Window({ url: 'http://localhost' });
    const values = {
      window: win,
      document: win.document,
      navigator: win.navigator,
      Node: win.Node,
      Element: win.Element,
      HTMLElement: win.HTMLElement,
      localStorage: win.localStorage,
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    const previous = Object.keys(values).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
    for (const [name, value] of Object.entries(values)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    restoreGlobals = () => {
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    };
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    useProjectsStore.setState({ projects: [{ id: 'project', path: directory }] });
    useGlobalSessionsStore.getState().applySnapshot([], []);
    useWorkflowRunsStore.getState().reset();
  });

  afterEach(async () => {
    await act(async () => getSyncChildStores().getChild(directory)?.setState({ session: [], message: {}, part: {} }));
    await act(async () => root.unmount());
    container.remove();
    useSessionUIStore.setState({ currentSessionId: null, currentSessionDirectory: null });
    useProjectsStore.setState({ projects: [] });
    useGlobalSessionsStore.getState().applySnapshot([], []);
    useWorkflowRunsStore.getState().reset();
    restoreGlobals();
    await win.happyDOM.close();
  });

  const Probe: React.FC = () => {
    const shown = useSubagentsSurfaceShown();
    return <span data-shown={String(shown)} />;
  };

  const renderProbe = async () => {
    await act(async () => root.render(
      <SyncProvider sdk={sdk} directory={directory}>
        <Probe />
      </SyncProvider>,
    ));
  };

  const readShown = () => container.querySelector('span')?.dataset.shown === 'true';

  test('groups by live state and moves a blocked worker back to Working when answered', async () => {
    useSessionUIStore.setState({ currentSessionId: parent.id, currentSessionDirectory: directory });
    await act(async () => root.render(
      <SyncProvider sdk={sdk} directory={directory}>
        <I18nProvider><SubagentsPanel directory={directory} /></I18nProvider>
      </SyncProvider>,
    ));
    const store = getSyncChildStores().getChild(directory);
    if (!store) throw new Error('Expected directory store');
    await act(async () => store.setState({
      session: [parent, child, { ...child, id: 'done', title: 'Calendar' }, { ...child, id: 'pending', title: 'Login' }],
      session_status: { child: { type: 'busy' }, done: { type: 'idle' }, pending: { type: 'busy' } },
      form: { pending: [{ id: 'form', sessionID: 'pending', title: 'Browser', fields: [{ key: 'answer', type: 'string' }] }] },
    }));
    const headings = () => Array.from(container.querySelectorAll('h3'), (node) => node.textContent);
    expect(headings()).toEqual(['Working', 'Waiting', 'Finished']);
    expect(container.textContent).toContain('1 of 3 finished');
    expect(container.querySelector('button[aria-label^="Open Login"]')?.getAttribute('aria-label')).toContain('asked a question');
    await act(async () => store.setState({ form: {} }));
    expect(headings()).toEqual(['Working', 'Finished']);
    expect(container.querySelector('button[aria-label^="Open Login"]')?.getAttribute('aria-label')).toContain('is working');
  });

  test('a click opens the child chat beside its parent without expanding the row', async () => {
    useSessionUIStore.setState({ currentSessionId: parent.id, currentSessionDirectory: directory });
    await act(async () => root.render(
      <SyncProvider sdk={sdk} directory={directory}>
        <I18nProvider><SubagentsPanel directory={directory} /></I18nProvider>
      </SyncProvider>,
    ));
    expect(container.querySelector('h2')?.textContent).toBe('No subagents yet');
    expect(container.textContent).toContain('you can follow their progress here');

    const store = getSyncChildStores().getChild(directory);
    if (!store) throw new Error('Expected directory store');
    await act(async () => store.setState({ session: [parent, child] }));
    const row = container.querySelector<HTMLButtonElement>('button[aria-label^="Open Subagent"]');
    if (!row) throw new Error('Expected the child session button');
    expect(row.hasAttribute('aria-expanded')).toBe(false);
    const previous = useUIStore.getState();
    try {
      await act(async () => row.click());
      const tabs = useUIStore.getState().contextPanelByDirectory[directory]?.tabs;
      expect(tabs?.find((tab) => tab.mode === 'chat')).toMatchObject({ dedupeKey: `session:${child.id}`, readOnly: true });
      expect(useSessionUIStore.getState().currentSessionId).toBe(parent.id);
    } finally {
      await act(async () => useUIStore.setState(previous));
    }
  });

  test('tracks live and listed subagents while ignoring workflow agents', async () => {
    await renderProbe();
    await act(async () => useSessionUIStore.setState({ currentSessionId: parent.id, currentSessionDirectory: directory }));
    const childStores = getSyncChildStores();
    const dirStore = childStores.getChild(directory);
    if (!dirStore) throw new Error('Expected directory store');

    expect(readShown()).toBe(false);
    expect(isSubagentsSurfaceShown(childStores)).toBe(false);

    // A live subagent in the directory store shows the surface immediately.
    await act(async () => dirStore.setState({ session: [parent, child] }));
    expect(readShown()).toBe(true);
    expect(isSubagentsSurfaceShown(childStores)).toBe(true);

    // Clearing live sessions hides it again.
    await act(async () => dirStore.setState({ session: [parent] }));
    expect(readShown()).toBe(false);
    expect(isSubagentsSurfaceShown(childStores)).toBe(false);

    // A workflow agent child does not trigger the Subagents rail surface.
    await act(async () => {
      useWorkflowRunsStore.getState().apply({
        id: 'run_1',
        name: 'audit',
        description: '',
        parentSessionId: parent.id,
        directory,
        state: 'running',
        attempt: 1,
        currentPhase: null,
        phases: [],
        agents: [{ key: 'a1', label: 'a1', phase: null, state: 'running', sessionId: workflowChild.id, startedAt: 1 }],
        steps: [],
        questions: [],
        logs: [],
        createdAt: 1,
      });
      dirStore.setState({ session: [parent, workflowChild] });
    });
    expect(readShown()).toBe(false);
    expect(isSubagentsSurfaceShown(childStores)).toBe(false);

    // An active agent must be reachable even when archived and listed in a workflow.
    await act(async () => {
      useGlobalSessionsStore.getState().applySnapshot([parent], [{ ...workflowChild, time: { ...workflowChild.time, archived: 2 } }]);
      replaceGlobalSessionStatusById(new Map([[workflowChild.id, { directory, status: { type: 'busy' } }]]));
    });
    try {
      expect(readShown()).toBe(true);
      expect(isSubagentsSurfaceShown(childStores)).toBe(true);
    } finally {
      await act(async () => replaceGlobalSessionStatusById(new Map()));
    }
    expect(readShown()).toBe(false);

    // A child from another worktree indexed in the global sessions store still shows the surface.
    await act(async () => {
      useGlobalSessionsStore.getState().applySnapshot([
        parent,
        { ...child, id: 'worktree-child', directory: '/other-worktree' },
      ], []);
    });
    expect(readShown()).toBe(true);
    expect(isSubagentsSurfaceShown(childStores)).toBe(true);
  });

  test('shows a local pool worker on the rail and keeps other workflow agents out', async () => {
    await renderProbe();
    await act(async () => useSessionUIStore.setState({ currentSessionId: parent.id, currentSessionDirectory: directory }));
    const childStores = getSyncChildStores();
    const dirStore = childStores.getChild(directory);
    if (!dirStore) throw new Error('Expected directory store');

    const poolWorker: Session = {
      ...child,
      id: 'pool-worker',
      title: 'Pool worker',
      metadata: { openchamber: { kind: 'workflow-agent', parentID: parent.id, poolId: 'pool_xxx' } },
    };
    const plainWorkflowAgent: Session = {
      ...child,
      id: 'plain-wf-agent',
      title: 'Plain workflow agent',
      metadata: { openchamber: { kind: 'workflow-agent', parentID: parent.id } },
    };

    // A local pool worker is a subagent of its owner session.
    await act(async () => dirStore.setState({ session: [parent, poolWorker] }));
    expect(readShown()).toBe(true);
    expect(isSubagentsSurfaceShown(childStores)).toBe(true);

    // A plain workflow agent, with no poolId, stays in the Workflows panel.
    await act(async () => dirStore.setState({ session: [parent, plainWorkflowAgent] }));
    expect(readShown()).toBe(false);
    expect(isSubagentsSurfaceShown(childStores)).toBe(false);

    // Pool worker and plain workflow agent together: the worker shows the surface.
    await act(async () => dirStore.setState({ session: [parent, poolWorker, plainWorkflowAgent] }));
    expect(readShown()).toBe(true);
    expect(isSubagentsSurfaceShown(childStores)).toBe(true);

    // Listed in the global sessions store, with no live record, it still shows.
    await act(async () => {
      dirStore.setState({ session: [parent] });
      useGlobalSessionsStore.getState().applySnapshot([parent, poolWorker], []);
    });
    expect(readShown()).toBe(true);
    expect(isSubagentsSurfaceShown(childStores)).toBe(true);
  });
});

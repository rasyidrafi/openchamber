import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import type { Session } from '@/lib/opencode/model';
import { I18nProvider } from '@/lib/i18n';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { SyncRuntimeContext } from '@/sync/sync-runtime-context';
import type { OpenCodeClient, SyncRuntime } from '@/sync/sync-runtime-context';
import { setSyncRefs } from '@/sync/sync-refs';
import { useSessionUIStore } from '@/sync/session-ui-store';

// React DOM probes for a DOM when first imported. Give the probe a document,
// then restore the caller's globals.
const importWindow = new Window();
const importGlobals = ['window', 'document'] as const;
const previousImportGlobals = importGlobals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
Object.defineProperty(globalThis, 'window', { value: importWindow, configurable: true, writable: true });
Object.defineProperty(globalThis, 'document', { value: importWindow.document, configurable: true, writable: true });
const { createRoot } = await import('react-dom/client');
const { SessionArchivedRow } = await import('./SessionArchivedRow');
for (const [name, descriptor] of previousImportGlobals) {
  if (descriptor) Object.defineProperty(globalThis, name, descriptor);
  else Reflect.deleteProperty(globalThis, name);
}
void importWindow.happyDOM.close();

const record = (id: string, extra: Partial<Session> = {}): Session => ({
  id, projectID: 'project', directory: '/repo', title: id, cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 1 },
  ...extra,
});
const archivedRecord = (id: string, extra: Partial<Session> = {}): Session => record(id, {
  time: { created: 0, updated: 1, archived: 2 },
  ...extra,
});

const DOM_GLOBAL_NAMES = ['window', 'document', 'navigator', 'Node', 'Element', 'HTMLElement', 'localStorage', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT'] as const;
const installDom = () => {
  const win = new Window({ url: 'http://localhost' });
  const previous = DOM_GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  const values = { window: win, document: win.document, navigator: win.navigator, Node: win.Node, Element: win.Element,
    HTMLElement: win.HTMLElement, localStorage: win.localStorage, getComputedStyle: win.getComputedStyle.bind(win),
    requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true };
  for (const name of DOM_GLOBAL_NAMES) Object.defineProperty(globalThis, name, { value: values[name], configurable: true, writable: true });
  const container = document.createElement('div');
  document.body.appendChild(container);
  return { container, restore: () => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    void win.happyDOM.close();
  } };
};

const childStores = new ChildStoreManager();
// SAFETY: the row reads directory stores only; no SDK call is reached.
setSyncRefs({} as never, childStores, '');
const runtime: SyncRuntime = {
  runtimeKey: 'server-test',
  childStores,
  messageLoader: new SessionMessageLoader(childStores, {
    sdk: { getSessionMessages: async () => ({ items: [], cursor: {} }) },
    runtimeKey: 'server-test',
  }),
  // SAFETY: the row reads directory stores only and calls no SDK in this test.
  sdk: {} as OpenCodeClient,
  currentDirectory: { get: () => '/repo', subscribe: () => () => undefined },
};

describe('SessionArchivedRow', () => {
  let root: Root;
  let dom: ReturnType<typeof installDom>;
  let restoreCalls: string[];

  const renderRow = async (sessionId: string, directory: string = '/repo') => {
    await act(async () => root.render(
      <I18nProvider>
        <SyncRuntimeContext.Provider value={runtime}>
          <SessionArchivedRow sessionId={sessionId} directory={directory} />
        </SyncRuntimeContext.Provider>
      </I18nProvider>,
    ));
  };

  beforeEach(() => {
    dom = installDom();
    root = createRoot(dom.container);
    restoreCalls = [];
    useSessionUIStore.setState({
      unarchiveSession: (id: string) => {
        restoreCalls.push(id);
        return Promise.resolve(true);
      },
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    dom.restore();
    useGlobalSessionsStore.setState({ entityById: new Map() });
    for (const store of childStores.children.values()) {
      store.setState({ session: [] });
    }
  });

  test('an active session shows no row', async () => {
    useGlobalSessionsStore.getState().upsertSessions([record('session-active')]);
    await renderRow('session-active');
    expect(dom.container.textContent).toBe('');
  });

  test('an archived session names its state and Restore calls unarchive for it', async () => {
    useGlobalSessionsStore.getState().upsertSessions([archivedRecord('session-archived')]);
    await renderRow('session-archived');
    expect(dom.container.textContent).toContain('This session is archived');
    const button = dom.container.querySelector('button');
    expect(button?.textContent).toContain('Restore');
    await act(async () => {
      button?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    });
    expect(restoreCalls).toEqual(['session-archived']);
  });

  test('a subsession archived with its parent names the parent and offers no Restore', async () => {
    useGlobalSessionsStore.getState().upsertSessions([
      archivedRecord('session-parent', { title: 'Parent thread' }),
      archivedRecord('session-child', { parentID: 'session-parent' }),
    ]);
    await renderRow('session-child');
    expect(dom.container.textContent).toContain('Parent thread');
    expect(dom.container.querySelector('button')).toBeNull();
  });

  test('a session the global cache still lists as archived shows no row while its live record is active', async () => {
    useGlobalSessionsStore.getState().upsertSessions([archivedRecord('session-restored')]);
    childStores.ensureChild('/repo', { bootstrap: false }).setState({ session: [record('session-restored')] });
    await renderRow('session-restored');
    expect(dom.container.textContent).toBe('');
  });

  test('a session archived in the global cache and in its live record shows the row', async () => {
    useGlobalSessionsStore.getState().upsertSessions([archivedRecord('session-archived-live')]);
    childStores.ensureChild('/repo', { bootstrap: false }).setState({ session: [archivedRecord('session-archived-live')] });
    await renderRow('session-archived-live');
    expect(dom.container.textContent).toContain('This session is archived');
    expect(dom.container.querySelector('button')?.textContent).toContain('Restore');
  });

  test('a subsession under an active parent can be restored on its own', async () => {
    useGlobalSessionsStore.getState().upsertSessions([
      record('session-parent'),
      archivedRecord('session-child', { parentID: 'session-parent' }),
    ]);
    await renderRow('session-child');
    expect(dom.container.textContent).toContain('This session is archived');
    expect(dom.container.querySelector('button')?.textContent).toContain('Restore');
    expect(dom.container.querySelector('span')?.getAttribute('title')).toBeFalsy();
  });

  test('a stale archived copy in another directory store does not show the row over this directory active record', async () => {
    useGlobalSessionsStore.getState().upsertSessions([archivedRecord('session-stale-copy')]);
    childStores.ensureChild('/repo', { bootstrap: false }).setState({
      session: [record('session-stale-copy', { time: { created: 0, updated: 5 } })],
    });
    childStores.ensureChild('/other-repo', { bootstrap: false }).setState({
      session: [archivedRecord('session-stale-copy', { directory: '/other-repo', time: { created: 0, updated: 9, archived: 9 } })],
    });
    await renderRow('session-stale-copy');
    expect(dom.container.textContent).toBe('');
  });

  test('an active record in another directory store alone does not hide the archived row the global cache shows', async () => {
    useGlobalSessionsStore.getState().upsertSessions([archivedRecord('session-other-dir')]);
    childStores.ensureChild('/other-repo', { bootstrap: false }).setState({
      session: [record('session-other-dir', { directory: '/other-repo' })],
    });
    await renderRow('session-other-dir');
    expect(dom.container.textContent).toContain('This session is archived');
  });

  test('the row appears when the live record is removed and stays when the live record is archived', async () => {
    useGlobalSessionsStore.getState().upsertSessions([archivedRecord('session-flips')]);
    const store = childStores.ensureChild('/repo', { bootstrap: false });
    store.setState({ session: [record('session-flips')] });
    await renderRow('session-flips');
    expect(dom.container.textContent).toBe('');
    await act(async () => {
      store.setState({ session: [] });
    });
    expect(dom.container.textContent).toContain('This session is archived');
    await act(async () => {
      store.setState({ session: [archivedRecord('session-flips')] });
    });
    expect(dom.container.textContent).toContain('This session is archived');
    expect(dom.container.querySelector('button')?.textContent).toContain('Restore');
  });
});

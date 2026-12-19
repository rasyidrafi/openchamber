import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import type { Session } from '@/lib/opencode/model';
import { I18nProvider } from '@/lib/i18n';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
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

describe('SessionArchivedRow', () => {
  let root: Root;
  let dom: ReturnType<typeof installDom>;
  let restoreCalls: string[];

  const renderRow = async (sessionId: string) => {
    await act(async () => root.render(
      <I18nProvider>
        <SessionArchivedRow sessionId={sessionId} />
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

  test('a subsession under an active parent can be restored on its own', async () => {
    useGlobalSessionsStore.getState().upsertSessions([
      record('session-parent'),
      archivedRecord('session-child', { parentID: 'session-parent' }),
    ]);
    await renderRow('session-child');
    expect(dom.container.textContent).toContain('This session is archived');
    expect(dom.container.querySelector('button')?.textContent).toContain('Restore');
  });
});

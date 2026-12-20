import { afterAll, expect, spyOn, test } from 'bun:test';
import { plugin } from 'bun';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Window } from 'happy-dom';
import type { RuntimeAPIs } from '@/lib/api/types';
import type { Session } from '@/lib/opencode/model';
import type { Root } from 'react-dom/client';

const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: browser,
  Window: browser.Window,
  document: browser.document,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  sessionStorage: browser.sessionStorage,
  Node: browser.Node,
  Text: browser.Text,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLInputElement: browser.HTMLInputElement,
  HTMLTextAreaElement: browser.HTMLTextAreaElement,
  HTMLFormElement: browser.HTMLFormElement,
  Range: browser.Range,
  Selection: browser.Selection,
  DocumentFragment: browser.DocumentFragment,
  Event: browser.Event,
  KeyboardEvent: browser.KeyboardEvent,
  MouseEvent: browser.MouseEvent,
  FocusEvent: browser.FocusEvent,
  InputEvent: browser.InputEvent,
  CustomEvent: browser.CustomEvent,
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
  IntersectionObserver: browser.IntersectionObserver,
  matchMedia: browser.matchMedia.bind(browser),
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  customElements: browser.customElements,
  HTMLDivElement: browser.HTMLDivElement,
  HTMLSpanElement: browser.HTMLSpanElement,
  SVGElement: browser.SVGElement,
  ShadowRoot: browser.ShadowRoot,
  CSSStyleSheet: browser.CSSStyleSheet,
  DOMParser: browser.DOMParser,
  IS_REACT_ACT_ENVIRONMENT: true,
});

// Nothing typed here reaches a server; a settings save's answer can land mid-test.
spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
  const path = new URL(input instanceof Request ? input.url : input.toString(), 'http://localhost/').pathname;
  if (path === '/api/config/settings' && init?.method === 'PUT') return new Response(null, { status: 204 });
  if (path === '/api/config/settings') return Response.json({ projects: [{ id: 'project', path: '/workspace' }] });
  if (path.endsWith('/location')) {
    return Response.json({ directory: '/workspace', project: { id: 'project', directory: '/workspace', canonical: '/workspace' } });
  }
  if (path.endsWith('/session')) return Response.json({ data: [] });
  return Response.json({});
});

// Vite-only module forms the composer's import graph reaches.
plugin({
  name: 'composer-archived-row-vite-modules',
  setup(build) {
    build.onLoad({ filter: /useProviderLogo\.ts$/ }, ({ path }) => {
      const directory = resolve(dirname(path), '../assets/provider-logos');
      const logos = Object.fromEntries(readdirSync(directory).filter((name) => name.endsWith('.svg')).map((name) => [
        `../assets/provider-logos/${name}`, pathToFileURL(resolve(directory, name)).href,
      ]));
      return { contents: readFileSync(path, 'utf8').replace(/import\.meta\.glob<string>\([\s\S]*?\);/, `${JSON.stringify(logos)};`), loader: 'ts' };
    });
  },
});

const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { ThemeSystemProvider } = await import('@/contexts/ThemeSystemContext');
const { RuntimeAPIContext } = await import('@/contexts/runtimeAPIContext');
const { ChatInput } = await import('../ChatInput');
const { SyncProvider } = await import('@/sync/sync-context');
const { useDirectoryStore, ensureHomeDirectoryResolved } = await import('@/stores/useDirectoryStore');
const { updateDesktopSettings } = await import('@/lib/persistence');
const { getSyncChildStores } = await import('@/sync/sync-refs');
const { useSessionUIStore } = await import('@/sync/session-ui-store');
const { useProjectsStore } = await import('@/stores/useProjectsStore');
const { OpenCode } = await import('@opencode/client');

const sdk = OpenCode.make({
  baseUrl: 'https://sync.test',
  fetch: async (request) => {
    const path = new URL(request instanceof Request ? request.url : request.toString()).pathname;
    if (path.endsWith('/event')) {
      return new Response(new ReadableStream(), { headers: { 'content-type': 'text/event-stream' } });
    }
    const body = path.endsWith('/location')
      ? { directory: '/workspace', project: { id: 'project', directory: '/workspace', canonical: '/workspace' } }
      : path.endsWith('/session/active') ? {}
      : { data: [] };
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  },
});

// SAFETY: Mounting the composer reads only the runtime descriptor and the source-control object's identity.
const runtimeAPIs = { runtime: { platform: 'web', isDesktop: false, isVSCode: false }, sourceControl: {} } as RuntimeAPIs;

useProjectsStore.setState({ projects: [{ id: 'project', path: '/workspace' }] });

const DIRECTORY = '/workspace';
const ARCHIVED_ID = 'ses_archived_switch';
const ACTIVE_ID = 'ses_active_switch';

const session = (id: string, archived: boolean): Session => ({
  id,
  title: id,
  directory: DIRECTORY,
  projectID: 'project',
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 1, archived: archived ? 2 : undefined },
});

type MountedComposer = { container: HTMLDivElement; root: Root };

const mountComposer = async (): Promise<MountedComposer> => {
  useDirectoryStore.setState({ currentDirectory: DIRECTORY });
  useSessionUIStore.setState({ currentSessionId: ARCHIVED_ID, currentSessionDirectory: DIRECTORY });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <RuntimeAPIContext.Provider value={runtimeAPIs}>
        <ThemeSystemProvider>
          <I18nProvider>
            <SyncProvider sdk={sdk} directory={DIRECTORY}>
              <ChatInput />
            </SyncProvider>
          </I18nProvider>
        </ThemeSystemProvider>
      </RuntimeAPIContext.Provider>,
    );
  });
  await act(async () => {
    await ensureHomeDirectoryResolved();
    await updateDesktopSettings({});
    await new Promise<void>((resolveFrame) => requestAnimationFrame(() => resolveFrame()));
  });
  return { container, root };
};

const unmountComposer = async (composer: MountedComposer) => {
  await act(async () => composer.root.unmount());
  composer.container.remove();
};

const archivedRowVisible = (container: HTMLElement): boolean => (
  Array.from(container.querySelectorAll('span')).some((span) => span.textContent === 'This session is archived')
);

afterAll(() => {
  browser.close();
});

test('the composer carries the archived row only while the archived session is open', async () => {
  const composer = await mountComposer();
  try {
    await act(async () => {
      getSyncChildStores().ensureChild(DIRECTORY, { bootstrap: false }).setState({
        session: [session(ARCHIVED_ID, true), session(ACTIVE_ID, false)],
      });
    });
    expect(archivedRowVisible(composer.container)).toBe(true);

    await act(async () => {
      useSessionUIStore.setState({ currentSessionId: ACTIVE_ID, currentSessionDirectory: DIRECTORY });
    });
    expect(archivedRowVisible(composer.container)).toBe(false);

    await act(async () => {
      useSessionUIStore.setState({ currentSessionId: ARCHIVED_ID, currentSessionDirectory: DIRECTORY });
    });
    expect(archivedRowVisible(composer.container)).toBe(true);
  } finally {
    await unmountComposer(composer);
    useSessionUIStore.setState({ currentSessionId: null, currentSessionDirectory: null });
  }
});

import { expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import { act } from 'react';

test('catalog confirmation pins both installs and retries only the failed machine with its own identity', async () => {
  const browser = new Window({ url: 'http://localhost/' });
  const globals = {
    window: browser, document: browser.document, navigator: browser.navigator, localStorage: browser.localStorage,
    Node: browser.Node, Element: browser.Element, HTMLElement: browser.HTMLElement,
    Event: browser.Event, CustomEvent: browser.CustomEvent, KeyboardEvent: browser.KeyboardEvent,
    MutationObserver: browser.MutationObserver, ResizeObserver: browser.ResizeObserver,
    getComputedStyle: browser.getComputedStyle.bind(browser),
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
    cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser), IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  Object.assign(globalThis, globals);
  const commit = 'a'.repeat(40);
  const remote = '/nodes/abcdef123456@settings';
  const installs: { machine: string | null; request: unknown }[] = [];
  let current = true;
  const answer = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input instanceof Request ? input : new URL(input, browser.location.href), init);
    const url = new URL(request.url);
    const route = url.pathname;
    const node = request.headers.get('x-opencode-directory');
    const machine = node ? decodeURIComponent(node) : null;
    const id = machine ? 'remote-catalog' : 'local-catalog';
    const gitIdentityId = machine ? 'remote-identity' : 'local-identity';
    if (route === '/api/location') return Response.json({ directory: '/fixture', project: { directory: '/fixture' } });
    if (route === '/api/session') return Response.json({ data: [], cursor: {} });
    if (route === '/api/config/skills/catalog') return Response.json({ ok: true, sources: [{ id, label: 'Shared catalog', source: 'owner/repo' }] });
    if (route === '/api/config/skills/catalog/source' && url.searchParams.get('sourceId') === id) {
      return Response.json({ ok: true, commit, items: [{ skillDir: 'skills/review', skillName: 'review', installable: true, gitIdentityId }] });
    }
    if (route === '/api/config/skills') return Response.json({ skills: [] });
    if (route === '/api/config/skills/install-pinned') {
      installs.push({ machine, request: await request.json() });
      if (machine && installs.filter((entry) => entry.machine === machine).length === 1) return Response.json({}, { status: 503 });
      return Response.json({ ok: true, installed: [{ skillDir: 'skills/review', commit }], skipped: [] });
    }
    return Response.json({});
  };
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(answer, { preconnect: () => {} }));
  const { createRoot } = await import('react-dom/client');
  const { I18nProvider } = await import('@/lib/i18n');
  const { LibraryBulkCatalog } = await import('./LibraryBulkCatalog');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const click = async (label: string) => {
    const button = Array.from(host.querySelectorAll('button')).find((item) => item.textContent === label);
    if (!button) throw new Error(`Missing button ${label}`);
    await act(async () => button.click());
  };
  const select = async (label: string, text: string) => {
    const trigger = host.querySelector<HTMLButtonElement>(`[role="combobox"][aria-label="${label}"]`);
    if (!trigger) throw new Error(`Missing select ${label}`);
    await act(async () => trigger.click());
    const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find((item) => item.textContent === text);
    if (!option) throw new Error(`Missing option ${text}`);
    await act(async () => option.click());
  };
  try {
    await act(async () => root.render(<I18nProvider><LibraryBulkCatalog targets={[
      { machine: null, label: 'Local', directory: null, projectId: null },
      { machine: 'abcdef123456', label: 'Remote', directory: remote, projectId: null },
    ]} setDirty={() => {}} assertCurrent={() => { if (!current) throw new Error('Scope changed'); }} /></I18nProvider>));
    await select('Source repository', 'Shared catalog');
    await select('Skill', 'review');
    await click('Install');
    expect(installs).toHaveLength(0);
    expect(host.textContent).toContain('Existing copies stay in place.');
    await click('Install');
    expect(host.textContent).toContain('Installation could not be confirmed');
    current = false;
    await click('Retry failed installs');
    expect(installs).toHaveLength(2);
    current = true;
    await click('Retry failed installs');
    expect(installs).toEqual([
      { machine: null, request: { source: 'owner/repo', sourceId: 'local-catalog', gitIdentityId: 'local-identity', scope: 'user', targetSource: 'opencode', commit, selections: [{ skillDir: 'skills/review' }] } },
      ...Array.from({ length: 2 }, () => ({ machine: remote, request: { source: 'owner/repo', sourceId: 'remote-catalog', gitIdentityId: 'remote-identity', scope: 'user', targetSource: 'opencode', commit, selections: [{ skillDir: 'skills/review' }] } })),
    ]);
    expect(host.textContent).not.toContain('Retry failed installs');
  } finally {
    await act(async () => root.unmount());
    fetchSpy.mockRestore();
    await browser.happyDOM.close();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});

import { afterAll, expect, test } from 'bun:test';
import React, { act } from 'react';
import { Window } from 'happy-dom';

const browser = new Window({ url: 'http://localhost/' });
const descriptors = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  Node: browser.Node,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  Text: browser.Text,
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

const { createRoot } = await import('react-dom/client');
const { EditorView } = await import('@codemirror/view');
const { NoteEditor } = await import('./NoteEditor');

afterAll(async () => {
  await browser.happyDOM.close();
  for (const [name, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

const BODY = '## Release\n- push the **tag**\n- check `changelog`';

const mountEditor = async (
  onChange: (value: string) => void = () => {},
  value: string = BODY,
  projectRef: { id: string; path: string } | null = null,
  insertRef?: React.MutableRefObject<((markdown: string) => void) | null>,
) => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(
    <NoteEditor value={value} onChange={onChange} onBlur={() => {}} ariaLabel="Note text" maxLength={3000} projectRef={projectRef} insertRef={insertRef} />,
  ));
  const editorNode = host.querySelector<HTMLElement>('.cm-editor');
  const view = editorNode ? EditorView.findFromDOM(editorNode) : null;
  if (!view) throw new Error('Editor missing');
  return { host, view, content: () => view.contentDOM.textContent ?? '' };
};

test('reads as formatted text: markers are hidden and list items get bullets', async () => {
  const { content } = await mountEditor();
  expect(content()).not.toContain('##');
  expect(content()).not.toContain('**');
  expect(content()).not.toContain('`');
  expect(content()).toContain('•');
  expect(content()).toContain('Release');
});

test('the line being edited shows its markers; the stored text is untouched Markdown', async () => {
  let saved = '';
  const { view, content } = await mountEditor((value) => { saved = value; });
  await act(async () => {
    view.focus();
    view.dispatch({ selection: { anchor: BODY.indexOf('tag') } });
  });
  expect(content()).toContain('**tag**');
  expect(content()).not.toContain('##');

  await act(async () => view.dispatch({ changes: { from: view.state.doc.length, insert: '\n- announce' } }));
  expect(saved).toBe(`${BODY}\n- announce`);
});

test('renders a note asset image as a chip, like the list, and shows its markdown on its own line', async () => {
  const assetBody = 'Shot\n![shot.png](oc-note-asset://asset-1)';
  const { host, view, content } = await mountEditor(() => {}, assetBody, { id: 'p1', path: '/repo' });
  expect(host.querySelector('.cm-note-asset-image')).toBeNull();
  const chip = host.querySelector('.cm-note-asset a');
  expect(chip?.getAttribute('href')).toContain('/notes/assets/asset-1');
  expect(chip?.textContent).toBe('shot.png');
  expect(content()).not.toContain('oc-note-asset://');
  await act(async () => {
    view.focus();
    view.dispatch({ selection: { anchor: assetBody.indexOf('shot.png') } });
  });
  expect(content()).toContain('oc-note-asset://asset-1');
});

test('an attachment written into a line of text draws as a chip, for images and files alike', async () => {
  const body = 'OpenChamber Bots ![shot.png](oc-note-asset://asset-1) and [report.pdf](oc-note-asset://asset-2)';
  const { host, content } = await mountEditor(() => {}, body, { id: 'p1', path: '/repo' });
  expect(content()).not.toContain('oc-note-asset://');
  expect(content()).toContain('OpenChamber Bots');
  expect(host.querySelector('.cm-note-asset-image')).toBeNull();
  const chips = host.querySelectorAll('.cm-note-asset a');
  expect(chips[0]?.getAttribute('href')).toContain('/notes/assets/asset-1');
  expect(chips[0]?.textContent).toBe('shot.png');
  const chip = chips[1];
  expect(chip?.getAttribute('href')).toContain('/notes/assets/asset-2');
  expect(chip?.textContent).toBe('report.pdf');
  expect(chip?.querySelector('svg use')).not.toBeNull();
});

test('clicking an asset chip opens the asset instead of moving the cursor onto its line', async () => {
  const body = 'OpenChamber Bots ![shot.png](oc-note-asset://asset-1)';
  const { host, view, content } = await mountEditor(() => {}, body, { id: 'p1', path: '/repo' });
  const chip = host.querySelector<HTMLElement>('.cm-note-asset a');
  expect(chip).not.toBeNull();

  const opened: string[] = [];
  const originalOpen = browser.window.open.bind(browser.window);
  // SAFETY: happy-dom's Window.open accepts a narrower signature than the DOM lib type; the stub only records the URL and opens nothing.
  browser.window.open = ((url?: string | URL | null) => {
    opened.push(String(url ?? ''));
    return null;
  }) as typeof browser.window.open;
  try {
    if (!chip) throw new Error('Asset chip missing');
    await act(async () => {
      chip.click();
    });
  } finally {
    browser.window.open = originalOpen;
  }
  expect(opened[0]).toContain('/notes/assets/asset-1');
  expect(view.hasFocus).toBe(false);
  expect(content()).not.toContain('oc-note-asset://');

  await act(async () => {
    view.focus();
    view.dispatch({ selection: { anchor: body.indexOf('Bots') } });
  });
  expect(content()).toContain('OpenChamber Bots');
  expect(view.hasFocus).toBe(true);
});

test('an attachment starts its own block, so the line the card reads as the title stays clean', async () => {
  const insertRef: React.MutableRefObject<((markdown: string) => void) | null> = { current: null };
  const { view } = await mountEditor(() => {}, 'OpenChamber Bots', { id: 'p1', path: '/repo' }, insertRef);
  await act(async () => {
    view.focus();
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    insertRef.current?.('![shot.png](oc-note-asset://asset-1)');
  });
  expect(view.state.doc.toString()).toBe('OpenChamber Bots\n\n![shot.png](oc-note-asset://asset-1)\n');

  await act(async () => {
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'OpenChamber Bots\nBody text' } });
    view.dispatch({ selection: { anchor: 'OpenChamber Bots\n'.length } });
    insertRef.current?.('[report.pdf](oc-note-asset://asset-2)');
  });
  expect(view.state.doc.toString()).toBe('OpenChamber Bots\n\n[report.pdf](oc-note-asset://asset-2)\nBody text');
});

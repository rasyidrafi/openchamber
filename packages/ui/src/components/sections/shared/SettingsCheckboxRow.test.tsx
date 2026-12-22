import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from '@/lib/i18n';
import { SettingsCheckboxRow } from './SettingsSection';

test('inspecting a mixed setting and cancelling in its portal do not toggle the row', async () => {
  const dom = new Window();
  Object.assign(globalThis, { window: dom, document: dom.document, Element: dom.Element, HTMLElement: dom.HTMLElement, Node: dom.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const changes: boolean[] = [];
  try {
    await act(async () => root.render(<I18nProvider><SettingsCheckboxRow checked={false} indeterminate label="Index" onChange={value => changes.push(value)}
      labelAccessory={<><button type="button" id="inspect">Inspect</button>{createPortal(<span id="cancel">Cancel</span>, document.body)}</>} /></I18nProvider>));
    await act(async () => document.getElementById('inspect')!.click());
    await act(async () => document.getElementById('cancel')!.click());
    expect(changes).toEqual([]);
    await act(async () => document.querySelector<HTMLElement>('[role="button"]')!.click());
    expect(changes).toEqual([true]);
  } finally {
    await act(async () => root.unmount());
    dom.close();
  }
});

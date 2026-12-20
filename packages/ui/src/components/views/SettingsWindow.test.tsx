import { afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { useUIStore } from '@/stores/useUIStore';

// The settings contents are unrelated to which surface Cmd/Ctrl+W closes, and
// the target registry has its own tests; this file checks the wiring between
// the window and that registry.
mock.module('./SettingsView', () => ({ SettingsView: () => (
  <><button onClick={() => useUIStore.getState().setLibraryDraftDirty(true)}>Mark dirty</button><button onClick={() => useUIStore.getState().setLibraryDraftDirty(false)}>Discard</button></>
) }));

const registrations: Array<{
  close: () => void;
  area: { current: Element | null };
  priority: number;
  released: boolean;
}> = [];

mock.module('@/lib/closeTabTarget', () => ({
  registerCloseTabTarget: (
    close: () => void,
    area: { current: Element | null },
    priority = 0,
  ) => {
    const registration = { close, area, priority, released: false };
    registrations.push(registration);
    return () => {
      registration.released = true;
    };
  },
}));

import { I18nProvider } from '@/lib/i18n';
let SettingsWindow: typeof import('./SettingsWindow').SettingsWindow;

let windowInstance: Window;
let host: HTMLDivElement;
let root: Root;
let descriptors: Map<string, PropertyDescriptor | undefined>;

beforeEach(async () => {
  registrations.length = 0;
  windowInstance = new Window({ url: 'http://localhost' });
  const globals = {
    window: windowInstance,
    document: windowInstance.document,
    HTMLElement: windowInstance.HTMLElement,
    Element: windowInstance.Element,
    Node: windowInstance.Node,
    Event: windowInstance.Event,
    MouseEvent: windowInstance.MouseEvent,
    ResizeObserver: windowInstance.ResizeObserver,
    MutationObserver: windowInstance.MutationObserver,
    requestAnimationFrame: windowInstance.requestAnimationFrame.bind(windowInstance),
    cancelAnimationFrame: windowInstance.cancelAnimationFrame.bind(windowInstance),
    localStorage: windowInstance.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  descriptors = new Map(Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.assign(globalThis, globals);
  ({ SettingsWindow } = await import('./SettingsWindow'));
  host = document.createElement('div');
  document.body.append(host);
  const { createRoot } = await import('react-dom/client');
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  useUIStore.getState().setLibraryDraftDirty(false);
  host.remove();
  await windowInstance.happyDOM.close();
  for (const [name, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

test('an open settings window registers a covering target that closes it', async () => {
  const changes: boolean[] = [];
  await act(async () => {
    root.render(<I18nProvider><SettingsWindow open onOpenChange={(next) => changes.push(next)} /></I18nProvider>);
  });

  expect(registrations).toHaveLength(1);
  const [registration] = registrations;
  expect(registration.priority).toBe(1);
  expect(registration.area.current).not.toBeNull();

  await act(async () => registration.close());
  expect(changes).toEqual([false]);
});

test('closing the settings window releases its target', async () => {
  await act(async () => {
    root.render(<I18nProvider><SettingsWindow open onOpenChange={() => undefined} /></I18nProvider>);
  });
  await act(async () => {
    root.render(<I18nProvider><SettingsWindow open={false} onOpenChange={() => undefined} /></I18nProvider>);
  });

  expect(registrations.map((registration) => registration.released)).toEqual([true]);
});

test('an unfinished Library edit blocks Escape, backdrop and close shortcuts', async () => {
  const changes: boolean[] = [];
  await act(async () => {
    root.render(<I18nProvider><SettingsWindow open onOpenChange={(next) => changes.push(next)} /></I18nProvider>);
  });
  const dialog = windowInstance.document.querySelector('[role="dialog"]');
  const backdrop = windowInstance.document.querySelector('div.oc-glass-backdrop');
  if (!(backdrop instanceof windowInstance.HTMLElement)) throw new Error('Settings backdrop missing');
  const key = () => dialog?.dispatchEvent(new windowInstance.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  const outside = () => {
    backdrop?.dispatchEvent(new windowInstance.PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true }));
    backdrop?.dispatchEvent(new windowInstance.MouseEvent('mousedown', { bubbles: true }));
    backdrop?.click();
  };
  const [markDirty, discard] = dialog?.querySelectorAll('button') ?? [];
  await act(async () => markDirty.click());
  await act(async () => { key(); outside(); registrations[0].close(); });
  expect(changes).toEqual([]);
  await act(async () => discard.click());
  await act(async () => { key(); outside(); });
  expect(changes).toEqual([false, false]);
});

test('settings that never opened register nothing', async () => {
  await act(async () => {
    root.render(<I18nProvider><SettingsWindow open={false} onOpenChange={() => undefined} /></I18nProvider>);
  });

  expect(registrations).toHaveLength(0);
});

test('settings asked for over a covering screen open in its overlay container, and the next opening is back in the page', async () => {
  // Issue 8217: Add instance on the server unavailable screen opened Settings under that screen.
  const { useSettingsOverlayContainer } = await import('./settingsOverlayContainer');
  const overlays = document.body.appendChild(document.createElement('div'));
  const render = (open: boolean) => act(async () => {
    root.render(<I18nProvider><SettingsWindow open={open} onOpenChange={() => undefined} /></I18nProvider>);
  });

  useSettingsOverlayContainer.setState({ container: overlays });
  await render(true);
  expect(overlays.querySelectorAll('[role="dialog"]')).toHaveLength(1);

  await render(false);
  expect(useSettingsOverlayContainer.getState().container === null).toBe(true);
  await render(true);
  expect(overlays.querySelectorAll('[role="dialog"]')).toHaveLength(0);
  expect(document.body.querySelectorAll('[role="dialog"]')).toHaveLength(1);
});

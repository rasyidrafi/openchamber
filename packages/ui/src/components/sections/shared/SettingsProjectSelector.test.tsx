import React, { act } from 'react';
import { Window } from 'happy-dom';
import { expect, test } from 'bun:test';
import { createRoot } from 'react-dom/client';
import { ThemeSystemProvider } from '@/contexts/ThemeSystemContext';
import { I18nProvider } from '@/lib/i18n';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { useUIStore } from '@/stores/useUIStore';
import { parseNodeMarks, useNodesStore } from '@/lib/locations/nodes-store';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { SettingsProjectSelector } from './SettingsProjectSelector';
import { SettingsMachineTarget } from './SettingsMachineTarget';
import { ProviderGrid } from '../providers/ProviderGrid';
import { useSettingsDirectory } from '@/hooks/useSettingsDirectory';
import { captureSettingsDirectory, selectSettingsTarget, settingsTarget, SettingsTargetSelection } from '@/lib/settings/machine-target';

test('mobile picker lists every project in the sidebar order and changes only the Settings directory', async () => {
  const win = new Window({ url: 'http://localhost' });
  const values = { window: win, document: win.document, Event: win.Event, CustomEvent: win.CustomEvent, navigator: win.navigator, localStorage: win.localStorage, requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win), ResizeObserver: win.ResizeObserver, MutationObserver: win.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = new Map(Object.keys(values).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
  const projects = Array.from({ length: 55 }, (_, index) => ({ id: `project-${index}`, path: `/projects/${index}`, label: `Project ${String(index).padStart(2, '0')}` }));
  const initialProjects = useProjectsStore.getState();
  const initialUI = useUIStore.getState();
  const initialDisplay = useSessionDisplayStore.getState();
  const initialTarget = settingsTarget('opencode');
  // The sidebar sorts A to Z, so the reversed stored order must come out ascending.
  useSessionDisplayStore.setState({ sidebarViewMode: 'projects', projectSortOrder: 'a-z' });
  useProjectsStore.setState({ projects: [...projects].reverse(), activeProjectId: projects[0].id });
  useUIStore.setState({ isMobile: true, settingsProjectPath: null });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <ThemeSystemProvider><I18nProvider>
        <SettingsTargetSelection.Provider value={selectSettingsTarget}><SettingsProjectSelector /></SettingsTargetSelection.Provider>
      </I18nProvider></ThemeSystemProvider>,
    ));
    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="Switch project"]');
    expect(trigger).not.toBeNull();
    expect(trigger?.textContent).toBe('Project 00');
    await act(async () => trigger?.click());
    const dialog = document.querySelector('[role="dialog"]');
    const rows = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? []).filter((row) => row.textContent?.startsWith('Project '));
    expect(rows).toHaveLength(55);
    expect(rows[0].textContent).toBe('Project 00');
    expect(rows[54].textContent).toBe('Project 54');
    await act(async () => rows[54].click());
    expect(settingsTarget('opencode').directory).toBe('/projects/54');
    expect(captureSettingsDirectory('opencode', null)()).toBeNull();
    expect(captureSettingsDirectory('opencode', '/projects/0')).toThrow();
    expect(useProjectsStore.getState().activeProjectId).toBe('project-0');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(trigger?.textContent).toBe('Project 54');
    await act(async () => {
      selectSettingsTarget('opencode', null, null);
      useProjectsStore.setState({ projects: [] });
    });
    expect(container.textContent).toBe('');
    const Providers = () => {
      const directory = useSettingsDirectory();
      return <div data-directory={directory ?? 'global'}>
        <ProviderGrid providers={[]} catalog={null} directory={directory} runtimeKey="test" reloadRevision={0}
          onSelect={() => {}} onConnect={() => {}} onOpenClassification={null} disabledProviders={{ ids: [], status: 'ready' }} />
      </div>;
    };
    await act(async () => root.render(
      <ThemeSystemProvider><I18nProvider>
        <SettingsTargetSelection.Provider value={selectSettingsTarget}>
          <SettingsMachineTarget area="opencode" scope="grid" layout="form"><Providers /></SettingsMachineTarget>
        </SettingsTargetSelection.Provider>
      </I18nProvider></ThemeSystemProvider>,
    ));
    const toggle = (label: string) => {
      const button = Array.from(container.querySelectorAll('button')).find(item => item.textContent === label);
      expect(button?.closest('.overlay-scrollbar-container')).toBeTruthy();
      return act(async () => button?.click());
    };
    const directory = () => container.querySelector('[data-directory]')?.getAttribute('data-directory');
    expect(container.textContent).not.toContain('View project configuration');
    await act(async () => {
      useProjectsStore.setState({ projects });
      selectSettingsTarget('opencode', null, '/projects/54');
    });
    expect(directory()).toBe('global');
    await toggle('View project configuration');
    expect(directory()).toBe('/projects/54');
    await toggle('Back to global');
    expect(directory()).toBe('global');
    expect(settingsTarget('opencode').directory).toBe('/projects/54');
    await act(async () => selectSettingsTarget('opencode', null, null));
    await toggle('View project configuration');
    expect(directory()).toBe('/projects/0');
  } finally {
    await act(async () => root.unmount());
    useProjectsStore.setState(initialProjects);
    selectSettingsTarget('opencode', initialTarget.machine, initialTarget.directory);
    useUIStore.setState(initialUI);
    useSessionDisplayStore.setState(initialDisplay);
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await win.happyDOM.close();
  }
});

test('Library starts globally on the paired machine and remembers its checkout while Usage stays local', () => {
  const previousNodes = useNodesStore.getState();
  const previousSession = useSessionUIStore.getState();
  const previousTarget = settingsTarget('opencode');
  const machine = '123456abcdef';
  const directory = `/nodes/${machine}/repo`;
  const worktree = `/nodes/${machine}/worktrees/feature`;
  const marks = parseNodeMarks([{
    id: machine, state: 'complete', conflicts: 0, reach: 'online',
    projects: [{ directory, path: '/repo', worktrees: [worktree] }],
  }]);
  if (!marks?.length) throw new Error('Machine fixture is invalid');
  try {
    previousNodes.applyMarks(marks);
    useSessionUIStore.setState({ currentSessionDirectory: worktree });
    expect(settingsTarget('library')).toMatchObject({ machine, preferredProject: directory, directory: null, routeDirectory: `/nodes/${machine}@settings`, available: true });
    selectSettingsTarget('library', machine, directory);
    expect(settingsTarget('library').routeDirectory).toBe(directory);
    expect(settingsTarget('usage')).toMatchObject({ machine: null, directory: null });
    selectSettingsTarget('opencode', machine, directory);
    const globalPlugins = captureSettingsDirectory('opencode', `/nodes/${machine}@settings`);
    expect(globalPlugins()).toBe(`/nodes/${machine}@settings`);
    selectSettingsTarget('opencode', null, null);
    expect(globalPlugins).toThrow();
    selectSettingsTarget('library', machine, null);
    expect(settingsTarget('library')).toMatchObject({ machine, directory: null, preferredProject: directory, routeDirectory: `/nodes/${machine}@settings` });
  } finally {
    selectSettingsTarget('library', null, null);
    selectSettingsTarget('opencode', previousTarget.machine, previousTarget.directory);
    useSessionUIStore.setState(previousSession);
    useNodesStore.setState(previousNodes);
  }
});

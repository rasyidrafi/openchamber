import { expect, test } from 'bun:test';
import { selectMachineTabForSearch, useMachineTabs } from './machineTabs';

test('search separates machine forms from preferences and single-machine lists', () => {
  for (const [page, id, index] of [
    ['general', 'appearance.terminal-shell', 1], ['general', 'general.environment-variables', 2],
    ['sessions', 'sessions.work-enabled', 0], ['sessions', 'sessions.worktree-archive-on-done', 1],
    ['notifications', 'notifications.extensions', 3], ['notifications', 'notifications.events', 1],
    ['routing', 'routing.add-category', 1], ['routing', 'routing.enabled', 0],
    ['voice', 'voice.call', 2], ['voice', 'voice.stt-prompt', 1], ['voice', 'voice.playback', 0],
  ] as const) {
    selectMachineTabForSearch(id);
    expect(useMachineTabs.getState()[page]).toBe(index);
  }
});

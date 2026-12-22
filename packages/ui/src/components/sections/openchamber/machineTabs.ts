import { create } from 'zustand';
import { voiceTabForTarget } from './voiceSettingsTabs';

export type ScopePage = 'general' | 'sessions' | 'notifications' | 'routing' | 'voice';
export const useMachineTabs = create<Record<ScopePage, number>>(() => ({ general: 0, sessions: 1, notifications: 0, routing: 0, voice: 0 }));

export function selectMachineTabForSearch(id: string) {
  const server = /^(sessions\.(agent-|browser-provider|lead-auto-compact|opencode-)|appearance\.terminal-(shell|login-shell)|general\.outbound-proxy)/.test(id);
  useMachineTabs.setState({
    general: id === 'general.environment-variables' ? 2 : server ? 1 : 0,
    sessions: /^sessions\.(show-|work(?:-|$)|deletion-dialog)/.test(id) ? 0 : 1,
    notifications: id === 'notifications.extensions' ? 3 : /^notifications\.(events|subagentErrors|pullRequests|workDone|waitingOnYou)$/.test(id) ? 1 : 0,
    routing: id === 'routing.add-category' ? 1 : 0,
    voice: id === 'voice.call' ? 2 : ['recognition', 'speech'].includes(voiceTabForTarget(id) ?? '') ? 1 : 0,
  });
}

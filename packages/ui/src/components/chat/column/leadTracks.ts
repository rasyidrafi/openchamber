import React from 'react';

import type { Session } from '@/lib/opencode/model';
import { useGlobalBlockingRequestsStore } from '@/sync/global-blocking-requests';
import { useBackgroundWorkSessionIds, useGlobalSessionStatusStore } from '@/sync/global-session-status';
import { useSessionsByIds } from '@/sync/live-session-hooks';

export type TrackState =
  | { kind: 'asksYou'; permission: boolean; form: boolean }
  | { kind: 'working' };

export type LeadChild = { session: Session; state: TrackState | null };

const ASKS_NOTHING = '';

export const trackState = (working: boolean, asks: { permission: boolean; form: boolean } | null): TrackState | null => {
  if (asks) return { kind: 'asksYou', ...asks };
  if (working) return { kind: 'working' };
  return null;
};

export function useLeadChildren(sessionIds: readonly string[]): ReadonlyMap<string, LeadChild> {
  const key = [...new Set(sessionIds)].join('\n');
  const ids = React.useMemo(() => (key ? key.split('\n') : []), [key]);
  const sessions = useSessionsByIds(ids);
  const running = useGlobalSessionStatusStore((state) => ids.filter((id) => state.activeSessionIds.has(id)).join('\n'));
  const background = useBackgroundWorkSessionIds(ids);
  const asking = useGlobalBlockingRequestsStore((state) => ids.map((id) => {
    const pending = state.bySession.get(id);
    if (!pending) return ASKS_NOTHING;
    return `${pending.permissions.length > 0 ? 'p' : ''}${pending.forms.length + pending.pages.length > 0 ? 'f' : ''}`;
  }).join('\n'));
  return React.useMemo(() => {
    const runningIds = new Set(running ? running.split('\n') : []);
    const asks = asking.split('\n');
    const children = new Map<string, LeadChild>();
    ids.forEach((id, index) => {
      const session = sessions[index];
      if (!session) return;
      const ask = asks[index] ?? ASKS_NOTHING;
      children.set(id, {
        session,
        state: trackState(
          runningIds.has(id) || background.has(id),
          ask ? { permission: ask.includes('p'), form: ask.includes('f') } : null,
        ),
      });
    });
    return children;
  }, [asking, background, ids, running, sessions]);
}

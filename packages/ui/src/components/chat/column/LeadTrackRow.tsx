import React from 'react';

import { SessionActivityDuration } from '@/components/session/SessionActivityDuration';
import { SessionActivityIndicator } from '@/components/session/SessionActivityIndicator';
import { PendingRequestBadges } from '@/components/session/sidebar/sessions/sessionRowMarks';
import { useI18n } from '@/lib/i18n';
import type { LeadTrack } from '@/lib/sessionLead';
import { cn } from '@/lib/utils';
import { useSessionTurnActivity } from '@/sync/global-session-status';
import type { LeadChild, TrackState } from './leadTracks';

const WorkingMark: React.FC<{ sessionId: string }> = ({ sessionId }) => (
  <SessionActivityIndicator state={useSessionTurnActivity(sessionId) ?? 'running'} />
);

const TrackMark: React.FC<{ sessionId: string; state: TrackState }> = ({ sessionId, state }) => (
  state.kind === 'asksYou'
    ? <PendingRequestBadges hasPermission={state.permission} hasForm={state.form} />
    : <WorkingMark sessionId={sessionId} />
);

const TrackStateText: React.FC<{ sessionId: string; state: TrackState }> = ({ sessionId, state }) => {
  const { t } = useI18n();
  switch (state.kind) {
    case 'asksYou':
      return <span>{t('chat.leadDigest.track.asksYou')}</span>;
    case 'working':
      return (
        <span className="flex items-center gap-1.5">
          {t('chat.leadDigest.track.working')}
          <SessionActivityDuration sessionId={sessionId} running className="typography-micro" />
        </span>
      );
  }
};

const plain = (text: string) => text.replace(/`/g, '');

export const LeadTrackRow: React.FC<{
  track: LeadTrack;
  child: LeadChild | undefined;
  onOpen: (child: LeadChild) => void;
}> = ({ track, child, onOpen }) => {
  const title = plain(track.title);
  const line = plain(track.line);
  const state = child?.state ?? null;
  const content = (
    <>
      <span className="flex h-5 w-3 shrink-0 items-center justify-center">
        {child && state ? <TrackMark sessionId={child.session.id} state={state} /> : null}
      </span>
      <span dir="auto" className="min-w-0 flex-1 oc-ui-start-align">
        {title ? <span className="text-foreground">{title}</span> : null}
        {line ? <span className={title ? 'block text-muted-foreground' : 'text-foreground'}>{line}</span> : null}
      </span>
      {child && state ? (
        <span className="flex max-w-[45%] shrink-0 items-center text-muted-foreground tabular-nums">
          <TrackStateText sessionId={child.session.id} state={state} />
        </span>
      ) : null}
    </>
  );
  const rowClass = 'flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-0.5 text-start typography-meta';
  return (
    <li data-lead-track="" data-lead-track-state={state?.kind}>
      {child ? (
        <button type="button" className={cn(rowClass, 'hover:bg-interactive-hover focus-visible:bg-interactive-hover focus-visible:outline-none')} onClick={() => onOpen(child)}>
          {content}
        </button>
      ) : <div className={rowClass}>{content}</div>}
    </li>
  );
};

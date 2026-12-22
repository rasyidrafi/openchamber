import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { SessionActivityDuration } from '@/components/session/SessionActivityDuration';
import { formatSessionActivityDuration } from '@/components/session/sessionActivityDurationFormat';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useHasSessionActivityDuration } from '@/sync/session-activity-timing';
import { sessionReadDirectory } from '@/sync/session-read-directory';
import { WorkStatusRow, WorkStatusValue } from './WorkStatusPrimitives';
import { formatCost } from './subagentCost';
import { SubagentActivityText, SubagentContextValue } from './SubagentLive';
import { formatTelemetryTokens } from './telemetry';
import { subagentElapsedMs, subagentRowLook, type SubagentRow } from './useSubagentRows';

const RunningDuration: React.FC<{ sessionId: string; panel?: boolean }> = ({ sessionId, panel }) => {
  const hasDuration = useHasSessionActivityDuration(sessionId, true);
  return hasDuration ? <SessionActivityDuration sessionId={sessionId} running className={panel ? 'typography-meta text-muted-foreground' : 'text-[0.6875rem] leading-4'} /> : null;
};

const SubagentIdentity: React.FC<{ row: SubagentRow }> = ({ row }) => (
  <span dir="auto" className="oc-ui-start-align flex min-w-0 flex-1 items-baseline whitespace-nowrap">
    {row.agent ? <span className="max-w-full shrink-0 truncate">{row.agent}</span> : null}
    {row.modelName ? (
      <span className="min-w-0 truncate">
        {row.agent ? <span className="whitespace-pre">{' · '}</span> : null}
        {row.modelName}
        {row.effort ? <span className="whitespace-pre opacity-60">{' / '}{row.effort}</span> : null}
      </span>
    ) : null}
  </span>
);

const RowDetail: React.FC<{ row: SubagentRow; directory: string | null; panel: boolean }> = ({ row, directory, panel }) => {
  const { t } = useI18n();
  if (row.child.time && row.busy && !row.waitingOnBackground && !row.blocked && !row.asked) {
    return (
      <span dir="auto" className={cn('oc-ui-start-align block truncate', panel && 'typography-meta')}>
        <SubagentActivityText childId={row.child.id} directory={sessionReadDirectory(row.child.id, row.child.directory) || directory} identity={panel ? '' : row.identity} quiet={<SubagentIdentity row={row} />} alertsOnly={!panel} />
      </span>
    );
  }
  return (
    <span className="flex min-w-0 items-baseline gap-2">
      <SubagentIdentity row={row} />
      {row.finished && row.child.time ? (
        <span dir="auto" className="shrink-0 tabular-nums">{formatSessionActivityDuration(subagentElapsedMs(row.child), t)}</span>
      ) : null}
    </span>
  );
};

export const SubagentStatusRow: React.FC<{
  row: SubagentRow;
  directory: string | null;
  onClick?: () => void;
  ariaLabel: string;
  panel?: boolean;
}> = React.memo(({ row, directory, onClick, ariaLabel, panel = false }) => {
  const { t } = useI18n();
  const { child, blocked, asked, busy } = row;
  const label = child.title?.trim() || t('chat.workStatus.subagent.untitled');
  const look = subagentRowLook(row);
  const report = row.finished ? row.reportLine : null;
  const working = busy && !blocked && !asked && !row.waitingOnBackground;
  const background = panel && row.waitingOnBackground && !blocked && !asked;
  const detail = panel ? working && child.time : busy || row.identity || row.finished;
  const status = background ? t('chat.backgroundWork.aria') : look.labelKey ? t(look.labelKey) : '';
  const reason = blocked || asked || background || row.failed ? status : null;
  const icon = panel && working ? 'ai-agent' : background ? 'time' : panel && asked && !blocked ? 'question' : look.icon;
  return (
    <WorkStatusRow
      onClick={onClick}
      ariaLabel={[ariaLabel, status].filter(Boolean).join('. ')}
      className={cn(row.detached && 'opacity-50', panel && 'min-h-8 hover:bg-interactive-hover/50 pointer-coarse:min-h-11')}
      leading={(
        <span className={cn('flex shrink-0 items-center justify-center', panel ? 'size-4' : 'size-[0.8125rem]')}>
          <Icon name={icon} className={panel ? 'size-4' : 'size-3'} style={{ color: background || (panel && row.done && row.finished) ? undefined : look.color }} />
        </span>
      )}
      label={<span className={row.finished ? 'oc-title-rest' : 'text-foreground'}>{label}</span>}
      labelDir="auto"
      detail={detail ? <RowDetail row={row} directory={directory} panel={panel} /> : undefined}
      tooltip={panel || report || row.identity ? (
        <span className="flex flex-col gap-0.5">
          {panel ? <span dir="auto">{label}</span> : null}
          {panel && reason ? <span>{reason}</span> : null}
          {row.identity ? <span>{row.identity}</span> : null}
          {panel && row.finished && child.time ? <span>{formatSessionActivityDuration(subagentElapsedMs(child), t)}</span> : null}
          {panel && child.time && (busy || blocked || asked) ? <SubagentContextValue child={child} directory={directory} /> : null}
          {panel && row.tokens > 0 ? <span dir="ltr">{formatTelemetryTokens(row.tokens)} · {t('chat.workStatus.telemetry.tokens')}</span> : null}
          {panel && row.cost > 0 ? <span dir="ltr">{formatCost(row.cost)}</span> : null}
          {report ? <span dir="auto">{report}</span> : null}
        </span>
      ) : undefined}
      value={panel ? (
        <span className="flex items-center gap-1.5 typography-meta text-muted-foreground">
          {working ? <RunningDuration sessionId={child.id} panel /> : null}
          {reason ? <span className="max-w-[40cqi] truncate">{reason}</span> : null}
          {onClick ? <Icon name="arrow-right-s" className="size-4 shrink-0" /> : null}
        </span>
      ) : (
        <>
          {blocked ? (
            <WorkStatusValue tone="warning">{t('chat.workStatus.subagent.needsPermission')}</WorkStatusValue>
          ) : asked ? (
            <WorkStatusValue tone="warning">{t('chat.workStatus.subagent.askedQuestion')}</WorkStatusValue>
          ) : busy ? <RunningDuration sessionId={child.id} /> : null}
          {child.time && (busy || blocked || asked) ? <SubagentContextValue child={child} directory={directory} /> : null}
          {row.tokens > 0 ? <span dir="ltr" className="text-[0.6875rem] leading-4 text-muted-foreground">{formatTelemetryTokens(row.tokens)}</span> : null}
          {row.cost > 0 ? <span dir="ltr" className="text-[0.6875rem] leading-4 text-muted-foreground">{formatCost(row.cost)}</span> : null}
        </>
      )}
    />
  );
});

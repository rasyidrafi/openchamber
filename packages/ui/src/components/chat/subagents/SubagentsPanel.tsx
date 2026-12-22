import React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

import { formatCost } from '@/components/chat/work-status/subagentCost';
import { SubagentStatusRow } from '@/components/chat/work-status/SubagentStatusRow';
import { useOpenChildSession } from '@/components/chat/work-status/useOpenChildSession';
import { useSubagentRows, type SubagentRow } from '@/components/chat/work-status/useSubagentRows';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { PanelEmptyState } from '@/components/ui/PanelEmptyState';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useSessionUIStore } from '@/sync/session-ui-store';

const VIRTUALIZE_THRESHOLD = 20;
const ESTIMATED_SUBAGENT_ROW_HEIGHT = 48;

function panelRows(rows: SubagentRow[]) {
  const working: SubagentRow[] = [];
  const waiting: SubagentRow[] = [];
  const unknown: SubagentRow[] = [];
  const finished: SubagentRow[] = [];
  for (const row of rows) {
    if (row.blocked || row.asked || row.waitingOnBackground) waiting.push(row);
    else if (row.busy) working.push(row);
    else if (row.finished) finished.push(row);
    else unknown.push(row);
  }
  const groups = [
    ['multirun.overview.status.working', working],
    ['chat.leadDigest.track.waiting', waiting],
    ['gitView.operation.state.unavailable', unknown],
    ['multirun.overview.status.finished', finished],
  ] as const;
  return groups.flatMap(([label, members]) => members.map((row, index) => ({ row, heading: index === 0 ? label : null })));
}

const SubagentEntry: React.FC<{
  row: SubagentRow;
  directory: string | null;
  openChildSession: ((sessionId: string, label: string, childDirectory: string | undefined) => void) | null;
}> = React.memo(({ row, directory, openChildSession }) => {
  const { t } = useI18n();
  const label = row.child.title?.trim() || t('chat.workStatus.subagent.untitled');
  const handleClick = React.useCallback(() => {
    openChildSession?.(row.child.id, label, row.child.directory);
  }, [label, openChildSession, row.child.directory, row.child.id]);
  return (
    <SubagentStatusRow
      row={row}
      directory={directory}
      onClick={openChildSession ? handleClick : undefined}
      ariaLabel={t('chat.workStatus.action.openSubagent', { name: label })}
      panel
    />
  );
});

export const SubagentsPanel: React.FC<{ directory: string | null }> = ({ directory }) => {
  const { t } = useI18n();
  const sessionId = useSessionUIStore((state) => state.currentSessionId);
  const rows = useSubagentRows(sessionId, directory);
  const openChildSession = useOpenChildSession(directory);
  const [scrollElement, setScrollElement] = React.useState<HTMLElement | null>(null);

  const virtualize = rows.length > VIRTUALIZE_THRESHOLD;
  const entries = panelRows(rows);
  const virtualizer = useVirtualizer({
    count: virtualize ? rows.length : 0,
    getScrollElement: () => scrollElement,
    getItemKey: (index) => entries[index]?.row.child.id ?? index,
    estimateSize: () => ESTIMATED_SUBAGENT_ROW_HEIGHT,
    overscan: 6,
    enabled: virtualize && scrollElement !== null,
    initialRect: { width: 420, height: 700 },
  });

  if (!sessionId || rows.length === 0) {
    return (
      <PanelEmptyState
        icon="ai-agent"
        title={t('subagents.panel.empty')}
        description={t('subagents.panel.emptyDescription')}
      />
    );
  }

  const finished = rows.filter((row) => row.finished).length;
  const cost = rows.reduce((sum, row) => sum + row.cost, 0);
  const entry = ({ row, heading }: typeof entries[number]) => (
    <React.Fragment key={row.child.id}>
      {heading ? <h3 className="px-1 pb-1 pt-4 typography-meta text-muted-foreground">{t(heading)}</h3> : null}
      <SubagentEntry row={row} directory={directory} openChildSession={directory ? openChildSession : null} />
    </React.Fragment>
  );

  return (
    <div className="@container flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-4 typography-meta tabular-nums">
        <span dir="auto">{t('subagents.panel.summary', { done: finished, total: rows.length })}</span>
        {cost > 0 ? <span className="text-muted-foreground" dir="ltr">{formatCost(cost)}</span> : null}
      </div>
      <ScrollableOverlay
        ref={setScrollElement}
        outerClassName="min-h-0 flex-1"
        className={cn('px-3 pb-3', virtualize && '[overflow-anchor:none]')}
        disableHorizontal
      >
        {virtualize ? (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
            {virtualizer.getVirtualItems().map((item) => {
              const current = entries[item.index];
              if (!current) return null;
              return (
                <div
                  key={item.key}
                  ref={virtualizer.measureElement}
                  data-index={item.index}
                  style={{
                    position: 'absolute',
                    top: 0,
                    insetInlineStart: 0,
                    width: '100%',
                    transform: `translateY(${item.start}px)`,
                  }}
                >
                  {entry(current)}
                </div>
              );
            })}
          </div>
        ) : (
          entries.map(entry)
        )}
      </ScrollableOverlay>
    </div>
  );
};

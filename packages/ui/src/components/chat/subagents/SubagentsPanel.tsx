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
      showActivity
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
  const virtualizer = useVirtualizer({
    count: virtualize ? rows.length : 0,
    getScrollElement: () => scrollElement,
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
  const openSessionHandler = directory ? openChildSession : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScrollableOverlay
        ref={setScrollElement}
        outerClassName="min-h-0 flex-1"
        className={cn('px-3 py-3', virtualize && '[overflow-anchor:none]')}
        disableHorizontal
      >
        {virtualize ? (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index];
              if (!row) return null;
              return (
                <div
                  key={row.child.id}
                  data-index={item.index}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${item.start}px)`,
                  }}
                >
                  <SubagentEntry row={row} directory={directory} openChildSession={openSessionHandler} />
                </div>
              );
            })}
          </div>
        ) : (
          rows.map((row) => (
            <SubagentEntry key={row.child.id} row={row} directory={directory} openChildSession={openSessionHandler} />
          ))
        )}
      </ScrollableOverlay>
      <div className="flex shrink-0 flex-wrap items-center gap-x-1.5 border-t border-edge px-3 py-2 typography-micro text-muted-foreground">
        <span className="tabular-nums" dir="auto">{t('subagents.panel.summary', { done: finished, total: rows.length })}</span>
        {cost > 0 ? (
          <>
            <span aria-hidden>·</span>
            <span className="tabular-nums" dir="ltr">{formatCost(cost)}</span>
          </>
        ) : null}
      </div>
    </div>
  );
};

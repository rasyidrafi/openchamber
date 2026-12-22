import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const sections = {
  completed: { title: 'lead.completed', icon: null },
  decisions: { title: 'lead.decisions', icon: 'bookmark' },
  goal: { title: 'sessions.sidebar.sections.link.goal', icon: 'target' },
  sources: { title: 'lead.sources', icon: 'file' },
} as const;

export function LeadSection({ kind, count, more, children }: {
  kind: keyof typeof sections; count?: number; more?: boolean; children: () => React.ReactNode;
}) {
  const { t, locale } = useI18n();
  const [expanded, setExpanded] = React.useState(false);
  const section = sections[kind];
  return (
    <section data-lead-section={kind}>
      <h3>
        <button type="button" data-lead-completed={kind === 'completed' ? '' : undefined}
          aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
          className="flex min-h-8 w-full items-center gap-1.5 rounded-md px-2 text-start typography-meta text-foreground hover:bg-interactive-hover/50 pointer-coarse:min-h-11">
          <Icon name={expanded ? 'arrow-down-s' : 'arrow-right-s'} className={cn('size-4 shrink-0 text-muted-foreground', kind !== 'completed' && 'order-last')} aria-hidden="true" />
          {section.icon ? <Icon name={section.icon} className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
          <span className="flex-1">{t(section.title)}</span>
          {count !== undefined ? <bdi className="typography-micro tabular-nums text-muted-foreground">{count.toLocaleString(locale)}{more ? '+' : null}</bdi> : null}
        </button>
      </h3>
      {expanded ? <div className="pb-2">{children()}</div> : null}
    </section>
  );
}

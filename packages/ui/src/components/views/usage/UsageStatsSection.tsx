import React from 'react';

import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import type { Formats } from './usageStatsFormat';

export function UsageSummary({ items }: { items: { label: string; value: string; hint?: string }[] }) {
  return (
    <dl className="oc-tile grid grid-cols-2 gap-y-3 rounded-xl py-4 @min-[36rem]:grid-cols-4">
      {items.map(({ label, value, hint }) => (
        <div key={label} className="min-w-0 border-edge px-4 even:border-s @min-[36rem]:not-first:border-s">
          <dt className="typography-ui-label text-muted-foreground">{label}</dt>
          <dd className="my-1 truncate text-2xl font-semibold tabular-nums text-foreground" title={value}>{value}</dd>
          {hint && <dd className="typography-micro text-muted-foreground">{hint}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function UsageBreakdown({ headers, rows, formats }: {
  headers: [string, string, string, string];
  rows: { key: string; name: React.ReactNode; amount: number; values: [string, string, string] }[];
  formats: Formats;
}) {
  const { t } = useI18n();
  const total = rows.reduce((sum, row) => sum + row.amount, 0);
  const grid = 'grid items-center gap-x-3 gap-y-1 @min-[38rem]:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_repeat(3,minmax(0,0.8fr))]';
  return (
    <div role="table" className="tabular-nums">
      <div role="row" className={cn(grid, 'hidden pb-2 typography-micro text-muted-foreground @min-[38rem]:grid')}>
        <span role="columnheader">{headers[0]}</span>
        <span role="columnheader">{t('usageStats.history.share')}</span>
        {headers.slice(1).map((label) => <span key={label} role="columnheader" className="text-end">{label}</span>)}
      </div>
      {rows.map(({ key, name, amount, values }) => {
        const share = total ? amount / total : 0;
        return (
          <div key={key} role="row" className={cn(grid, 'grid-cols-3 border-t border-edge py-2.5 typography-ui-label')}>
            <div role="rowheader" className="col-span-3 flex min-w-0 items-center gap-2 @min-[38rem]:col-span-1">{name}</div>
            <div role="cell" className="col-span-3 flex items-center gap-2 typography-micro @min-[38rem]:col-span-1">
              <div className="oc-tile h-1.5 flex-1 overflow-hidden rounded-full">
                <div className="h-full rounded-full bg-chart-1" style={{ width: `${share * 100}%` }} />
              </div>
              <span className="min-w-12 text-end">{formats.percent.format(share)}</span>
            </div>
            {values.map((value, i) => (
              <span role="cell" key={headers[i + 1]} className="truncate @min-[38rem]:text-end" title={value}>
                <span className="block truncate typography-micro text-muted-foreground @min-[38rem]:hidden">{headers[i + 1]}</span>{value}
              </span>
            ))}
          </div>
        );
      })}
    </div>
  );
}

export function Section({
  title,
  caption,
  subtitle,
  actions,
  children,
}: {
  title: string;
  caption?: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}): React.ReactNode {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div
        className={cn(
          'flex flex-wrap justify-between gap-x-2 gap-y-1',
          subtitle ? 'items-start' : 'items-baseline',
        )}
      >
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="typography-ui-label font-semibold text-foreground">{title}</h2>
          {subtitle ? <span className="truncate typography-micro text-muted-foreground">{subtitle}</span> : null}
        </div>
        {actions ?? (caption ? <span className="truncate typography-micro text-muted-foreground">{caption}</span> : null)}
      </div>
      {children}
    </section>
  );
}

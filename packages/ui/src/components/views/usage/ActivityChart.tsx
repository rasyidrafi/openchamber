import React from 'react';

import { SettingsChipGroup } from '@/components/sections/shared/SettingsSection';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useActivityTokens } from '@/hooks/useActivityTokens';
import { useI18n } from '@/lib/i18n';
import type { UsageStats } from '@/lib/opencode/session-stats';

import { parseDay, type Formats } from './usageStatsFormat';
import { Section } from './UsageStatsSection';
import { bucketWindowKey, buildActivitySeries } from './usageStatsModel';
import { UsageTrend } from './UsageTrend';

export function ActivityChart({ stats, timeZone, formats, projectDirectory }: {
  stats: UsageStats;
  timeZone: string;
  formats: Formats;
  projectDirectory: string | null;
}): React.ReactNode {
  const { t } = useI18n();
  const [metric, setMetric] = React.useState<'steps' | 'tokens'>('steps');
  const series = React.useMemo(() => buildActivitySeries(stats), [stats]);
  const buckets = React.useMemo(() => series.bars.map(({ from, to }) => ({ from, to })), [series]);
  const tokens = metric === 'tokens';
  const state = useActivityTokens(buckets, projectDirectory, timeZone, tokens);
  const title = t(series.unit === 'week' ? 'usageStats.activity.titleWeekly' : 'usageStats.activity.titleDaily');
  const entries = series.bars.map((bar) => state.entries.get(bucketWindowKey(bar.from, bar.to)));
  const options: { value: 'steps' | 'tokens'; label: string }[] = [
    { value: 'steps', label: t('usageStats.activity.bySteps') },
    { value: 'tokens', label: t('usageStats.activity.byTokens') },
  ];
  return (
    <Section title={title}
      subtitle={`${t('usageStats.metric.activeDays')}: ${formats.integer.format(stats.activeDays)} · ${t('usageStats.metric.streak')}: ${formats.integer.format(stats.streak)}`}
      actions={<SettingsChipGroup value={metric} onChange={setMetric} aria-label={t('usageStats.activity.metric')} options={options} />}
    >
      <UsageTrend title={title} bars={series.bars} formats={formats}
        lines={[{
          label: options[tokens ? 1 : 0].label,
          values: series.bars.map((bar, index) => tokens ? entries[index]?.tokens?.total ?? null : bar.steps),
          integer: true,
          format: tokens ? formats.compact : formats.integer,
          axis: formats.compact,
        }]}
        failed={(i) => Boolean(entries[i]?.error)}
        details={(i) => {
          if (!tokens) return null;
          const value = entries[i]?.tokens;
          if (!value) return t(entries[i]?.error ? 'usageStats.activity.tokenBarFailed' : 'usageStats.activity.tokenBarLoading', {
            date: formats.day.format(parseDay(series.bars[i].start)),
          });
          return t('usageStats.metric.tokensBreakdown', {
            input: formats.compact.format(value.input), output: formats.compact.format(value.output + value.reasoning),
            cache: formats.compact.format(value.cacheRead + value.cacheWrite),
          });
        }}
      />
      {tokens && state.loading ? (
        <span className="flex items-center gap-1.5 typography-micro text-muted-foreground" role="status">
          <Spinner className="size-3" aria-hidden="true" />
          {t('usageStats.activity.tokensProgress', { loaded: formats.integer.format(state.loaded), total: formats.integer.format(state.total) })}
        </span>
      ) : tokens && state.failed > 0 ? (
        <span className="flex flex-wrap items-center gap-x-2 typography-micro" role="alert">
          <span className="text-[var(--status-error)]" title={state.error ?? undefined}>
            {t('usageStats.activity.tokensPartial', { failed: formats.integer.format(state.failed), total: formats.integer.format(state.total) })}
          </span>
          <Button type="button" variant="link" size="xs" onClick={state.retry}>{t('usageStats.error.retry')}</Button>
        </span>
      ) : null}
    </Section>
  );
}

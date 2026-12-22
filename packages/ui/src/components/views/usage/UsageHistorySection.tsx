import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { SettingsChipGroup } from '@/components/sections/shared/SettingsSection';
import { ProviderLogo } from '@/components/ui/ProviderLogo';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import type { I18nKey } from '@/lib/i18n';
import { getProviderModelDisplayName } from '@/lib/modelDisplay';
import { formatDateTimeForPreference, formatTimeForPreference } from '@/lib/timeFormat';
import { useOpenCodeProjectID } from '@/hooks/useOpenCodeProjectID';
import { resolveModelMetadata } from '@/stores/config/metadata';
import { useConfigStore } from '@/stores/useConfigStore';
import { useUIStore } from '@/stores/useUIStore';

import type { Formats } from './usageStatsFormat';
import { Section, UsageBreakdown, UsageSummary } from './UsageStatsSection';
import { UsageTrend } from './UsageTrend';
import { isSameLocalDay, projectDisplayName, type UsageRange } from './usageStatsModel';
import {
  UNATTRIBUTED_GROUP,
  buildHistorySeries,
  chartGroupKeys,
  createPriceLookup,
  groupHistory,
  historyDayRange,
  historyTotals,
  selectHistoryDays,
  type HistoryDimension,
  type HistoryGroup,
  type HistoryMetric,
} from './usageHistoryModel';
import { useUsageHistoryStore, type UsageHistory } from './usageHistoryStore';

const GLOBAL_PROJECT_KEY = 'global';
const CHATS_PROJECT_KEY = 'chats';

const DIMENSIONS: readonly HistoryDimension[] = ['provider', 'model', 'project'];

const DIMENSION_LABEL_KEYS = {
  provider: 'usageStats.history.byProvider',
  model: 'usageStats.history.byModel',
  project: 'usageStats.history.byProject',
} as const satisfies Record<HistoryDimension, I18nKey>;

const CAPTION_KEYS = {
  day: { spend: 'usageStats.history.captionDailyCost', tokens: 'usageStats.history.captionDailyTokens' },
  week: { spend: 'usageStats.history.captionWeeklyCost', tokens: 'usageStats.history.captionWeeklyTokens' },
} as const satisfies Record<'day' | 'week', Record<HistoryMetric, I18nKey>>;

export type HistoryProjectLabel = { id: string; label: string };

function usePriceLookup() {
  const modelsMetadata = useConfigStore((state) => state.modelsMetadata);
  const providers = useConfigStore((state) => state.providers);
  return React.useMemo(
    () => createPriceLookup(
      (providerID, modelID) => resolveModelMetadata(modelsMetadata, providers, providerID, modelID)?.cost,
      modelsMetadata,
    ),
    [modelsMetadata, providers],
  );
}

export function UsageHistorySection({
  range,
  project,
  projectLabels,
  formats,
}: {
  range: UsageRange;
  project: { id: string; path: string } | null;
  projectLabels: readonly HistoryProjectLabel[];
  formats: Formats;
}): React.ReactNode {
  const { t } = useI18n();
  const entry = useUsageHistoryStore((state) => state.entry);
  const providers = useConfigStore((state) => state.providers);
  const timeFormatPreference = useUIStore((state) => state.timeFormatPreference);
  const priceOf = usePriceLookup();
  const [chosenDimension, setDimension] = React.useState<HistoryDimension>('provider');
  const dimension = project !== null && chosenDimension === 'project' ? 'provider' : chosenDimension;
  const history = entry.history;
  const opencodeProjectID = useOpenCodeProjectID(project?.path ?? null);
  const projectKey = project === null
    ? null
    : history?.projects.find((known) => opencodeProjectID !== null && known.opencodeProjectIDs.includes(opencodeProjectID))?.key ?? project.id;

  const view = React.useMemo(() => {
    if (!history) return null;
    const days = historyDayRange(range, history.days[0]?.date ?? null, new Date());
    if (!days) return null;
    const selected = selectHistoryDays(history, days, projectKey);
    if (!selected.length) return null;
    const groups = groupHistory(selected, dimension, priceOf);
    const totals = historyTotals(selected, priceOf);
    const metric: HistoryMetric = totals.cost + totals.estimate > 0 ? 'spend' : 'tokens';
    const series = buildHistorySeries(selected, days, dimension, chartGroupKeys(groups), metric, priceOf);
    return { groups, totals, metric, series };
  }, [dimension, history, priceOf, projectKey, range]);

  const groupLabel = (group: HistoryGroup) => {
    if (group.key === UNATTRIBUTED_GROUP) return t('usageStats.history.unattributed');
    if (group.projectKey === CHATS_PROJECT_KEY) return t('usageStats.history.chats');
    if (group.projectKey !== null) return projectLabel(group.projectKey, history, projectLabels, t('usageStats.history.noProject'));
    const provider = providers.find((entry) => entry.id === group.providerID);
    if (group.modelID !== null) return getProviderModelDisplayName(provider, group.modelID) || group.modelID;
    return provider?.name || group.providerID || '';
  };

  const estimate = (amount: number) => amount > 0
    ? t('usageStats.history.estimate', { estimate: formats.cost.format(amount) }) : '—';
  const dimensionOptions = DIMENSIONS
    .filter((option) => option !== 'project' || project === null)
    .map((option) => ({ value: option, label: t(DIMENSION_LABEL_KEYS[option]) }));
  const tokens = t('usageStats.metric.tokens');
  const billed = t('usageStats.history.totalBilled');
  const estimated = t('usageStats.history.totalEstimated');
  const title = t('usageStats.history.trend');
  const tokenLine = {
    label: tokens, values: view?.series.bars.map((bar) => bar.tokens) ?? [],
    format: formats.compact, axis: formats.compact, integer: true,
  };
  return (
    <>
      {entry.error && <p className="typography-micro text-[var(--status-error)]" role="alert">
        {t('usageStats.history.syncFailed', { error: entry.error })}
      </p>}
      {view ? (
        <>
          <UsageSummary items={[
            { label: billed, value: formats.cost.format(view.totals.cost) },
            { label: estimated, value: estimate(view.totals.estimate) },
            { label: tokens, value: formats.compact.format(view.totals.tokens) },
            { label: t('usageStats.metric.prompts'), value: formats.integer.format(view.totals.prompts) },
          ]} />
          <Section title={title} subtitle={t(CAPTION_KEYS[view.series.unit][view.metric])}>
            <UsageTrend title={title} bars={view.series.bars} formats={formats}
              lines={view.metric === 'tokens' ? [tokenLine] : [tokenLine, {
                label: t('usageStats.metric.cost'), values: view.series.bars.map((bar) => bar.total),
                format: formats.cost, axis: formats.costCompact,
              }]}
              details={(i) => view.series.bars[i].segments.filter((s) => s.value > 0).map(({ key, value }) => {
                const group = view.groups.find((item) => item.key === key);
                return <div key={key} className="flex justify-between gap-2 text-muted-foreground">
                  <span className="truncate">{group ? groupLabel(group) : t('usageStats.history.other')}</span>
                  {(view.metric === 'spend' ? formats.cost : formats.compact).format(value)}
                </div>;
              })}
            />
          </Section>
          <Section title={t('usageStats.history.breakdown')} actions={
            <SettingsChipGroup value={dimension} onChange={setDimension} aria-label={t('usageStats.history.groupBy')} options={dimensionOptions} />
          }>
            <UsageBreakdown formats={formats} headers={[t(DIMENSION_LABEL_KEYS[dimension]), tokens, billed, estimated]}
              rows={view.groups.map((group) => {
                const label = groupLabel(group);
                const hint = [
                  group.estimate > 0 ? t('usageStats.history.estimateHint') : null,
                  group.unpriced > 0 ? t('usageStats.history.unpricedHint', { tokens: formats.compact.format(group.unpriced) }) : null,
                ].filter(Boolean).join(' ');
                return {
                  key: group.key, amount: group.tokens,
                  values: [formats.compact.format(group.tokens), formats.cost.format(group.cost), estimate(group.estimate)],
                  name: <>
                    {group.providerID ? (
                      <ProviderLogo providerId={group.providerID} alt={group.providerID} className="size-4 shrink-0" />
                    ) : (
                      <Icon name={group.projectKey !== null ? 'folder' : 'contract-up-down'} className="size-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate" title={group.modelID ? `${label} · ${group.providerID}` : label}>{label}</span>
                    {hint && <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="cursor-default" tabIndex={0} aria-label={hint}><Icon name="information" className="size-3.5 text-muted-foreground" /></span>
                      </TooltipTrigger>
                      <TooltipContent side="top" className="max-w-72">{hint}</TooltipContent>
                    </Tooltip>}
                  </>,
                };
              })}
            />
          </Section>
        </>
      ) : !entry.error && !entry.loading && !entry.syncing ? (
        <p className="py-6 text-center typography-micro text-muted-foreground">{t('usageStats.history.empty')}</p>
      ) : null}
      <div className="flex min-h-6 items-center gap-1.5 typography-micro text-muted-foreground">
        {entry.syncing || entry.loading ? (
          <span className="flex min-w-0 items-center gap-1.5" role="status">
            <Spinner className="size-3 shrink-0" aria-hidden="true" />
            {t(history?.syncedAt ? 'usageStats.history.syncing' : 'usageStats.history.firstSync')}
          </span>
        ) : history?.syncedAt ? (
          <span>
            {t('usageStats.history.saved', {
              time: isSameLocalDay(history.syncedAt, Date.now())
                ? formatTimeForPreference(history.syncedAt, timeFormatPreference)
                : formatDateTimeForPreference(history.syncedAt, timeFormatPreference, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
            })}
          </span>
        ) : null}
      </div>
    </>
  );
}

function projectLabel(key: string, history: UsageHistory | null, labels: readonly HistoryProjectLabel[], noProject: string): string {
  if (key === GLOBAL_PROJECT_KEY) return noProject;
  const sidebar = labels.find((entry) => entry.id === key);
  if (sidebar) return sidebar.label;
  const known = history?.projects.find((entry) => entry.key === key);
  return known ? projectDisplayName({ label: known.name, path: known.path }) : key;
}

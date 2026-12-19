import { SettingsCardSearch } from '@/components/sections/shared/SettingsCards';
import { SettingsChipGroup } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import type { ModelVisibilityFilter } from './providerAuth';

export function ProviderModelFilters({ query, onQuery, filter, onFilter }: {
  query: string;
  onQuery: (value: string) => void;
  filter: ModelVisibilityFilter;
  onFilter?: (value: ModelVisibilityFilter) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <SettingsCardSearch value={query} onChange={onQuery} placeholder={t('settings.providers.page.models.filterPlaceholder')} compact className="mb-0 min-w-0 flex-1 basis-56" />
      {onFilter ? (
        <SettingsChipGroup<ModelVisibilityFilter>
          aria-label={t('settings.providers.page.models.title')}
          value={filter}
          onChange={onFilter}
          options={[
            { value: 'all', label: t('settings.providers.page.models.filter.all') },
            { value: 'enabled', label: t('settings.providers.page.models.filter.enabled') },
            { value: 'disabled', label: t('settings.providers.page.models.filter.disabled') },
          ]}
        />
      ) : null}
    </div>
  );
}

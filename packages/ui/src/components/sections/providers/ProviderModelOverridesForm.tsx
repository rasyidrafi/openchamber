import React from 'react';
import {
  SettingsSection,
  SETTINGS_FIELDS_STACK_CLASS,
  SETTINGS_HELPER_CLASS,
  SETTINGS_CONTROL_CLUSTER_CLASS,
} from '@/components/sections/shared/SettingsSection';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { CustomProviderModelRow, type ModelCapabilityList, type ModelTextField } from './CustomProviderModelRow';
import {
  buildProviderModelOverrides,
  createAddedModelRow,
  modelDetailAction,
  providerModelOverrideErrors,
  providerModelOverrideRows,
  type ProviderModelOverrideRow,
  type ProviderModelOverrides,
} from './provider-model-overrides';
import type { Model } from '@/lib/opencode/model';
import type { ModelMetadata } from '@/types';
import { editableCapabilities } from './model-capabilities';
import { NO_PRICES } from './model-numbers';
import type { StoredProviderSource } from './stored-provider-entry';
import { orderProviderModels, type ModelVisibilityFilter } from './providerAuth';
import { ProviderModelFilters } from './ProviderModelFilters';

type Props = {
  provider: { id: string; name: string; models: readonly Model[] };
  stored: StoredProviderSource | null;
  hiddenModelIds: ReadonlySet<string> | null;
  catalogModel: (modelId: string) => ModelMetadata | null | undefined;
  visibilityAction: (modelId: string) => React.ReactNode;
  onCancel: () => void;
  onSubmit: (overrides: ProviderModelOverrides) => void | Promise<void>;
};

export const ProviderModelOverridesForm: React.FC<Props> = ({
  provider,
  stored,
  hiddenModelIds,
  catalogModel,
  visibilityAction,
  onCancel,
  onSubmit,
}) => {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [rows, setRows] = React.useState(() => providerModelOverrideRows(provider, stored));
  const [expandedRows, setExpandedRows] = React.useState<Set<string>>(() => new Set());
  const [resetRows, setResetRows] = React.useState<Set<string>>(() => new Set());
  const [query, setQuery] = React.useState('');
  const [filter, setFilter] = React.useState<ModelVisibilityFilter>('all');
  const [errors, setErrors] = React.useState<ReturnType<typeof providerModelOverrideErrors>>([]);

  const updateRow = (index: number, patch: Partial<ProviderModelOverrideRow>) => {
    setRows((previous) => previous.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  };

  const setModel = (index: number, key: ModelTextField, value: string) => {
    // SAFETY: key is a ModelTextField of ModelRow, and value is always a string for those fields.
    updateRow(index, { [key]: value, metadataSource: 'manual' } as Partial<ProviderModelOverrideRow>);
    setErrors((previous) => {
      const next = [...previous];
      next[index] = { ...(next[index] ?? {}), [key]: undefined };
      return next;
    });
  };

  const toggleCapability = (index: number, target: ModelCapabilityList, capability: string) => {
    setRows((previous) => previous.map((row, rowIndex) => {
      if (rowIndex !== index) return row;
      const values = row[target];
      const next = values.includes(capability) ? values.filter((value) => value !== capability) : [...values, capability];
      const field = target === 'inputCapabilities' ? 'input' : 'output';
      return { ...row, [target]: next, capabilitiesKnown: { ...row.capabilitiesKnown, [field]: true }, metadataSource: 'manual' as const };
    }));
  };

  const toggleRow = (row: string) => setExpandedRows((previous) => {
    const next = new Set(previous);
    if (next.has(row)) next.delete(row);
    else next.add(row);
    return next;
  });

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const submittedRows = rows.filter((row) => !resetRows.has(row.row));
    const submittedErrors = providerModelOverrideErrors(submittedRows, t);
    const errorsByRow = new Map(submittedRows.map((row, index) => [row.row, submittedErrors[index]]));
    const validation = rows.map((row) => errorsByRow.get(row.row) ?? {});
    setErrors(validation);
    if (validation.some((entry) => Object.values(entry).some(Boolean))) {
      const invalidRows = rows.filter((_, index) => Object.values(validation[index] ?? {}).some(Boolean)).map((row) => row.row);
      if (invalidRows.length > 0) setExpandedRows((previous) => new Set([...previous, ...invalidRows]));
      setQuery('');
      setFilter('all');
      return;
    }
    setBusy(true);
    try {
      await onSubmit(buildProviderModelOverrides(submittedRows, stored));
    } finally {
      setBusy(false);
    }
  };

  const catalogValues = React.useMemo(() => {
    const values = new Map<string, {
      name?: string;
      contextWindow?: string;
      maxOutputTokens?: string;
      inputPrice?: string;
      outputPrice?: string;
      cacheReadPrice?: string;
      cacheWritePrice?: string;
      variants?: string;
    }>();
    for (const model of provider.models) {
      const base = model.cost.find((entry) => !entry.tier);
      values.set(model.id, {
        name: model.name || undefined,
        contextWindow: model.limit?.context ? String(model.limit.context) : undefined,
        maxOutputTokens: model.limit?.output ? String(model.limit.output) : undefined,
        inputPrice: base ? String(base.input) : undefined,
        outputPrice: base ? String(base.output) : undefined,
        cacheReadPrice: base ? String(base.cache.read) : undefined,
        cacheWritePrice: base ? String(base.cache.write) : undefined,
        variants: model.variants.length > 0 ? model.variants.map((variant) => variant.id).join(', ') : undefined,
      });
    }
    return values;
  }, [provider.models]);

  const visibleRows = orderProviderModels(rows.map((row, index) => ({ id: row.id, name: row.name, row, index })),
    query, hiddenModelIds, filter, ({ row }) => row.origin === 'catalog' ? catalogValues.get(row.id)?.name : undefined);

  return (
    <form onSubmit={handleSubmit} className="space-y-0">
      <SettingsSection
        title={t('settings.providers.page.custom.models.title')}
        contentClassName={SETTINGS_FIELDS_STACK_CLASS}
      >
        <p className={SETTINGS_HELPER_CLASS}>{t('settings.providers.page.models.overrides.info')}</p>
        <ProviderModelFilters query={query} onQuery={setQuery} filter={filter} onFilter={hiddenModelIds ? setFilter : undefined} />
        <div className={SETTINGS_CONTROL_CLUSTER_CLASS}>
          {visibleRows.length === 0 ? <p className={SETTINGS_HELPER_CLASS}>{t('settings.providers.page.models.noModelsMatchFilter')}</p> : null}
          {visibleRows.map(({ row, index }) => {
            const resetting = resetRows.has(row.row);
            const defaults = catalogModel(row.id);
            const action = modelDetailAction(row, stored, defaults === undefined ? undefined : Boolean(defaults), resetting);
            const preview = resetting && defaults ? defaults : undefined;
            return (
            <CustomProviderModelRow
              key={row.row}
              model={preview ? {
                ...row, ...NO_PRICES, ...editableCapabilities(preview.modalities),
                name: '', contextWindow: '', maxOutputTokens: '', variants: '',
                tools: preview.tool_call ?? true, type: preview.modalities?.output?.includes('image') ? 'image' : 'chat',
              } : row}
              resetting={resetting}
              hiddenInPicker={hiddenModelIds?.has(row.id)}
              errors={resetting ? undefined : errors[index]}
              expanded={expandedRows.has(row.row)}
              onToggle={() => toggleRow(row.row)}
              onChange={(key, value) => setModel(index, key, value)}
              onToggleCapability={(target, capability) => toggleCapability(index, target, capability)}
              onToolsChange={(tools) => updateRow(index, { tools, capabilitiesKnown: { ...row.capabilitiesKnown, tools: true }, metadataSource: 'manual' })}
              onImageGenerationChange={(imageGeneration) => updateRow(index, { type: imageGeneration ? 'image' : 'chat' })}
              idReadOnly={row.origin === 'catalog'}
              catalogValues={preview ? {
                name: preview.name,
                contextWindow: preview.limit?.context?.toString(), maxOutputTokens: preview.limit?.output?.toString(),
                inputPrice: preview.cost?.input?.toString(), outputPrice: preview.cost?.output?.toString(),
                cacheReadPrice: preview.cost?.cache_read?.toString(), cacheWritePrice: preview.cost?.cache_write?.toString(),
              } : catalogValues.get(row.id)}
              endAction={row.origin === 'catalog' ? visibilityAction(row.id) : null}
              detailAction={action === 'reset' ? (
                <Button variant="outline" size="xs" className="!font-normal" disabled={busy}
                  onClick={() => setResetRows((previous) => new Set(previous).add(row.row))}
                >
                  {t('settings.providers.page.models.overrides.reset')}
                </Button>
              ) : action === 'remove' ? (
                <Button variant="destructive" size="xs" className="!font-normal" disabled={busy} onClick={() => {
                  setRows((previous) => previous.filter((_, rowIndex) => rowIndex !== index));
                  setErrors((previous) => previous.filter((_, rowIndex) => rowIndex !== index));
                }}>
                  {t('settings.providers.page.custom.models.remove')}
                </Button>
              ) : null}
            />
            );
          })}
        </div>
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="!font-normal"
          onClick={() => {
            const row = createAddedModelRow();
            setQuery('');
            setFilter('all');
            setRows((previous) => [...previous, row]);
            setErrors((previous) => [...previous, {}]);
            setExpandedRows((previous) => new Set([...previous, row.row]));
          }}
        >
          <Icon name="add" className="size-3.5" />
          {t('settings.providers.page.custom.models.add')}
        </Button>
      </SettingsSection>

      <div className="flex flex-wrap items-center gap-2 py-4">
        <Button type="button" variant="outline" size="xs" className="!font-normal" onClick={onCancel} disabled={busy}>
          {t('settings.providers.page.custom.actions.back')}
        </Button>
        <Button type="submit" size="xs" className="!font-normal" disabled={busy}>
          {busy
            ? t('settings.providers.page.actions.saving')
            : t('settings.providers.page.models.overrides.save')}
        </Button>
      </div>
    </form>
  );
};

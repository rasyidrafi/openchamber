import React from 'react';
import {
  SettingsCheckboxRow,
  SETTINGS_FIELD_LABEL_CLASS,
  SETTINGS_HELPER_CLASS,
  SETTINGS_ICON_BUTTON_CLASS,
} from '@/components/sections/shared/SettingsSection';
import { SettingsInfoHint } from '@/components/sections/shared/SettingsInfoHint';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { formatGoalTokens } from '@/lib/sessionGoalMetadata';
import { cn } from '@/lib/utils';
import type { ModelFieldErrors, ModelRow } from './custom-provider-form';
import type { ModelPriceField } from './model-numbers';
import { MODEL_CAPABILITIES } from './model-capabilities';

export type ModelTextField = 'id' | 'name' | 'variants' | 'contextWindow' | 'maxOutputTokens' | ModelPriceField;
export type ModelCapabilityList = 'inputCapabilities' | 'outputCapabilities';

type Props = {
  model: ModelRow;
  errors?: ModelFieldErrors;
  expanded: boolean;
  onToggle?: () => void;
  onChange: (key: ModelTextField, value: string) => void;
  onToggleCapability: (target: ModelCapabilityList, capability: string) => void;
  onToolsChange: (tools: boolean) => void;
  onImageGenerationChange: (imageGeneration: boolean) => void;
  onRemove?: () => void;
  idReadOnly?: boolean;
  catalogValues?: Partial<Record<ModelTextField, string>>;
  endAction?: React.ReactNode;
  detailAction?: React.ReactNode;
  resetting?: boolean;
  hiddenInPicker?: boolean;
};

const PRICE_FIELDS = [
  { field: 'inputPrice', labelKey: 'settings.providers.page.custom.models.inputPrice' },
  { field: 'outputPrice', labelKey: 'settings.providers.page.custom.models.outputPrice' },
  { field: 'cacheReadPrice', labelKey: 'settings.providers.page.custom.models.cacheReadPrice' },
  { field: 'cacheWritePrice', labelKey: 'settings.providers.page.custom.models.cacheWritePrice' },
] as const;

const positive = (value: string): number | null => {
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
};

export const ProviderModelSummary: React.FC<Pick<ModelRow, 'id' | 'name' | 'contextWindow' | 'maxOutputTokens' | 'inputCapabilities' | 'tools'>> = ({
  id, name, contextWindow, maxOutputTokens, inputCapabilities, tools,
}) => {
  const { t } = useI18n();
  const title = name.trim() || id.trim() || t('settings.providers.page.custom.models.untitled');
  const context = positive(contextWindow);
  const output = positive(maxOutputTokens);
  const summary = [
    context ? t('settings.providers.page.custom.discovery.contextValue', { value: formatGoalTokens(context) }) : null,
    output ? t('settings.providers.page.custom.discovery.outputValue', { value: formatGoalTokens(output) }) : null,
    inputCapabilities.filter((capability) => capability !== 'text').join(', '),
    tools ? null : t('settings.providers.page.custom.models.toolsOff'),
  ].filter(Boolean).join(' · ');
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="flex min-w-0 items-baseline gap-2">
        <span className={cn('truncate', SETTINGS_FIELD_LABEL_CLASS, !name.trim() && !id.trim() && 'text-muted-foreground')} title={title}>{title}</span>
        {name.trim() && id.trim() && name.trim() !== id.trim() ? (
          <span className="truncate font-mono text-xs text-muted-foreground" title={id}>{id}</span>
        ) : null}
      </span>
      {summary ? <span className={cn('truncate', SETTINGS_HELPER_CLASS)}>{summary}</span> : null}
    </span>
  );
};

export const CustomProviderModelRow: React.FC<Props> = ({
  model,
  errors,
  expanded,
  onToggle,
  onChange,
  onToggleCapability,
  onToolsChange,
  onImageGenerationChange,
  onRemove,
  idReadOnly = false,
  catalogValues,
  endAction,
  detailAction,
  resetting,
  hiddenInPicker,
}) => {
  const { t } = useI18n();
  const editorId = React.useId();

  const fieldError = (message?: string) => (
    message ? <p className="mt-1 typography-meta text-[var(--status-error)]">{message}</p> : null
  );

  const placeholderFor = (field: ModelTextField, fallback: string): string => (
    catalogValues?.[field] ?? fallback
  );

  return (
    <div className="border-b border-edge last:border-b-0">
      <div className={cn('flex items-center gap-1 py-1', hiddenInPicker && 'opacity-50')}>
        <button
          type="button"
          onClick={onToggle}
          disabled={!onToggle}
          aria-expanded={expanded}
          aria-controls={editorId}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1.5 text-start hover:bg-[var(--interactive-hover)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--interactive-focus-ring)]"
        >
          <Icon
            name="arrow-right-s"
            className={cn('size-4 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-90 rtl:-rotate-90')}
            aria-hidden
          />
          <ProviderModelSummary
            {...model}
            name={model.name.trim() || catalogValues?.name || ''}
            contextWindow={model.contextWindow || catalogValues?.contextWindow || ''}
            maxOutputTokens={model.maxOutputTokens || catalogValues?.maxOutputTokens || ''}
          />
        </button>
        {endAction}
        {onRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={SETTINGS_ICON_BUTTON_CLASS}
            onClick={onRemove}
            aria-label={t('settings.providers.page.custom.models.remove')}
          >
            <Icon name="delete-bin" className="size-4" />
          </Button>
        ) : null}
      </div>

      {expanded ? (
        <fieldset id={editorId} disabled={resetting} className="min-w-0 space-y-3 pb-4 ps-7 pe-1 pt-1">
          <div className="grid grid-cols-1 gap-2 @xl:grid-cols-2">
            <div>
              <label className={SETTINGS_FIELD_LABEL_CLASS}>{t('settings.providers.page.custom.models.idLabel')}</label>
              <Input
                value={model.id}
                onChange={(event) => onChange('id', event.target.value)}
                placeholder={t('settings.providers.page.custom.models.idPlaceholder')}
                className="mt-1 h-8 rounded-md px-3 font-mono text-xs"
                aria-invalid={Boolean(errors?.id)}
                aria-label={t('settings.providers.page.custom.models.idLabel')}
                readOnly={idReadOnly}
                disabled={idReadOnly}
              />
              {fieldError(errors?.id)}
            </div>
            <div>
              <label className={SETTINGS_FIELD_LABEL_CLASS}>{t('settings.providers.page.custom.models.nameLabel')}</label>
              <Input
                value={model.name}
                onChange={(event) => onChange('name', event.target.value)}
                placeholder={placeholderFor('name', t('settings.providers.page.custom.models.namePlaceholder'))}
                className="mt-1 h-8 rounded-md px-3"
                aria-invalid={Boolean(errors?.name)}
                aria-label={t('settings.providers.page.custom.models.nameLabel')}
              />
              {fieldError(errors?.name)}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 @xl:grid-cols-2">
            <div>
              <label className={SETTINGS_FIELD_LABEL_CLASS}>{t('settings.providers.page.custom.models.contextWindow')}</label>
              <Input
                inputMode="numeric"
                value={model.contextWindow}
                onChange={(event) => onChange('contextWindow', event.target.value)}
                placeholder={placeholderFor('contextWindow', '128000')}
                className="mt-1 h-8 rounded-md px-3 font-mono text-xs"
                aria-invalid={Boolean(errors?.contextWindow)}
                aria-label={t('settings.providers.page.custom.models.contextWindow')}
              />
              {fieldError(errors?.contextWindow)}
            </div>
            <div>
              <label className={SETTINGS_FIELD_LABEL_CLASS}>{t('settings.providers.page.custom.models.maxOutputTokens')}</label>
              <Input
                inputMode="numeric"
                value={model.maxOutputTokens}
                onChange={(event) => onChange('maxOutputTokens', event.target.value)}
                placeholder={placeholderFor('maxOutputTokens', '16384')}
                className="mt-1 h-8 rounded-md px-3 font-mono text-xs"
                aria-invalid={Boolean(errors?.maxOutputTokens)}
                aria-label={t('settings.providers.page.custom.models.maxOutputTokens')}
              />
              {fieldError(errors?.maxOutputTokens)}
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-1">
              <span className={SETTINGS_FIELD_LABEL_CLASS}>{t('settings.providers.page.custom.models.prices')}</span>
              <SettingsInfoHint>{t('settings.providers.page.custom.models.pricesInfo')}</SettingsInfoHint>
            </div>
            <div className="grid grid-cols-1 gap-2 @xl:grid-cols-2">
              {PRICE_FIELDS.map(({ field, labelKey }) => (
                <div key={field}>
                  <label className={SETTINGS_FIELD_LABEL_CLASS}>{t(labelKey)}</label>
                  <Input
                    inputMode="decimal"
                    value={model[field]}
                    onChange={(event) => onChange(field, event.target.value)}
                    placeholder={catalogValues?.[field] ?? ''}
                    className="mt-1 h-8 rounded-md px-3 font-mono text-xs"
                    aria-invalid={Boolean(errors?.[field])}
                    aria-label={t(labelKey)}
                  />
                  {fieldError(errors?.[field])}
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center gap-1">
              <label className={SETTINGS_FIELD_LABEL_CLASS}>{t('settings.providers.page.custom.models.variantsLabel')}</label>
              <SettingsInfoHint>{t('settings.providers.page.custom.models.variantsInfo')}</SettingsInfoHint>
            </div>
            <Input
              value={model.variants}
              onChange={(event) => onChange('variants', event.target.value)}
              placeholder={placeholderFor('variants', t('settings.providers.page.custom.models.variantsPlaceholder'))}
              className="mt-1 h-8 rounded-md px-3 font-mono text-xs"
              aria-label={t('settings.providers.page.custom.models.variantsLabel')}
            />
          </div>

          {(['inputCapabilities', 'outputCapabilities'] as const).map((target) => (
            <div key={target} className="space-y-1">
              <span className={SETTINGS_FIELD_LABEL_CLASS}>
                {target === 'inputCapabilities'
                  ? t('settings.providers.page.custom.models.inputCapabilities')
                  : t('settings.providers.page.custom.models.outputCapabilities')}
              </span>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {MODEL_CAPABILITIES.map((capability) => (
                  <SettingsCheckboxRow
                    key={capability}
                    checked={model[target].includes(capability)}
                    onChange={() => onToggleCapability(target, capability)}
                    label={capability}
                    ariaLabel={capability}
                  />
                ))}
              </div>
            </div>
          ))}

          <SettingsCheckboxRow
            checked={model.type === 'image'}
            onChange={onImageGenerationChange}
            label={t('settings.providers.page.custom.models.imageGeneration')}
            ariaLabel={t('settings.providers.page.custom.models.imageGeneration')}
          />

          <SettingsCheckboxRow
            checked={model.tools}
            onChange={onToolsChange}
            label={t('settings.providers.page.custom.models.tools')}
            ariaLabel={t('settings.providers.page.custom.models.tools')}
          />

          {detailAction}
          {model.metadataSource === 'models.dev' || model.metadataSource === 'provider-api' ? (
            <p className={SETTINGS_HELPER_CLASS}>
              {model.metadataSource === 'models.dev'
                ? t('settings.providers.page.custom.discovery.source.models.dev')
                : t('settings.providers.page.custom.discovery.source.provider-api')}
            </p>
          ) : null}
        </fieldset>
      ) : null}
    </div>
  );
};

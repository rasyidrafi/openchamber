import React from 'react';
import { useLatestRef } from '@/hooks/useLatestRef';
import { useLibraryEditorLifetime, useLibraryRead } from '@/hooks/useLibraryRead';
import { Button } from '@/components/ui/button';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { Textarea } from '@/components/ui/textarea';
import { useI18n } from '@/lib/i18n';
import { promptAdapter } from '@/lib/settings/library-bulk-prompts';
import { listLibraryText, readLibraryText, reviewFailedLibraryText, summarizeLibraryText, writeLibraryText } from '@/lib/settings/library-bulk-text';
import { libraryTargetKey, type LibraryBulkProps } from '@/lib/settings/library-target';
import { resolveScopedField } from '@/lib/settings/scoped-field';
import { SettingsSection } from './SettingsSection';
import { ScopedFieldLayers } from './ScopedFieldLayers';

type Props = LibraryBulkProps & { kind: 'magic-prompts'; field: { id: string; title: string; info: string; description?: string; settingsItem: string; required?: boolean } };
type Rows = Awaited<ReturnType<typeof readLibraryText>>;
type Writes = Awaited<ReturnType<typeof writeLibraryText>>;
type Outcome = Writes & { matching: Writes['saved']; review?: Rows };

export function LibraryBulkText(props: Props) {
  const { targets, blocked, field } = props;
  const { t } = useI18n();
  const { confirm, dialog } = useConfirmDialog();
  const scope = libraryTargetKey(targets);
  const live = useLatestRef({ props, scope });
  const clearDirtyOnClose = React.useCallback(() => live.current.props.setDirty(false), [live]);
  const mounted = useLibraryEditorLifetime(clearDirtyOnClose);

  const selection = field.id;
  const [draft, setDraft] = React.useState<{ scope: string; text: string | null }>();
  const editing = draft !== undefined;
  const [busy, setBusy] = React.useState(false);
  const applying = React.useRef(false);
  const [outcome, setOutcome] = React.useState<Outcome>();
  const stale = draft !== undefined && draft.scope !== scope;
  const readCatalog = React.useCallback(async () => ({ scope, data: await listLibraryText(promptAdapter, live.current.props.targets) }), [scope, live]);
  const { value: catalog, reload } = useLibraryRead(editing || targets.length === 0 ? null : readCatalog);
  const data = catalog?.scope === scope ? catalog.data : undefined;
  const readSnapshot = React.useCallback(async () => ({ catalog: data, id: selection, rows: await readLibraryText(promptAdapter, data?.listed ?? [], selection) }), [data, selection]);
  const { value: snapshot } = useLibraryRead(data?.items.has(selection) ? readSnapshot : null);
  const rows = snapshot?.catalog === data && snapshot?.id === selection ? snapshot.rows : undefined;
  const summary = rows && summarizeLibraryText(rows);
  const resolution = rows && resolveScopedField(rows.map((row) => {
    const owner = { id: row.target.machine ?? 'local', label: row.target.label };
    return row.status === 'ready' ? { ...owner, status: row.status, value: row.text, source: row.source ?? 'environment' } : { ...owner, status: row.status };
  }));
  const reviewed = outcome?.review && summarizeLibraryText(outcome.review);
  const destinations = outcome?.failed.length ? (reviewed && reviewed.status !== 'unavailable' ? reviewed.readable : []) : (summary && summary.status !== 'unavailable' && draft
    ? summary.readable.filter((row) => draft.text === null ? row.canReset : row.text !== draft.text)
    : []);
  const resetDestinations = summary && summary.status !== 'unavailable' ? summary.readable.filter((row) => row.canReset) : [];
  const resetLabel = t(targets[0]?.directory ? 'settings.magicPrompts.page.actions.removeProjectOverride' : 'settings.magicPrompts.page.actions.resetToDefault');

  const changeDraft = (text: string) => {
    props.setDirty(true);
    setOutcome(undefined);
    setDraft({ scope, text });
  };

  const discard = () => {
    props.setDirty(false);
    setDraft(undefined);
    setOutcome(undefined);
    if (outcome || stale) reload();
  };

  const finish = (result: Outcome) => {
    if (!mounted.current) return;
    setOutcome(result);
    if (result.failed.length === 0) {
      live.current.props.setDirty(false);
      setDraft(undefined);
      reload();
    }
  };

  const run = async (operation: (assertCurrent: () => void) => Promise<void>) => {
    if (applying.current || stale) return;
    applying.current = true;
    setBusy(true);
    const assertCurrent = () => {
      if (!mounted.current || live.current.scope !== scope) throw new Error('Library scope changed');
      props.assertCurrent();
      live.current.props.assertCurrent();
    };
    try {
      await operation(assertCurrent);
    } finally {
      applying.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const apply = async (reset = false) => {
    const rows = reset ? resetDestinations : destinations;
    if ((!reset && !draft) || blocked || rows.length === 0) return;
    const text = reset ? null : draft?.text ?? null;
    if (reset) {
      props.setDirty(true);
      setDraft({ scope, text });
      setOutcome(undefined);
    }
    await run(async (assertCurrent) => {
      const action = text === null ? resetLabel : t('settings.libraryText.apply', { count: rows.length });
      const message = [...(text === null ? [] : [t('settings.libraryText.confirm'), '']), ...rows.map(({ target }) => target.label)].join('\n');
      if (!await confirm({ title: action, message, action, destructive: text === null })) {
        if (reset && mounted.current) discard();
        return;
      }
      const result = await writeLibraryText(promptAdapter, selection, text, rows, assertCurrent);
      finish({ saved: [...(outcome?.saved ?? []), ...result.saved], failed: result.failed, matching: outcome?.matching ?? [] });
    });
  };

  const reviewFailed = async () => {
    if (!draft || !outcome?.failed.length) return;
    await run(async (assertCurrent) => {
      const { matching, remaining } = await reviewFailedLibraryText(promptAdapter, selection, draft.text, outcome.failed, assertCurrent);
      const matched = new Set(matching.map(({ target }) => target.machine));
      finish({
        saved: outcome.saved,
        matching: [...outcome.matching, ...matching],
        failed: outcome.failed.filter(({ target }) => !matched.has(target.machine)),
        review: remaining,
      });
    });
  };

  const listFailures = data?.listed.filter(({ items }) => items === null) ?? [];
  const errorClass = 'rounded-md bg-[var(--status-error-background)] p-3 text-[var(--status-error-text)]';
  const hasSelection = data?.items.has(selection);
  const requiredError = field.required && typeof draft?.text === 'string' && !draft.text.trim();

  const body = (
    <div className="space-y-3">
      {!blocked && (!data || (hasSelection && !rows)) ? <p role="status" className="text-muted-foreground">{t('common.loading')}</p> : null}
      {data && data.items.size === 0 && listFailures.length === 0 && <p>{t('settings.libraryText.none')}</p>}
      {listFailures.length > 0 && (
        <div role="status" className={errorClass}>
          {listFailures.map(({ target }) => <p key={target.machine}><bdi>{target.label}</bdi>: {t('common.unavailable')}</p>)}
        </div>
      )}
      {rows && !outcome?.failed.length && summary?.status === 'unavailable' && (
        <ul className="oc-tile space-y-3 rounded-lg p-3">
          {rows.filter((row) => row.status !== 'ready').map((row) => (
            <li key={row.target.machine} className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span dir="auto" className="font-medium">{row.target.label}</span>
              </div>
              <p className="typography-meta text-muted-foreground">{t(row.status === 'missing' ? 'settings.libraryText.missing' : 'common.unavailable')}</p>
            </li>
          ))}
        </ul>
      )}
      {!draft && (listFailures.length > 0 || summary?.status === 'unavailable') && (
        <Button variant="outline" onClick={reload}>{t('common.image.retry')}</Button>
      )}
      <Textarea className="min-h-[220px] font-mono text-sm" value={draft?.text ?? (summary?.status === 'same' ? summary.text : '')}
        placeholder={summary?.status === 'mixed' ? t('settings.library.scope.mixed') : (blocked || summary?.status === 'unavailable') && draft === undefined ? t('common.unavailable') : undefined}
        readOnly={blocked || busy || stale || draft?.text === null || !!outcome?.failed.length || !resolution?.writable} aria-label={field.title}
        onChange={(event) => changeDraft(event.target.value)} />
      {requiredError && <p className="typography-micro text-[var(--status-error)]">{t('settings.magicPrompts.page.validation.visiblePromptRequired')}</p>}
      {stale && <p role="status" className={errorClass}>{t('settings.libraryText.scopeChanged')}</p>}
      {outcome && (
        <div role="status" className={outcome.failed.length ? errorClass : 'text-muted-foreground'}>
          {outcome.saved.map(({ target }) => <p key={target.machine}><bdi>{target.label}</bdi>: {t('settings.common.status.saved')}</p>)}
          {outcome.matching.map(({ target }) => <p key={target.machine}><bdi>{target.label}</bdi>: {t('settings.libraryText.matches')}</p>)}
          {outcome.failed.map(({ target }) => <p key={target.machine}><bdi>{target.label}</bdi>: {t('settings.libraryText.failed')}</p>)}
        </div>
      )}
      {!!outcome?.review?.length && (
        <div className="space-y-2">
          <p>{t('settings.libraryText.reviewCurrent')}</p>
          <ul className="oc-tile space-y-3 rounded-lg p-3">
            {outcome.review.map((row) => (
              <li key={row.target.machine} className="min-w-0 space-y-1">
                <span dir="auto" className="font-medium">{row.target.label}</span>
                {row.status === 'ready' ? (
                  <div dir="auto" className="oc-ui-start-align max-h-32 overflow-y-auto whitespace-pre-wrap break-words typography-meta">{row.text || t('settings.libraryText.empty')}</div>
                ) : <p className="typography-meta text-muted-foreground">{t(row.status === 'missing' ? 'settings.libraryText.missing' : 'common.unavailable')}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {draft ? <Button variant="outline" disabled={busy} onClick={discard}>{t(outcome?.failed.length ? 'settings.libraryText.keep' : 'dialog.common.actions.cancel')}</Button> : (
          <Button size="sm" variant="outline" disabled={busy || blocked || resetDestinations.length === 0} onClick={() => void apply(true)}>{resetLabel}</Button>
        )}
        {outcome?.failed.length && destinations.length === 0 ? (
          <Button disabled={busy || stale || blocked} onClick={() => void reviewFailed()}>{t('settings.libraryText.retryFailed')}</Button>
        ) : (
          <Button size="sm" disabled={busy || stale || blocked || destinations.length === 0 || !!requiredError} onClick={() => void apply()}>{draft?.text === null ? resetLabel : t('settings.magicPrompts.page.actions.save')}</Button>
        )}
      </div>
      {dialog}
    </div>
  );
  return <SettingsSection title={field.title} info={field.info} description={field.description} settingsItem={field.settingsItem}
    className="group/scoped-field" titleAccessory={resolution && <ScopedFieldLayers field={resolution} format={(text) => text} />}>
    {body}
  </SettingsSection>;
}

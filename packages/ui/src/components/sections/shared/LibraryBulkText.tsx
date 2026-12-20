import React from 'react';
import { useLatestRef } from '@/hooks/useLatestRef';
import { useLibraryEditorLifetime, useLibraryRead } from '@/hooks/useLibraryRead';
import { Button } from '@/components/ui/button';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useI18n } from '@/lib/i18n';
import { promptAdapter } from '@/lib/settings/library-bulk-prompts';
import { skillAdapter } from '@/lib/settings/library-bulk-skills';
import { snippetAdapter } from '@/lib/settings/library-bulk-snippets';
import { listLibraryText, readLibraryText, reviewFailedLibraryText, summarizeLibraryText, writeLibraryText } from '@/lib/settings/library-bulk-text';
import { libraryTargetKey, type LibraryBulkProps } from '@/lib/settings/library-target';
import { SETTINGS_SELECT_ROW_TRIGGER_CLASS, SettingsFieldRow } from './SettingsSection';

const adapters = { 'magic-prompts': promptAdapter, snippets: snippetAdapter, skills: skillAdapter };

type Props = LibraryBulkProps & { kind: keyof typeof adapters };
type Rows = Awaited<ReturnType<typeof readLibraryText>>;
type Writes = Awaited<ReturnType<typeof writeLibraryText>>;
type Outcome = Writes & { matching: Writes['saved']; review?: Rows };

export function LibraryBulkText(props: Props) {
  return <BulkTextEditor key={props.kind} {...props} />;
}

function BulkTextEditor(props: Props) {
  const { kind, targets, blocked } = props;
  const adapter = adapters[kind];
  const { t } = useI18n();
  const { confirm, dialog } = useConfirmDialog();
  const scope = libraryTargetKey(targets);
  const live = useLatestRef({ props, scope });
  const clearDirtyOnClose = React.useCallback(() => live.current.props.setDirty(false), [live]);
  const mounted = useLibraryEditorLifetime(clearDirtyOnClose);

  const [selection, setSelection] = React.useState('');
  const [inspect, setInspect] = React.useState(false);
  const [draft, setDraft] = React.useState<{ scope: string; text: string; chosen: boolean }>();
  const editing = draft !== undefined;
  const [busy, setBusy] = React.useState(false);
  const applying = React.useRef(false);
  const [outcome, setOutcome] = React.useState<Outcome>();
  const stale = draft !== undefined && draft.scope !== scope;
  const readCatalog = React.useCallback(async () => ({ scope, data: await listLibraryText(adapter, live.current.props.targets) }), [adapter, scope, live]);
  const { value: catalog, reload } = useLibraryRead(editing ? null : readCatalog);
  const data = catalog?.scope === scope ? catalog.data : undefined;
  const readSnapshot = React.useCallback(async () => ({ catalog: data, id: selection, rows: await readLibraryText(adapter, data?.listed ?? [], selection) }), [adapter, data, selection]);
  const { value: snapshot } = useLibraryRead(data?.items.has(selection) ? readSnapshot : null);
  const rows = snapshot?.catalog === data && snapshot?.id === selection ? snapshot.rows : undefined;
  const summary = rows && summarizeLibraryText(rows);
  const reviewed = outcome?.review && summarizeLibraryText(outcome.review);
  const destinations = outcome?.failed.length ? (reviewed && reviewed.status !== 'unavailable' ? reviewed.readable : []) : (summary && summary.status !== 'unavailable' && draft?.chosen
    ? summary.readable.filter((row) => row.text !== draft.text)
    : []);

  const changeDraft = (text: string, chosen = true) => {
    props.setDirty(true);
    setOutcome(undefined);
    setDraft({ scope, text, chosen });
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

  const apply = async () => {
    if (!draft || destinations.length === 0) return;
    await run(async (assertCurrent) => {
      const action = t('settings.libraryText.apply', { count: destinations.length });
      if (!await confirm({ title: action, message: t('settings.libraryText.confirm'), action })) return;
      const result = await writeLibraryText(adapter, selection, draft.text, destinations, assertCurrent);
      finish({ saved: [...(outcome?.saved ?? []), ...result.saved], failed: result.failed, matching: outcome?.matching ?? [] });
    });
  };

  const reviewFailed = async () => {
    if (!draft || !outcome?.failed.length) return;
    await run(async (assertCurrent) => {
      const { matching, remaining } = await reviewFailedLibraryText(adapter, selection, draft.text, outcome.failed, assertCurrent);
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
  const selectedLabel = data?.items.get(selection);
  const hasSelection = selectedLabel !== undefined;

  return (
    <div className="space-y-3">
      <SettingsFieldRow label={t('settings.libraryText.item')}>
        <Select value={hasSelection ? selection : ''} disabled={busy || !!draft || !data?.items.size} onValueChange={(value) => {
          setSelection(value);
          setOutcome(undefined);
          setInspect(false);
        }}>
          <SelectTrigger className={SETTINGS_SELECT_ROW_TRIGGER_CLASS} aria-label={t('settings.libraryText.item')}>
            <SelectValue placeholder={t('settings.libraryText.choose')}>
              {hasSelection ? <span dir="auto" className="truncate">{selectedLabel}</span> : t('settings.libraryText.choose')}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>{Array.from(data?.items ?? [], ([id, label]) => <SelectItem key={id} value={id}><span dir="auto">{label}</span></SelectItem>)}</SelectContent>
        </Select>
      </SettingsFieldRow>
      {!data || (hasSelection && !rows) ? <p role="status" className="text-muted-foreground">{t('common.loading')}</p> : null}
      {data && data.items.size === 0 && listFailures.length === 0 && <p>{t('settings.libraryText.none')}</p>}
      {listFailures.length > 0 && (
        <div role="status" className={errorClass}>
          {listFailures.map(({ target }) => <p key={target.machine}><bdi>{target.label}</bdi>: {t('common.unavailable')}</p>)}
        </div>
      )}
      {summary && !outcome?.failed.length && (
        <SettingsFieldRow label={t(summary.status === 'same' ? 'settings.libraryText.same' : summary.status === 'mixed' ? 'settings.libraryText.mixed' : 'common.unavailable')}>
          <Button variant="outline" aria-expanded={inspect} onClick={() => setInspect(!inspect)}>{t('settings.libraryText.compare')}</Button>
        </SettingsFieldRow>
      )}
      {rows && !outcome?.failed.length && (inspect || summary?.status === 'unavailable') && (
        <ul className="oc-tile space-y-3 rounded-lg p-3">
          {rows.filter((row) => inspect || row.status !== 'ready').map((row) => (
            <li key={row.target.machine} className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span dir="auto" className="font-medium">{row.target.label}</span>
                {row.status === 'ready' && summary?.status !== 'unavailable' && (
                  <Button size="sm" variant="outline" disabled={!!outcome?.failed.length || busy} onClick={() => changeDraft(row.text)}>{t('settings.libraryText.use')}</Button>
                )}
              </div>
              {row.status === 'ready' ? (
                <div dir="auto" className="oc-ui-start-align max-h-32 overflow-y-auto whitespace-pre-wrap break-words typography-meta">{row.text || t('settings.libraryText.empty')}</div>
              ) : <p className="typography-meta text-muted-foreground">{t(row.status === 'missing' ? 'settings.libraryText.missing' : 'common.unavailable')}</p>}
            </li>
          ))}
        </ul>
      )}
      {!draft && (listFailures.length > 0 || summary?.status === 'unavailable') && (
        <Button variant="outline" onClick={reload}>{t('common.image.retry')}</Button>
      )}
      {!draft && summary && summary.status !== 'unavailable' && (
        <Button variant="outline" onClick={() => changeDraft(summary.status === 'same' ? summary.text : '', summary.status === 'same')}>{t('settings.libraryText.edit')}</Button>
      )}
      {draft && (
        <Textarea className="min-h-32" value={draft.text} readOnly={busy || stale || !!outcome?.failed.length} aria-label={t('settings.libraryText.edit')} onChange={(event) => changeDraft(event.target.value)} />
      )}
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
      {draft && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={discard}>{t(outcome?.failed.length ? 'settings.libraryText.keep' : 'dialog.common.actions.cancel')}</Button>
          {outcome?.failed.length && destinations.length === 0 ? (
            <Button disabled={busy || stale || blocked} onClick={() => void reviewFailed()}>{t('settings.libraryText.retryFailed')}</Button>
          ) : (
            <Button disabled={busy || stale || blocked || destinations.length === 0} onClick={() => void apply()}>{t('settings.libraryText.apply', { count: destinations.length })}</Button>
          )}
        </div>
      )}
      {dialog}
    </div>
  );
}

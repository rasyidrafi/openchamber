import React from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsChipGroup, SettingsSection, SettingsStackedField } from '@/components/sections/shared/SettingsSection';
import { ScopedFieldLayers } from '@/components/sections/shared/ScopedFieldLayers';
import { useI18n } from '@/lib/i18n';
import type { LibraryPageTargets } from '@/hooks/useLibraryBulkScope';
import { useLibraryEditorLifetime, useLibraryRead } from '@/hooks/useLibraryRead';
import { resolveScopedField, type ScopedFieldEntry } from '@/lib/settings/scoped-field';
import { aliasesAcross, previewLocalSnippet, readEnvironmentSnippet, saveEnvironmentSnippet, snippetScopeOf, type SnippetFieldPatch, type SnippetFieldRow, type SnippetFields } from '@/lib/settings/library-snippet-fields';
import { useSnippetsStore } from '@/stores/useSnippetsStore';
import { SnippetAliasesField } from './SnippetAliasesField';

type Scope = NonNullable<React.ContextType<typeof LibraryPageTargets>>;
type AliasChanges = Record<string, { operation: 'add' | 'remove'; alias: string }>;

function resolve<T>(rows: readonly SnippetFieldRow[], valueOf: (value: SnippetFields) => T, metadata = false) {
  return resolveScopedField(rows.map((row): ScopedFieldEntry<T> => {
    const scope = { id: row.target.machine ?? 'local', label: row.target.label };
    return 'data' in row ? { ...scope, value: valueOf(row.data), source: row.scope === 'project' ? 'project' : 'environment',
      status: metadata && !row.data.metadataWritable ? 'readOnly' : row.status } : { ...scope, status: row.status };
  }));
}

function changesFor(data: SnippetFields, draft: SnippetFieldPatch): SnippetFieldPatch {
  const existing = new Set(data.aliases.map((alias) => alias.toLowerCase()));
  const add = draft.aliases?.add.filter((alias) => !existing.has(alias.toLowerCase())) ?? [];
  const remove = draft.aliases?.remove.filter((alias) => existing.has(alias.toLowerCase())) ?? [];
  return {
    ...(draft.description !== undefined && draft.description !== data.description ? { description: draft.description } : {}),
    ...(draft.content !== undefined && draft.content !== data.content ? { content: draft.content } : {}),
    ...(add.length || remove.length ? { aliases: { add, remove } } : {}),
  };
}

export function ScopedSnippetEditor({ name, scope }: { name: string; scope: Scope }) {
  const { t } = useI18n();
  const { confirm, dialog } = useConfirmDialog();
  const { targets, assertCurrent, blocked, setFieldDirty } = scope;
  const clean = React.useCallback(() => setFieldDirty('snippet', false), [setFieldDirty]);
  const mounted = useLibraryEditorLifetime(clean);
  const [patch, setPatch] = React.useState<SnippetFieldPatch>({});
  const [aliases, setAliases] = React.useState<AliasChanges>({});
  const [failed, setFailed] = React.useState<readonly SnippetFieldRow[]>();
  const [reviewed, setReviewed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const pending = React.useRef(false);
  const [mode, setMode] = React.useState<'edit' | 'preview'>('edit');
  const read = React.useCallback((signal: AbortSignal) => Promise.all(targets.map((target) => readEnvironmentSnippet(target, name, signal))), [targets, name]);
  const { value: snapshot, reload } = useLibraryRead(targets.length ? read : null);
  const rows = snapshot ?? [];
  const description = resolve(rows, (data) => data.description, true);
  const content = resolve(rows, (data) => data.content);
  const aliasField = resolve(rows, (data) => [...new Set(data.aliases.map((alias) => alias.toLowerCase()))].sort().join(', '), true);
  const aliasGroups = aliasesAcross(rows);
  const aliasValues = [...aliasGroups.keys(), ...Object.keys(aliases).filter((key) => !aliasGroups.has(key))].flatMap((key) => {
    const change = Object.hasOwn(aliases, key) ? aliases[key] : undefined;
    if (change) return change.operation === 'add' ? [change.alias] : [];
    const entry = aliasGroups.get(key);
    return entry ? [entry.alias] : [];
  });
  const partial = new Set([...aliasGroups].filter(([key, value]) => value.count < rows.length && !Object.hasOwn(aliases, key)).map(([key]) => key));
  const contentValue = patch.content ?? (content.state.kind === 'same' ? content.state.value : '');
  const canPreview = patch.content !== undefined || content.state.kind === 'same';
  const local = targets.find((target) => target.machine === null);
  const preview = React.useCallback(async (signal: AbortSignal) => {
    try { return { text: await previewLocalSnippet(contentValue, local, signal), content: contentValue }; }
    catch { return { text: null, content: contentValue }; }
  }, [contentValue, local]);
  const { value: previewValue } = useLibraryRead(mode === 'preview' && canPreview ? preview : null);
  const aliasPatch = { add: Object.values(aliases).flatMap((value) => value.operation === 'add' ? [value.alias] : []),
    remove: Object.values(aliases).flatMap((value) => value.operation === 'remove' ? [value.alias] : []) };
  const draft = { ...patch, ...(aliasPatch.add.length || aliasPatch.remove.length ? { aliases: aliasPatch } : {}) };
  const hasDraft = Object.keys(draft).length > 0;
  const canApply = (row: SnippetFieldRow) => row.status === 'ready' &&
    (row.data.metadataWritable || (draft.description === undefined && !draft.aliases));
  const needsReview = Boolean(failed && (!reviewed || !failed.every(canApply)));
  const canWrite = !blocked && !busy && !failed;
  const update = (value: SnippetFieldPatch) => { setFieldDirty('snippet', true); setPatch({ ...patch, ...value }); };
  const setAlias = (next: AliasChanges) => { setFieldDirty('snippet', true); setAliases((current) => ({ ...current, ...next })); };
  const discard = () => { clean(); setPatch({}); setAliases({}); setFailed(undefined); setReviewed(false); reload(); };
  const submit = async () => {
    if (pending.current || blocked || !hasDraft) return;
    pending.current = true;
    setBusy(true);
    const accept = t('settings.common.actions.saveChanges');
    try {
      if (failed && needsReview) {
        setFailed(await Promise.all(failed.map(({ target }) => readEnvironmentSnippet(target, name))));
        setReviewed(true);
        return;
      }
      const current = failed ?? rows;
      if (!current.length || !current.every(canApply)) return;
      // A matching field still needs the server's revision check: it may have changed since load.
      const destinations = current.filter((row) => 'data' in row);
      if (!await confirm({ title: accept, action: accept, message: destinations.map((row) => row.target.label).join('\n') })) return;
      const errors: SnippetFieldRow[] = [];
      for (const row of destinations) {
        try {
          if (!mounted.current) return;
          const data = await saveEnvironmentSnippet(row, draft, assertCurrent);
          if (row.target.machine === null && data.revision !== row.data.revision) useSnippetsStore.getState().invalidateRegistry();
          if (!data.revision) throw new Error('snippet_revision_missing');
        } catch { errors.push(row); }
      }
      if (!mounted.current) return;
      if (errors.length) { setFailed(errors); setReviewed(false); }
      else discard();
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const shown = (field: typeof content) => field.state.kind === 'same' ? field.state.value : '';
  const placeholder = (field: typeof content, ordinary: string) => field.state.kind === 'mixed' ? t('settings.library.scope.mixed') : field.state.kind === 'same' ? ordinary : t('common.unavailable');
  const status = rows.length && rows.every((row) => row.status === 'ready') ? null : t(rows.length && rows.every((row) => 'data' in row) ? 'settings.library.scope.readOnly' : 'common.unavailable');
  return <SettingsPageLayout title={`#${name}`} showSaveStatus={false} fillHeight>
    <SettingsSection contentClassName="space-y-4">
      <SettingsStackedField label={t('snippets.field.name')} description={t('settings.snippets.scope.identityLocked')} descriptionPlacement="after">
        <Input value={name} readOnly aria-label={t('snippets.field.name')} />
        <Input value={t(targets[0] && snippetScopeOf(targets[0]) === 'project' ? 'settings.common.scope.project' : 'settings.common.scope.global')} readOnly aria-label={t('snippets.field.scopeAria')} />
      </SettingsStackedField>
      <SettingsStackedField className="group/scoped-field" label={<span className="inline-flex items-center gap-1">{t('settings.common.field.description')}<ScopedFieldLayers field={description} format={(value) => value} /></span>}>
        <Input value={patch.description ?? shown(description)} readOnly={!canWrite || !description.writable} aria-label={t('settings.common.field.description')}
          placeholder={placeholder(description, t('settings.snippets.page.field.descriptionPlaceholder'))} onChange={(event) => update({ description: event.target.value })} />
      </SettingsStackedField>
      <SettingsStackedField className="group/scoped-field" label={<span className="inline-flex items-center gap-1">{t('settings.snippets.page.field.aliases')}<ScopedFieldLayers field={aliasField} format={(value) => value} /></span>}>
        <fieldset disabled={!canWrite || !aliasField.writable} className="min-w-0 w-full">
          <SnippetAliasesField aliases={aliasValues} partialAliases={partial} onExistingAlias={(alias) => {
            if (partial.has(alias.toLowerCase())) setAlias({ [alias.toLowerCase()]: { operation: 'add', alias } });
          }} onChange={(next) => {
            const keys = new Set(next.map((alias) => alias.toLowerCase()));
            const changes: AliasChanges = {};
            for (const alias of aliasValues) if (!keys.has(alias.toLowerCase())) changes[alias.toLowerCase()] = { operation: 'remove', alias };
            for (const alias of next) if (!aliasValues.some((value) => value.toLowerCase() === alias.toLowerCase())) changes[alias.toLowerCase()] = { operation: 'add', alias };
            setAlias(changes);
          }} />
        </fieldset>
      </SettingsStackedField>
    </SettingsSection>
    <SettingsSection className="group/scoped-field flex flex-1 flex-col pb-0" contentClassName="flex flex-1 flex-col" settingsItem="snippets.content"
      title={t('settings.snippets.page.field.content')} info={t('settings.snippets.page.contentHint')} titleAccessory={<ScopedFieldLayers field={content} format={(value) => value} />}
      headerAction={<SettingsChipGroup value={mode} onChange={setMode} aria-label={t('settings.snippets.page.content.modeAria')}
        options={[{ value: 'edit', label: t('settings.snippets.page.content.edit') }, { value: 'preview', label: t('settings.snippets.page.content.preview'), disabled: !canPreview }]} />}>
      {mode === 'edit' ? <Textarea aria-label={t('settings.snippets.page.field.content')} value={contentValue} readOnly={!canWrite || !content.writable}
        placeholder={placeholder(content, t('settings.snippets.page.field.contentPlaceholder'))} outerClassName="flex-1 min-h-[240px]" className="font-mono typography-meta"
        onChange={(event) => update({ content: event.target.value })} /> : <ScrollableOverlay outerClassName="oc-tile min-h-[240px] flex-1 rounded-[var(--radius-xl)]" className="px-3 py-2.5">
        <pre className="whitespace-pre-wrap break-words typography-meta">{!canPreview ? t('settings.library.scope.mixed') : previewValue?.content !== contentValue ? t('common.loading') : previewValue.text ?? t('settings.snippets.page.preview.failed')}</pre>
      </ScrollableOverlay>}
      {status && <p role="status" className="typography-meta text-muted-foreground">{status}</p>}
      {failed && <div role="status" className="space-y-1 typography-meta text-muted-foreground">{failed.map((row) => <p key={row.target.machine ?? 'local'}><bdi>{row.target.label}</bdi>: {t(row.status === 'missing' ? 'settings.libraryText.missing' : row.status === 'unavailable' ? 'common.unavailable' : reviewed && !canApply(row) ? 'settings.library.scope.readOnly' : 'settings.libraryText.failed')}
        {reviewed && 'data' in row && <span className="block whitespace-pre-wrap">{Object.entries(changesFor(row.data, draft)).map(([key]) => key === 'content' ? row.data.content : key === 'description' ? row.data.description : row.data.aliases.join(', ')).join('\n')}</span>}
      </p>)}</div>}
      <div className="flex flex-wrap gap-2 pt-3">
        <Button size="xs" disabled={blocked || busy || !hasDraft || (!failed && !rows.every(canApply))} onClick={() => void submit()}>{t(needsReview ? 'settings.libraryText.retryFailed' : 'settings.common.actions.saveChanges')}</Button>
        {hasDraft && <Button size="xs" variant="outline" disabled={busy} onClick={discard}>{t('settings.common.actions.cancel')}</Button>}
        {!hasDraft && status && <Button size="xs" variant="outline" disabled={blocked} onClick={reload}>{t('settings.machines.retry')}</Button>}
      </div>
    </SettingsSection>
    {dialog}
  </SettingsPageLayout>;
}

import React from 'react';
import { EditorView, placeholder as editorPlaceholder } from '@codemirror/view';
import { SimpleMarkdownRenderer } from '@/components/chat/MarkdownRenderer';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsChipGroup, SettingsFieldRow, SettingsSection, SettingsStackedField } from '@/components/sections/shared/SettingsSection';
import { ScopedFieldLayers } from '@/components/sections/shared/ScopedFieldLayers';
import { ToolbarTooltipButton } from '@/components/ui/action-toolbar';
import { Button } from '@/components/ui/button';
import { CodeMirrorEditor } from '@/components/ui/CodeMirrorEditor';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Textarea } from '@/components/ui/textarea';
import { useThemeSystem } from '@/contexts/useThemeSystem';
import { LibraryPageTargets } from '@/hooks/useLibraryBulkScope';
import { createFlexokiCodeMirrorTheme } from '@/lib/codemirror/flexokiTheme';
import { languageByExtension } from '@/lib/codemirror/languageByExtension';
import { useI18n } from '@/lib/i18n';
import { effectiveSkillUse, readScopedSkill, readScopedSupportingFile, writeScopedSkill, writeScopedSupportingFile, type ScopedSkill, type ScopedSkillEdit, type ScopedSkillUse } from '@/lib/settings/library-bulk-skills';
import { resolveScopedField, type ScopedFieldEntry } from '@/lib/settings/scoped-field';
import type { LibraryTarget } from '@/lib/settings/library-target';
import { useSkillsStore } from '@/stores/useSkillsStore';
import { useUIStore } from '@/stores/useUIStore';
import { locationValueFrom, type SkillLocationValue } from './skillLocations';

type Scope = NonNullable<React.ContextType<typeof LibraryPageTargets>>;
type Installed = { target: LibraryTarget; status: 'ready'; skill: ScopedSkill };
type Installation = Installed | { target: LibraryTarget; status: 'missing' | 'unavailable' };
const targetId = (target: LibraryTarget) => target.machine ?? 'local';
const useOptions = ['auto', 'manual', 'off'] as const;
const locationKeys = {
  'user-opencode': 'settings.skills.location.option.userOpencode.label',
  'user-agents': 'settings.skills.location.option.userAgents.label',
  'user-claude': 'settings.skills.location.option.userClaude.label',
  'project-opencode': 'settings.skills.location.option.projectOpencode.label',
  'project-agents': 'settings.skills.location.option.projectAgents.label',
  'project-claude': 'settings.skills.location.option.projectClaude.label',
} as const satisfies Record<SkillLocationValue, string>;

function fieldOf<T>(rows: readonly Installation[], read: (skill: ScopedSkill) => T | undefined, readOnly?: (skill: ScopedSkill) => boolean) {
  return resolveScopedField(rows.map((row): ScopedFieldEntry<T> => {
    const base = { id: targetId(row.target), label: row.target.label };
    if (row.status !== 'ready') return { ...base, status: row.status };
    const value = read(row.skill);
    if (value === undefined) return { ...base, status: 'unavailable' };
    return { ...base, status: row.skill.readOnly || readOnly?.(row.skill) ? 'readOnly' : 'ready',
      source: row.skill.scope === 'project' ? 'project' : row.skill.path === '<built-in>' ? 'default' : 'environment', value };
  }));
}

export function ScopedSkillsPage({ scope }: { scope: Scope }) {
  const { t } = useI18n();
  const selection = useSkillsStore((state) => state.selectedSkillName);
  const draft = useSkillsStore((state) => state.skillDraft);
  return selection && selection !== draft?.name ? <ScopedSkillDetail key={selection} name={selection} scope={scope} /> : (
    <div className="flex h-full items-center justify-center px-4 text-center text-muted-foreground">
      <div><p className="typography-ui-label">{t('settings.skills.page.empty.title')}</p>
        <p className="typography-meta">{t('settings.skills.page.empty.description')}</p></div>
    </div>
  );
}

function ScopedSkillDetail({ name, scope }: { name: string; scope: Scope }) {
  const { t } = useI18n();
  const { currentTheme } = useThemeSystem();
  const fontSize = useUIStore((state) => state.editorFontSize);
  const [rows, setRows] = React.useState<Installation[]>([]);
  const [revision, reload] = React.useReducer((value: number) => value + 1, 0);
  const [draft, setDraft] = React.useState<Partial<Record<'description' | 'instructions', string>>>({});
  const draftBaselines = React.useRef<Partial<Record<'description' | 'instructions', Installed[]>>>({});
  const [preview, setPreview] = React.useState(false);
  const [file, setFile] = React.useState<string | null>(null);
  const [fileDirty, setFileDirty] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const writing = React.useRef(false);
  const pendingUse = React.useRef(new Map<string, ScopedSkillUse>());
  const [retry, setRetry] = React.useState<{ edit: ScopedSkillEdit; failed: Installed[] }>();
  const { targets, blocked, setFieldDirty, assertCurrent } = scope;

  React.useEffect(() => {
    if (blocked) return;
    const controller = new AbortController();
    const read = async (target: LibraryTarget): Promise<Installation> => {
      try {
        const skill = await readScopedSkill(target, name, controller.signal);
        return skill ? { target, status: 'ready', skill } : { target, status: 'missing' };
      } catch {
        return { target, status: 'unavailable' };
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async (remaining: number, previous?: Installation[]) => {
      const next = await Promise.all(targets.map((target, index) => {
        const row = previous?.[index];
        return row && !pendingUse.current.has(targetId(target)) ? row : read(target);
      }));
      if (controller.signal.aborted) return;
      setRows(next);
      for (const row of next) {
        const id = targetId(row.target);
        if (!remaining || (row.status === 'ready' && pendingUse.current.get(id) === effectiveSkillUse(row.skill))) pendingUse.current.delete(id);
      }
      // OpenCode's config watcher can publish the new permission after the save returns.
      if (pendingUse.current.size && remaining) timer = setTimeout(() => { void refresh(remaining - 1, next); }, 500);
    };
    void refresh(6);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [targets, blocked, name, revision]);

  const description = fieldOf(rows, (skill) => skill.description);
  const instructions = fieldOf(rows, (skill) => skill.instructions);
  const agents = fieldOf(rows, effectiveSkillUse, (skill) => !skill.policy?.switchable);
  const outsideScopeDeny = rows.some((row) => row.status === 'ready' && row.skill.policy?.outsideScope);
  const dirty = draft.description !== undefined || draft.instructions !== undefined;
  const canWrite = !blocked && !saving && !retry && !fileDirty;
  const formatUse = (value: ScopedSkillUse) => t(`settings.skills.page.use.${value}`);
  const updateDraft = (field: 'description' | 'instructions', value: string) => {
    if (!canWrite) return;
    const state = (field === 'description' ? description : instructions).state;
    const next = { ...draft, [field]: state.kind === 'same' && state.value === value ? undefined : value };
    if (next[field] === undefined) delete draftBaselines.current[field];
    else draftBaselines.current[field] ??= rows.filter((row): row is Installed => row.status === 'ready');
    setDraft(next);
    setFieldDirty('skills.detail', next.description !== undefined || next.instructions !== undefined);
  };

  const apply = async (edit: ScopedSkillEdit, failedTargets?: Installed[]) => {
    if (blocked || writing.current || (!failedTargets && retry)) return;
    const candidates = failedTargets ?? (edit.field === 'use' ? rows.filter((row): row is Installed => row.status === 'ready') : draftBaselines.current[edit.field] ?? []);
    if (!candidates.length || (!failedTargets && candidates.length !== targets.length)) return;
    const selectedField = edit.field === 'description' ? description : edit.field === 'instructions' ? instructions : agents;
    if (!failedTargets && !selectedField.writable) return;
    writing.current = true;
    setSaving(true);
    setFieldDirty('skills.detail', true);
    const failed: Installed[] = [];
    for (const row of candidates) {
      let baseline = row.skill;
      try {
        await writeScopedSkill(row.target, name, row.skill, edit, assertCurrent, (value) => { baseline = { ...baseline, disableModelInvocation: value }; });
        if (edit.field === 'use') pendingUse.current.set(targetId(row.target), edit.value);
      } catch {
        failed.push({ ...row, skill: baseline });
      }
    }
    writing.current = false;
    setSaving(false);
    setRetry(failed.length ? { edit, failed } : undefined);
    const next = edit.field === 'use' || failed.length ? draft : { ...draft, [edit.field]: undefined };
    if (edit.field !== 'use' && !failed.length) delete draftBaselines.current[edit.field];
    setDraft(next);
    setFieldDirty('skills.detail', failed.length > 0 || next.description !== undefined || next.instructions !== undefined);
    reload();
  };

  const placeholder = instructions.state.kind === 'mixed' && draft.instructions === undefined ? t('settings.library.scope.mixed') : '';
  const extensions = React.useMemo(() => [createFlexokiCodeMirrorTheme(currentTheme, { fontSize }), EditorView.lineWrapping,
    ...[languageByExtension('SKILL.md')].filter((extension) => extension != null), editorPlaceholder(placeholder)], [currentTheme, fontSize, placeholder]);
  const text = draft.instructions ?? (instructions.state.kind === 'same' ? instructions.state.value : '');
  const supportingPaths = [...new Set(rows.flatMap((row) => row.status === 'ready' ? row.skill.supportingFiles.map(({ path }) => path) : []))].sort();
  const location = fieldOf(rows, (skill) => locationValueFrom(skill.scope, skill.source));

  return (
    <SettingsPageLayout title={name} description={location.state.kind === 'same' ? t('settings.skills.page.subtitle.skillLocation', {
      location: t(locationKeys[location.state.value]),
    }) : undefined}>
      {!rows.length && !blocked && <p role="status" className="typography-meta text-muted-foreground">{t('settings.skills.page.loading.details')}</p>}
      {rows.length > 0 && rows.some((row) => row.status !== 'ready') && <div role="status" className="typography-meta text-muted-foreground">
        {rows.filter((row) => row.status !== 'ready').map((row) => <p key={targetId(row.target)}><bdi>{row.target.label}</bdi>: {t(row.status === 'missing' ? 'settings.libraryText.missing' : 'common.unavailable')}</p>)}
        <Button size="sm" variant="outline" disabled={blocked || saving || dirty || !!retry} onClick={reload}>{t('settings.machines.retry')}</Button>
      </div>}
      {retry && <div role="status" className="space-y-1 typography-meta text-muted-foreground">
        {retry.failed.map(({ target }) => <p key={targetId(target)}><bdi>{target.label}</bdi>: {t('settings.libraryText.failed')}</p>)}
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={blocked || saving} onClick={() => void apply(retry.edit, retry.failed)}>{t('settings.machines.retry')}</Button>
          <Button size="sm" variant="ghost" disabled={saving} onClick={() => {
            setRetry(undefined); setDraft({}); draftBaselines.current = {}; setFieldDirty('skills.detail', false); reload();
          }}>{t('settings.libraryText.keep')}</Button>
        </div>
      </div>}
      <SettingsSection title={t('settings.skills.page.section.basicInformation')} settingsItem="skills.basic-information" contentClassName="space-y-0">
        <SettingsStackedField className="group/scoped-field" label={<span className="inline-flex items-center gap-1.5">
          {t('settings.common.field.description')} <span className="text-[var(--status-error)]">*</span>
          <ScopedFieldLayers field={description} format={(value) => value} />
        </span>} info={t('settings.skills.page.field.descriptionHint')} controlClassName="w-full max-w-none">
          <Textarea aria-label={t('settings.common.field.description')} value={draft.description ?? (description.state.kind === 'same' ? description.state.value : '')}
            placeholder={description.state.kind === 'mixed' ? t('settings.library.scope.mixed') : t('settings.skills.page.field.descriptionPlaceholder')}
            onChange={(event) => updateDraft('description', event.target.value)} readOnly={!canWrite || !description.writable}
            rows={2} className="w-full resize-none min-h-[60px] bg-transparent" />
        </SettingsStackedField>
        {draft.description !== undefined && <SkillFieldActions disabled={!canWrite || !description.writable || !draft.description.trim()}
          saving={saving} save={() => void apply({ field: 'description', value: draft.description?.trim() ?? '' })}
          discard={() => { delete draftBaselines.current.description; setDraft({ instructions: draft.instructions }); setFieldDirty('skills.detail', draft.instructions !== undefined); }} />}
        <SettingsFieldRow className="group/scoped-field" label={<span className="inline-flex items-center gap-1.5">
          {t('settings.skills.page.use.label')} <ScopedFieldLayers field={agents} format={formatUse} />
        </span>} info={t('settings.skills.page.use.info')}>
          <SettingsChipGroup<ScopedSkillUse | ''> value={agents.state.kind === 'same' ? agents.state.value : ''}
            options={useOptions.map((value) => ({ value, label: formatUse(value), disabled: !canWrite || !agents.writable || dirty }))}
            onChange={(value) => { if (value && !dirty) void apply({ field: 'use', value }); }} aria-label={t('settings.skills.page.use.label')} />
        </SettingsFieldRow>
        {outsideScopeDeny && <p className="typography-meta text-muted-foreground">{t('settings.skills.scoped.inheritedDeny')}</p>}
      </SettingsSection>
      <SettingsSection title={t('settings.skills.page.section.instructions')} settingsItem="skills.instructions" className="group/scoped-field"
        titleAccessory={<ScopedFieldLayers field={instructions} format={(value) => value} />}
        headerAction={<ToolbarTooltipButton label={t('documentToolbar.preview')} icon="eye" pressed={preview} onClick={() => setPreview(!preview)} />}>
        <div className="h-[clamp(320px,58dvh,680px)] min-h-[260px] max-h-[calc(100dvh-220px)] overflow-hidden rounded-md border border-[var(--surface-subtle)] bg-background">
          {preview ? <ScrollableOverlay outerClassName="h-full" className="h-full">
            <div className="min-h-full px-4 py-3"><SimpleMarkdownRenderer content={text || placeholder} className="typography-markdown-body" enableFileReferences={false} hostsDiagramPreview /></div>
          </ScrollableOverlay> : <CodeMirrorEditor className="h-full" value={text} readOnly={!canWrite || !instructions.writable} enableSearch extensions={extensions} onChange={(value) => {
            // The editor also reports changes when it synchronizes a new value prop.
            if (value !== text) updateDraft('instructions', value);
          }} />}
        </div>
        {draft.instructions !== undefined && <SkillFieldActions disabled={!canWrite || !instructions.writable} saving={saving}
          save={() => void apply({ field: 'instructions', value: draft.instructions?.trim() ?? '' })}
          discard={() => { delete draftBaselines.current.instructions; setDraft({ description: draft.description }); setFieldDirty('skills.detail', draft.description !== undefined); }} />}
      </SettingsSection>
      <SettingsSection title={t('settings.skills.page.section.supportingFiles')} settingsItem="skills.supporting-files"
        headerAction={<Button size="xs" variant="outline" disabled>{t('settings.skills.page.actions.addFile')}</Button>}>
        <p className="typography-meta text-muted-foreground">{t('settings.skills.scoped.singleEnvironment')}</p>
        {!supportingPaths.length && <p className="typography-meta text-muted-foreground">{t('settings.skills.page.supportingFiles.empty')}</p>}
        {supportingPaths.map((path) => <div key={path} className="group/scoped-field flex items-center gap-1.5">
          <Button variant="ghost" size="sm" disabled={fileDirty} aria-pressed={file === path} onClick={() => setFile(file === path ? null : path)}><bdi>{path}</bdi></Button>
          <ScopedFieldLayers field={fieldOf(rows, (skill) => skill.supportingFiles.some((item) => item.path === path), () => true)}
            format={(present) => present ? path : t('settings.libraryText.missing')} />
        </div>)}
        {file && <SupportingContent key={file} scope={scope} disabled={dirty || saving || !!retry} rows={rows} name={name} path={file} onDirty={setFileDirty} />}
      </SettingsSection>
    </SettingsPageLayout>
  );
}

function SkillFieldActions({ disabled, saving, save, discard }: { disabled: boolean; saving: boolean; save: () => void; discard: () => void }) {
  const { t } = useI18n();
  return <div className="flex gap-2 py-2">
    <Button size="sm" disabled={disabled} onClick={save}>{t('settings.common.actions.saveChanges')}</Button>
    <Button size="sm" variant="ghost" disabled={saving} onClick={discard}>{t('settings.common.actions.cancel')}</Button>
  </div>;
}

function SupportingContent({ scope, disabled, rows, name, path, onDirty }: { scope: Scope; disabled: boolean; rows: Installation[]; name: string; path: string; onDirty: (dirty: boolean) => void }) {
  const { t } = useI18n();
  const [contents, setContents] = React.useState<ScopedFieldEntry<string>[]>([]);
  const [revision, reload] = React.useReducer((n: number) => n + 1, 0);
  const [draft, setDraft] = React.useState<{ value: string; plans: { row: Installed; expected: string }[]; failed: boolean }>();
  const [saving, setSaving] = React.useState(false);
  const inFlight = React.useRef(false);
  const { blocked, assertCurrent, setFieldDirty } = scope;
  const change = (value: typeof draft) => {
    setDraft(value);
    onDirty(value !== undefined);
    setFieldDirty('skills.supporting', value !== undefined);
  };
  React.useEffect(() => {
    if (blocked || draft) return;
    const controller = new AbortController();
    void Promise.all(rows.map(async (row): Promise<ScopedFieldEntry<string>> => {
      const base = { id: targetId(row.target), label: row.target.label };
      if (row.status !== 'ready') return { ...base, status: row.status };
      if (!row.skill.supportingFiles.some((item) => item.path === path)) return { ...base, status: 'missing' };
      try {
        const value = await readScopedSupportingFile(row.target, name, row.skill, path, controller.signal);
        return { ...base, status: row.skill.readOnly ? 'readOnly' : 'ready', source: row.skill.scope === 'project' ? 'project' : 'environment', value };
      } catch {
        return { ...base, status: 'unavailable' };
      }
    })).then((next) => { if (!controller.signal.aborted) setContents(next); });
    return () => controller.abort();
  }, [blocked, rows, name, path, draft, revision]);
  const field = resolveScopedField(contents);
  const save = async () => {
    if (disabled || blocked || !draft || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    const failed: typeof draft.plans = [];
    for (const plan of draft.plans) {
      try {
        await writeScopedSupportingFile(plan.row.target, name, plan.row.skill, path, plan.expected, draft.value, assertCurrent);
      } catch {
        failed.push(plan);
      }
    }
    change(failed.length ? { value: draft.value, plans: failed, failed: true } : undefined);
    inFlight.current = false;
    setSaving(false);
  };
  return <div className="group/scoped-field space-y-2">
    <p className="inline-flex items-center gap-1.5 typography-ui-label"><bdi>{path}</bdi><ScopedFieldLayers field={field} format={(value) => value} /></p>
    <Textarea aria-label={path} readOnly={disabled || blocked || saving || !!draft?.failed || !field.writable} value={draft?.value ?? (field.state.kind === 'same' ? field.state.value : '')}
      onChange={(event) => {
        if (!field.writable || disabled || blocked || saving || draft?.failed) return;
        const plans = draft?.plans ?? rows.flatMap((row) => {
          const entry = contents.find((item) => item.id === targetId(row.target));
          return row.status === 'ready' && entry?.status === 'ready' ? [{ row, expected: entry.value }] : [];
        });
        if (plans.length === scope.targets.length && plans.length > 0) change({ value: event.target.value, plans, failed: false });
      }} placeholder={field.state.kind === 'same' ? undefined : t(field.state.kind === 'mixed' ? 'settings.library.scope.mixed' : 'common.unavailable')} />
    {draft?.failed && <div role="status" className="typography-meta text-muted-foreground">
      {draft.plans.map(({ row }) => <p key={targetId(row.target)}><bdi>{row.target.label}</bdi>: {t('settings.libraryText.failed')}</p>)}
    </div>}
    {draft && <SkillFieldActions disabled={disabled || blocked || saving} saving={saving} save={() => void save()}
      discard={() => change(undefined)} />}
    {!draft && field.state.kind === 'unavailable' && <Button size="sm" variant="outline" disabled={blocked} onClick={reload}>{t('settings.machines.retry')}</Button>}
  </div>;
}

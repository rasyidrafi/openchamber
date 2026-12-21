import { matchesRankQuery } from '@/lib/search/fuzzySearch';
import React from 'react';

import { toast } from '@/components/ui';
import { SimpleMarkdownRenderer } from '@/components/chat/MarkdownRenderer';
import { Icon } from '@/components/icon/Icon';
import { KnowledgeCard } from './KnowledgeCard';
import { KnowledgeComposer } from './KnowledgeComposer';
import { KnowledgeEntryView } from './KnowledgeEntryView';
import { KnowledgeSplit } from './KnowledgeSplit';
import { KnowledgeMenu, KnowledgePinToggle, KnowledgeRowActions } from './KnowledgeActions';
import { formatKnowledgeDate, splitNoteTitle } from './knowledgeFormat';
import { noteDeleteKey, scheduleKnowledgeDelete, usePendingKnowledgeDeletes } from './pendingKnowledgeDeletes';
import { useI18n } from '@/lib/i18n';
import { PROJECT_NOTE_BODY_MAX_LENGTH, uploadNoteAsset, type ProjectNote, type ProjectRef } from '@/lib/projectContextApi';
import { extractAssetMarkdown, assetMarkdown, rewriteAssetScheme } from '@/lib/noteAssets';
import { noteAssetMarkdownComponents } from './NoteAssetMarkdown';
import { prepareAttachmentFile } from '@/sync/attachment-files';
import { KNOWLEDGE_ICON_BUTTON_CLASS } from './knowledgeRowStyle';
import { openSession } from '@/lib/router/openSessionFromRoute';
import { useProjectContextStore } from '@/stores/useProjectContextStore';
import { lazyWithChunkRecovery } from '@/lib/chunkLoadRecovery';

const NOTE_SAVE_DEBOUNCE_MS = 400;

const NoteEditor = lazyWithChunkRecovery(() => import('./NoteEditor').then((module) => ({ default: module.NoteEditor })));

const PREVIEW_FADE_MIN_CHARS = 180;
const PREVIEW_FADE_MIN_LINES = 4;
const PREVIEW_FADE_MASK = 'linear-gradient(to bottom, black 55%, transparent)';
const PREVIEW_FADE_STYLE: React.CSSProperties = { maskImage: PREVIEW_FADE_MASK, WebkitMaskImage: PREVIEW_FADE_MASK };

const NoteMeta: React.FC<{ note: ProjectNote; pinned: boolean; onNavigatedToChat?: () => void }> = ({ note, pinned, onNavigatedToChat }) => {
  const { t } = useI18n();
  const sourceLabel = note.source === 'selection'
    ? t('rightSidebar.contextNotesTodo.notes.source.selection')
    : note.source === 'agent'
      ? t('rightSidebar.contextNotesTodo.notes.source.agent')
      : null;
  const origin = note.origin;

  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 typography-micro text-muted-foreground">
      {sourceLabel && origin ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            void openSession(origin.sessionId, {
              messageId: origin.messageId,
              showHiddenMessage: true,
              onArrive: onNavigatedToChat,
            });
          }}
          className="text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t('rightSidebar.contextNotesTodo.notes.source.open')}
          data-row-tooltip={t('rightSidebar.contextNotesTodo.notes.source.open')}
        >
          {sourceLabel}
        </button>
      ) : sourceLabel ? (
        <span>{sourceLabel}</span>
      ) : null}
      {sourceLabel ? <span aria-hidden="true">·</span> : null}
      <span>{formatKnowledgeDate(note.updatedAt || note.createdAt)}</span>
      {pinned ? (
        <>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-0.5">
            <Icon name="pushpin-2-fill" className="size-3" />
            {t('rightSidebar.contextNotesTodo.pin.attached')}
          </span>
        </>
      ) : null}
    </span>
  );
};

const notePreviewContent = (projectRef: ProjectRef, body: string): string => rewriteAssetScheme(projectRef, body);

const noteCardContent = (body: string) => {
  const { title: firstLine, rest } = splitNoteTitle(body);
  const { text, references } = extractAssetMarkdown(firstLine);
  const preview = [...references.map((reference) => reference.markdown), rest].filter(Boolean).join('\n\n');
  return { title: text || references[0]?.filename || '', preview };
};

const NoteCard: React.FC<{
  projectRef: ProjectRef;
  note: ProjectNote;
  pinned: boolean;
  onOpen: () => void;
  onTogglePinned: () => void;
  onDelete: () => void;
  selected: boolean;
  onNavigatedToChat?: () => void;
}> = ({ projectRef, note, pinned, onOpen, onTogglePinned, onDelete, selected, onNavigatedToChat }) => {
  const { t } = useI18n();
  const { title, preview } = React.useMemo(() => noteCardContent(note.body), [note.body]);
  const fadePreview = preview.length > PREVIEW_FADE_MIN_CHARS || preview.split('\n').length > PREVIEW_FADE_MIN_LINES;
  const menuItems = [{
    id: 'delete',
    label: t('rightSidebar.contextNotesTodo.notes.actions.delete'),
    destructive: true,
    onSelect: onDelete,
  }];

  return (
    <KnowledgeCard
      selected={selected}
      entryId={note.id}
      onOpen={onOpen}
      label={title || t('rightSidebar.contextNotesTodo.notes.actions.expand')}
      header={(
        <span className="min-w-0 flex-1 truncate typography-ui-label font-medium text-foreground" dir="auto" title={title}>
          {title}
        </span>
      )}
      actions={(
        <>
          <KnowledgePinToggle pinned={pinned} onToggle={onTogglePinned} />
          <KnowledgeRowActions items={menuItems} />
        </>
      )}
      menuItems={menuItems}
      footer={<NoteMeta note={note} pinned={pinned} onNavigatedToChat={onNavigatedToChat} />}
    >
      {preview ? (
        <div
          className="max-h-[4.5lh] overflow-hidden typography-meta text-muted-foreground"
          style={fadePreview ? PREVIEW_FADE_STYLE : undefined}
          onClick={(event) => {
            if (event.target instanceof Element && event.target.closest('a')) event.stopPropagation();
          }}
        >
          <SimpleMarkdownRenderer
            content={notePreviewContent(projectRef, preview)}
            extraComponents={noteAssetMarkdownComponents}
            className="typography-meta"
            enableFileReferences={false}
          />
        </div>
      ) : null}
    </KnowledgeCard>
  );
};

const NoteView: React.FC<{
  projectRef: ProjectRef;
  note: ProjectNote;
  pinned: boolean;
  onSaveBody: (noteId: string, body: string) => Promise<boolean>;
  onTogglePinned: () => void;
  onDelete: () => void;
  onClose: () => void;
  showBack: boolean;
  onNavigatedToChat?: () => void;
}> = ({ projectRef, note, pinned, onSaveBody, onTogglePinned, onDelete, onClose, showBack, onNavigatedToChat }) => {
  const { t } = useI18n();
  const [draft, setDraft] = React.useState(note.body);
  const lastSentRef = React.useRef(note.body);
  const storedRef = React.useRef(note.body);
  const savingRef = React.useRef(0);
  const attemptRef = React.useRef(0);
  const storedAttemptRef = React.useRef(0);
  const debounceRef = React.useRef<number | null>(null);

  const cancelDebounce = React.useCallback(() => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    if (savingRef.current > 0 || note.body === lastSentRef.current.trim()) {
      return;
    }
    if (draft !== lastSentRef.current) {
      return;
    }
    lastSentRef.current = note.body;
    storedRef.current = note.body;
    setDraft(note.body);
  }, [draft, note.body]);

  const save = React.useCallback((body: string) => {
    lastSentRef.current = body;
    savingRef.current += 1;
    attemptRef.current += 1;
    const attempt = attemptRef.current;
    void onSaveBody(note.id, body).then((saved) => {
      savingRef.current -= 1;
      if (saved) {
        if (attempt > storedAttemptRef.current) {
          storedAttemptRef.current = attempt;
          storedRef.current = body;
        }
      } else if (attempt === attemptRef.current) {
        lastSentRef.current = storedRef.current;
      }
    });
  }, [note.id, onSaveBody]);

  React.useEffect(() => {
    if (draft === lastSentRef.current) {
      return;
    }
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      if (!draft.trim()) {
        return;
      }
      save(draft);
    }, NOTE_SAVE_DEBOUNCE_MS);

    return cancelDebounce;
  }, [cancelDebounce, draft, save]);

  const flushRef = React.useRef<() => void>(() => {});
  flushRef.current = () => {
    cancelDebounce();
    if (draft === lastSentRef.current) {
      return;
    }
    if (!draft.trim()) {
      setDraft(lastSentRef.current);
      return;
    }
    save(draft);
  };
  React.useEffect(() => () => flushRef.current(), []);

  const insertRef = React.useRef<((markdown: string) => void) | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [attaching, setAttaching] = React.useState(false);

  const attachFiles = React.useCallback(async (files: File[]) => {
    if (!files.length || attaching) return;
    setAttaching(true);
    try {
      for (const file of files) {
        const prepared = await Promise.resolve().then(() => prepareAttachmentFile(file)).catch(() => undefined);
        const candidate = prepared?.file ?? file;
        const mime = prepared?.mimeType ?? candidate.type;
        const isImage = mime.startsWith('image/') && mime !== 'image/svg+xml';
        const isPdf = mime === 'application/pdf';
        if (!isImage && !isPdf) {
          toast.error(t('rightSidebar.contextNotesTodo.notes.attachUnsupported', { name: file.name }));
          continue;
        }
        if (candidate.size > 10 * 1024 * 1024) {
          toast.error(t('rightSidebar.contextNotesTodo.notes.attachTooLarge', { name: file.name }));
          continue;
        }
        try {
          const asset = await uploadNoteAsset(projectRef, note.id, candidate);
          const markdown = assetMarkdown(candidate.name, asset.id, isImage ? 'image' : 'file');
          if (insertRef.current) insertRef.current(markdown);
          else setDraft((current) => `${current.trimEnd()}${current.trim() ? '\n\n' : ''}${markdown}\n`);
        } catch {
          toast.error(t('rightSidebar.contextNotesTodo.notes.attachFailed', { name: file.name }));
        }
      }
    } finally {
      setAttaching(false);
    }
  }, [attaching, note.id, projectRef, t]);

  return (
    <KnowledgeEntryView
      showBack={showBack}
      backLabel={t('rightSidebar.contextNotesTodo.notes.actions.back')}
      onClose={onClose}
      meta={(
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate typography-ui-label font-medium" dir="auto">
            {noteCardContent(draft.trimStart().split('\n', 1)[0]).title || t('rightSidebar.contextNotesTodo.tabs.notes')}
          </span>
          <NoteMeta note={note} pinned={pinned} onNavigatedToChat={onNavigatedToChat} />
        </div>
      )}
      actions={(
        <>
          <button
            type="button"
            className={KNOWLEDGE_ICON_BUTTON_CLASS}
            disabled={attaching}
            aria-label={t('chat.chatInput.actions.attachFiles')}
            title={t('chat.chatInput.actions.attachFiles')}
            data-row-tooltip={t('chat.chatInput.actions.attachFiles')}
            onClick={() => fileInputRef.current?.click()}
          >
            <Icon name="attachment-2" className="size-4" />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/gif,image/webp,image/heic,image/heif,application/pdf"
            className="hidden"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = '';
              void attachFiles(files);
            }}
          />
          <KnowledgePinToggle alwaysVisible pinned={pinned} onToggle={onTogglePinned} />
          <KnowledgeMenu
            alwaysVisible
            items={[{
              id: 'delete',
              label: t('rightSidebar.contextNotesTodo.notes.actions.delete'),
              destructive: true,
              onSelect: onDelete,
            }]}
          />
        </>
      )}
    >
      <React.Suspense fallback={null}>
        <NoteEditor
          value={draft}
          onChange={setDraft}
          onBlur={() => flushRef.current()}
          ariaLabel={t('rightSidebar.contextNotesTodo.notes.editorLabel')}
          maxLength={PROJECT_NOTE_BODY_MAX_LENGTH}
          projectRef={projectRef}
          onFiles={(files) => void attachFiles(files)}
          insertRef={insertRef}
        />
      </React.Suspense>
    </KnowledgeEntryView>
  );
};

export const NotesSection: React.FC<{
  projectRef: ProjectRef;
  notes: ProjectNote[];
  disabled: boolean;
  query: string;
  emptyState: React.ReactNode;
  pinnedNoteIds: ReadonlySet<string>;
  onTogglePinned: (noteId: string, pinned: boolean) => Promise<boolean>;
  openNoteId: string | null;
  onOpenNote: (noteId: string | null) => void;
  split: boolean;
  onNavigatedToChat?: () => void;
}> = ({ projectRef, notes, disabled, query, emptyState, pinnedNoteIds, onTogglePinned, openNoteId, onOpenNote, split, onNavigatedToChat }) => {
  const { t } = useI18n();
  const createNote = useProjectContextStore((state) => state.createNote);
  const saveNoteBody = useProjectContextStore((state) => state.saveNoteBody);
  const deleteNote = useProjectContextStore((state) => state.deleteNote);
  const pendingDeletes = usePendingKnowledgeDeletes();

  const visibleNotes = React.useMemo(
    () => notes.filter((note) => (
      !pendingDeletes.has(noteDeleteKey(projectRef, note.id)) && matchesRankQuery([note.body], query)
    )),
    [notes, pendingDeletes, projectRef, query],
  );

  const openNote = React.useMemo(
    () => (openNoteId ? notes.find((note) => note.id === openNoteId) ?? null : null),
    [notes, openNoteId],
  );

  React.useEffect(() => {
    if (openNoteId && !openNote) onOpenNote(null);
  }, [onOpenNote, openNote, openNoteId]);

  const reportFailure = React.useCallback((message: string) => {
    const detail = useProjectContextStore.getState().getEntry(projectRef).error;
    toast.error(message, detail ? { description: detail } : undefined);
  }, [projectRef]);

  const handleAdd = React.useCallback(async (body: string) => {
    const created = await createNote(projectRef, { body });
    if (!created) {
      reportFailure(t('rightSidebar.contextNotesTodo.toast.createNoteFailed'));
      return false;
    }
    return true;
  }, [createNote, projectRef, reportFailure, t]);

  const handleDelete = React.useCallback((noteId: string) => {
    if (openNoteId === noteId) onOpenNote(null);
    scheduleKnowledgeDelete({
      key: noteDeleteKey(projectRef, noteId),
      message: t('rightSidebar.contextNotesTodo.deleted.note'),
      undoLabel: t('rightSidebar.contextNotesTodo.undo'),
      run: () => deleteNote(projectRef, noteId),
      onFailure: () => reportFailure(t('rightSidebar.contextNotesTodo.toast.deleteNoteFailed')),
    });
  }, [deleteNote, onOpenNote, openNoteId, projectRef, reportFailure, t]);

  const handleTogglePinned = React.useCallback(
    async (noteId: string, pinned: boolean) => {
      const ok = await onTogglePinned(noteId, pinned);
      if (!ok) {
        reportFailure(t('rightSidebar.contextNotesTodo.toast.saveNotesFailed'));
      }
    },
    [onTogglePinned, reportFailure, t]
  );

  const handleSaveBody = React.useCallback(
    async (noteId: string, body: string) => {
      const ok = await saveNoteBody(projectRef, noteId, body);
      if (!ok) {
        reportFailure(t('rightSidebar.contextNotesTodo.toast.saveNotesFailed'));
      }
      return ok;
    },
    [projectRef, reportFailure, saveNoteBody, t]
  );

  const openView = openNote ? (
    <NoteView
      key={openNote.id}
      projectRef={projectRef}
      note={openNote}
      pinned={pinnedNoteIds.has(openNote.id)}
      onSaveBody={handleSaveBody}
      onTogglePinned={() => void handleTogglePinned(openNote.id, !pinnedNoteIds.has(openNote.id))}
      onDelete={() => handleDelete(openNote.id)}
      showBack={!split}
      onClose={() => onOpenNote(null)}
      onNavigatedToChat={onNavigatedToChat}
    />
  ) : null;

  const list = (
    <div className="flex min-h-full flex-col gap-2">
      <KnowledgeComposer
        multiline
        placeholder={t('rightSidebar.contextNotesTodo.notes.placeholder')}
        addLabel={t('rightSidebar.contextNotesTodo.notes.addAria')}
        maxLength={PROJECT_NOTE_BODY_MAX_LENGTH}
        projectPath={projectRef.path}
        draftKind="note"
        disabled={disabled}
        onSubmit={handleAdd}
      />

      {visibleNotes.length === 0 ? (
        emptyState
      ) : (
        <ul className="flex flex-col gap-1.5">
          {visibleNotes.map((note) => (
            <NoteCard
              key={note.id}
              projectRef={projectRef}
              selected={split && note.id === openNoteId}
              note={note}
              pinned={pinnedNoteIds.has(note.id)}
              onOpen={() => onOpenNote(note.id)}
              onTogglePinned={() => void handleTogglePinned(note.id, !pinnedNoteIds.has(note.id))}
              onDelete={() => handleDelete(note.id)}
              onNavigatedToChat={onNavigatedToChat}
            />
          ))}
        </ul>
      )}
    </div>
  );

  if (split) {
    return <KnowledgeSplit list={list} detail={openView} emptyLabel={t('rightSidebar.contextNotesTodo.notes.selectHint')} />;
  }
  return openView ?? list;
};

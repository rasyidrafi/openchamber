import React from 'react';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { EditorState, RangeSetBuilder, type Range } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';

import { AttachedOverlayScrollbar } from '@/components/ui/AttachedOverlayScrollbar';
import { noteAssetUrl, parseNoteAssetReference } from '@/lib/noteAssets';
import type { ProjectRef } from '@/lib/projectContextApi';

const HIDDEN_MARKS = new Set(['HeaderMark', 'EmphasisMark', 'CodeMark', 'StrikethroughMark', 'LinkMark', 'URL', 'QuoteMark']);

const HEADING_LINE_CLASS = new Map([
  ['ATXHeading1', 'cm-note-h1'],
  ['ATXHeading2', 'cm-note-h2'],
  ['ATXHeading3', 'cm-note-h3'],
  ['ATXHeading4', 'cm-note-h4'],
  ['ATXHeading5', 'cm-note-h4'],
  ['ATXHeading6', 'cm-note-h4'],
]);

class BulletWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const bullet = document.createElement('span');
    bullet.className = 'cm-note-bullet';
    bullet.textContent = '•';
    return bullet;
  }
}

const bulletWidget = Decoration.replace({ widget: new BulletWidget() });
const hiddenMark = Decoration.replace({});
const codeBlockLine = Decoration.line({ class: 'cm-note-codeblock' });
const quoteLine = Decoration.line({ class: 'cm-note-quote' });
const inlineCode = Decoration.mark({ class: 'cm-note-inline-code' });

class NoteAssetWidget extends WidgetType {
  constructor(
    private readonly assetId: string,
    private readonly alt: string,
    private readonly projectRef: ProjectRef | null,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return other instanceof NoteAssetWidget && other.assetId === this.assetId && other.alt === this.alt;
  }

  toDOM(): HTMLElement {
    const wrapper = document.createElement('span');
    wrapper.className = 'cm-note-asset';
    if (this.projectRef) {
      const image = document.createElement('img');
      image.className = 'cm-note-asset-image';
      image.alt = this.alt;
      image.title = this.alt;
      image.draggable = false;
      image.src = noteAssetUrl(this.projectRef, this.assetId);
      image.addEventListener('error', () => {
        wrapper.replaceChildren(document.createTextNode(this.alt || this.assetId));
      });
      wrapper.append(image);
    } else {
      wrapper.textContent = this.alt || this.assetId;
    }
    return wrapper;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

// SAFETY: the widget reads the project this editor was opened for; null renders the asset filename instead of an image.
const projectRefRef = { current: null as ProjectRef | null };
const NOTE_ASSET_IMAGE_RE = /^!\[([^\]]*)\]\(\s*(?:<([^>]*)>|([^)\s]+))(?:\s+["'][^)]*)?\)$/;

const activeLines = (view: EditorView): Set<number> => {
  const lines = new Set<number>();
  if (!view.hasFocus) return lines;
  for (const range of view.state.selection.ranges) {
    const first = view.state.doc.lineAt(range.from).number;
    const last = view.state.doc.lineAt(range.to).number;
    for (let line = first; line <= last; line += 1) lines.add(line);
  }
  return lines;
};

const buildDecorations = (view: EditorView): DecorationSet => {
  const { state } = view;
  const active = activeLines(view);
  const isActive = (position: number) => active.has(state.doc.lineAt(position).number);
  const marks: Range<Decoration>[] = [];
  const lineClasses = new Map<number, Decoration>();

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.name === 'Image' && !isActive(node.from)) {
          const line = state.doc.lineAt(node.from);
          const text = state.doc.sliceString(line.from, line.to).trim();
          const match = NOTE_ASSET_IMAGE_RE.exec(text);
          const assetId = match ? parseNoteAssetReference(match[2] ?? match[3]) : null;
          if (match && assetId) {
            marks.push(Decoration.replace({ widget: new NoteAssetWidget(assetId, match[1] ?? '', projectRefRef.current) }).range(line.from, line.to));
            return false;
          }
        }
        const headingClass = HEADING_LINE_CLASS.get(node.name);
        if (headingClass) {
          const line = state.doc.lineAt(node.from);
          lineClasses.set(line.from, Decoration.line({ class: headingClass }));
          return;
        }
        if (node.name === 'FencedCode' || node.name === 'Blockquote') {
          const decoration = node.name === 'FencedCode' ? codeBlockLine : quoteLine;
          for (let line = state.doc.lineAt(node.from); ; line = state.doc.line(line.number + 1)) {
            lineClasses.set(line.from, decoration);
            if (line.to >= node.to || line.number === state.doc.lines) break;
          }
          return node.name === 'Blockquote';
        }
        if (node.name === 'InlineCode') {
          marks.push(inlineCode.range(node.from, node.to));
        }
        if (node.name === 'ListMark' && !isActive(node.from)) {
          const text = state.doc.sliceString(node.from, node.to);
          if (text === '-' || text === '*' || text === '+') marks.push(bulletWidget.range(node.from, node.to));
          return;
        }
        if (!HIDDEN_MARKS.has(node.name) || isActive(node.from)) return;
        let end = node.to;
        if ((node.name === 'HeaderMark' || node.name === 'QuoteMark') && state.doc.sliceString(end, end + 1) === ' ') end += 1;
        if (node.name === 'URL' && node.node.parent?.name !== 'Link') return;
        if (end > node.from) marks.push(hiddenMark.range(node.from, end));
      },
    });
  }

  const builder = new RangeSetBuilder<Decoration>();
  const all: Range<Decoration>[] = [
    ...Array.from(lineClasses, ([position, decoration]) => decoration.range(position)),
    ...marks,
  ].sort((left, right) => left.from - right.from || left.value.startSide - right.value.startSide);
  for (const range of all) builder.add(range.from, range.to, range.value);
  return builder.finish();
};

const livePreview = ViewPlugin.fromClass(class {
  decorations: DecorationSet;

  constructor(view: EditorView) {
    this.decorations = buildDecorations(view);
  }

  update(update: ViewUpdate) {
    if (update.docChanged || update.viewportChanged || update.selectionSet || update.focusChanged) {
      this.decorations = buildDecorations(update.view);
    }
  }
}, { decorations: (plugin) => plugin.decorations });

const noteHighlight = HighlightStyle.define([
  { tag: tags.heading, fontWeight: '600' },
  { tag: tags.strong, fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, color: 'var(--primary)', textDecoration: 'underline' },
  { tag: tags.url, color: 'var(--muted-foreground)' },
  { tag: tags.monospace, fontFamily: 'var(--font-mono)', fontSize: '0.9em' },
  { tag: tags.processingInstruction, color: 'var(--muted-foreground)' },
  { tag: tags.quote, color: 'var(--muted-foreground)' },
]);

const noteTheme = EditorView.theme({
  '&': { height: '100%', color: 'inherit', backgroundColor: 'transparent', fontSize: 'inherit' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.6', overflow: 'auto' },
  '.cm-content': { padding: '0 0 2rem', caretColor: 'var(--foreground)' },
  '.cm-line': { padding: '0' },
  '.cm-cursor': { borderLeftColor: 'var(--foreground)' },
  '.cm-note-h1': { fontSize: '1.5em', fontWeight: '600', paddingTop: '0.4em' },
  '.cm-note-h2': { fontSize: '1.3em', fontWeight: '600', paddingTop: '0.3em' },
  '.cm-note-h3': { fontSize: '1.15em', fontWeight: '600', paddingTop: '0.2em' },
  '.cm-note-h4': { fontWeight: '600' },
  '.cm-note-inline-code': {
    backgroundColor: 'color-mix(in srgb, var(--markdown-inline-code-bg, var(--surface-subtle)) 50%, transparent)',
    color: 'color-mix(in srgb, var(--markdown-inline-code, var(--foreground)) 90%, transparent)',
    borderRadius: '0.375rem',
    padding: '0.1rem 0.35rem',
  },
  '.cm-note-bullet': { color: 'var(--muted-foreground)', paddingInlineEnd: '0.1em' },
  '.cm-note-codeblock': {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.9em',
    backgroundColor: 'var(--surface-muted)',
    paddingInline: '0.75em',
  },
  '.cm-note-quote': {
    color: 'var(--muted-foreground)',
    borderInlineStart: '2px solid var(--interactive-border)',
    paddingInlineStart: '0.75em',
  },
  '.cm-placeholder': { color: 'var(--muted-foreground)' },
  '.cm-note-asset': { display: 'inline-block', verticalAlign: 'bottom' },
  '.cm-note-asset-image': { display: 'block', maxWidth: '100%', maxHeight: '12rem', width: 'auto', height: 'auto', borderRadius: '0.375rem' },
});

export const NoteEditor: React.FC<{
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  ariaLabel: string;
  maxLength: number;
  projectRef?: ProjectRef | null;
  onFiles?: (files: File[]) => void;
  insertRef?: React.MutableRefObject<((markdown: string) => void) | null>;
}> = ({ value, onChange, onBlur, ariaLabel, maxLength, projectRef = null, onFiles, insertRef }) => {
  projectRefRef.current = projectRef;
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const viewRef = React.useRef<EditorView | null>(null);
  const [scroller, setScroller] = React.useState<HTMLElement | null>(null);
  const onChangeRef = React.useRef(onChange);
  const onBlurRef = React.useRef(onBlur);
  const onFilesRef = React.useRef(onFiles);
  onChangeRef.current = onChange;
  onBlurRef.current = onBlur;
  onFilesRef.current = onFiles;

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          markdown({ base: markdownLanguage }),
          syntaxHighlighting(noteHighlight),
          livePreview,
          noteTheme,
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': ariaLabel, spellcheck: 'true' }),
          EditorState.changeFilter.of((transaction) => transaction.newDoc.length <= maxLength),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString());
          }),
          EditorView.domEventHandlers({
            blur: () => {
              onBlurRef.current();
            },
            paste: (event) => {
              const files = Array.from(event.clipboardData?.files ?? []);
              if (!files.length || !onFilesRef.current) return false;
              event.preventDefault();
              onFilesRef.current(files);
              return true;
            },
            drop: (event) => {
              const files = Array.from(event.dataTransfer?.files ?? []);
              if (!files.length || !onFilesRef.current) return false;
              event.preventDefault();
              onFilesRef.current(files);
              return true;
            },
          }),
        ],
      }),
    });
    viewRef.current = view;
    setScroller(view.scrollDOM);
    if (insertRef) {
      insertRef.current = (markdown: string) => {
        const current = view.state.doc.toString();
        const { from, to } = view.state.selection.main;
        const insert = `${markdown}\n`;
        if (current.length - (to - from) + insert.length > maxLength) return;
        view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
        view.focus();
      };
    }
    return () => {
      if (insertRef) insertRef.current = null;
      viewRef.current = null;
      setScroller(null);
      view.destroy();
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.doc.toString() === value) return;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
  }, [value]);

  return (
    <div className="relative h-full min-h-0">
      <div ref={hostRef} className="h-full min-h-0 typography-markdown-body text-foreground" />
      <AttachedOverlayScrollbar scroller={scroller} disableHorizontal />
    </div>
  );
};

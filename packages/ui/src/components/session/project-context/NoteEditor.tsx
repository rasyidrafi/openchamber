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
import { useOptionalThemeSystem } from '@/contexts/useThemeSystem';
import { getFileTypeIconHref } from '@/lib/fileTypeIcons';
import { INTERACTIVE_REFERENCE_CHIP_CLASS, REFERENCE_CHIP_LABEL_CLASS } from '@/lib/messages/inlineMessageLinks';
import { assetUrl, parseAssetReference } from '@/lib/noteAssets';
import type { ProjectAttachment, ProjectRef } from '@/lib/projectContextApi';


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
    private readonly label: string,
    private readonly kind: 'image' | 'file',
    private readonly url: string | null,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return other instanceof NoteAssetWidget
      && other.assetId === this.assetId
      && other.label === this.label
      && other.kind === this.kind
      && other.url === this.url;
  }

  toDOM(): HTMLElement {
    const wrapper = document.createElement('span');
    wrapper.className = 'cm-note-asset';
    if (!this.url) {
      wrapper.textContent = this.label || this.assetId;
      return wrapper;
    }
    if (this.kind === 'file') {
      wrapper.className = 'cm-note-asset cm-note-asset-file';
      wrapper.append(noteAssetFileChip(this.url, this.label || this.assetId));
      return wrapper;
    }
    const image = document.createElement('img');
    image.className = 'cm-note-asset-image';
    image.alt = this.label;
    image.title = this.label;
    image.draggable = false;
    image.src = this.url;
    image.addEventListener('error', () => {
      wrapper.replaceChildren(document.createTextNode(this.label || this.assetId));
    });
    wrapper.append(image);
    return wrapper;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

const noteAssetFileChip = (href: string, filename: string): HTMLElement => {
  const link = document.createElement('a');
  link.setAttribute('href', href);
  link.setAttribute('target', '_blank');
  link.setAttribute('rel', 'noopener noreferrer');
  link.className = INTERACTIVE_REFERENCE_CHIP_CLASS;
  link.title = filename;

  const icon = document.createElementNS(SVG_NAMESPACE, 'svg');
  icon.setAttribute('class', 'h-[1.1em] w-[1.1em] shrink-0');
  icon.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NAMESPACE, 'use');
  const iconHref = getFileTypeIconHref(filename, { themeVariant: themeVariantRef.current });
  use.setAttribute('href', iconHref);
  icon.append(use);

  const label = document.createElement('span');
  label.className = REFERENCE_CHIP_LABEL_CLASS;
  label.textContent = filename;

  link.append(icon, label);
  return link;
};

// SAFETY: the widgets read the project this editor was opened for; null renders the asset filename instead of an image.
const projectRefRef = { current: null as ProjectRef | null };
// SAFETY: the widgets read the attachments of the note this editor was opened for; an empty list renders the asset filename instead of a chip.
const attachmentsRef = { current: [] as ProjectAttachment[] };
// SAFETY: the file chip reads the theme variant the decoration was drawn under; the next decoration pass picks up a switch.
const themeVariantRef = { current: 'dark' as 'light' | 'dark' };
const NOTE_ASSET_IMAGE_RE = /^!\[([^\]]*)\]\(\s*(?:<([^>]*)>|([^)\s]+))(?:\s+["'][^)]*)?\)$/;
const NOTE_ASSET_LINK_RE = /^\[([^\]]*)\]\(\s*(?:<([^>]*)>|([^)\s]+))(?:\s+["'][^)]*)?\)$/;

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
        if ((node.name === 'Image' || node.name === 'Link') && !isActive(node.from)) {
          const text = state.doc.sliceString(node.from, node.to);
          const pattern = node.name === 'Image' ? NOTE_ASSET_IMAGE_RE : NOTE_ASSET_LINK_RE;
          const match = pattern.exec(text);
          const assetId = match ? parseAssetReference(match[2] ?? match[3]) : null;
          if (match && assetId) {
            const projectRef = projectRefRef.current;
            const known = attrsByIdInEditor(assetId);
            const kind = known
              ? (known.mime.startsWith('image/') ? 'image' : 'file')
              : (node.name === 'Image' ? 'image' : 'file');
            const widget = new NoteAssetWidget(
              assetId,
              match[1] ?? '',
              kind,
              projectRef ? assetUrl(projectRef, assetId) : null,
            );
            marks.push(Decoration.replace({ widget }).range(node.from, node.to));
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

const attrsByIdInEditor = (assetId: string) => attachmentsRef.current.find((entry) => entry.id === assetId) ?? null;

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
  attachments?: ProjectAttachment[];
  onFiles?: (files: File[]) => void;
  insertRef?: React.MutableRefObject<((markdown: string) => void) | null>;
}> = ({ value, onChange, onBlur, ariaLabel, maxLength, projectRef = null, attachments, onFiles, insertRef }) => {
  projectRefRef.current = projectRef;
  attachmentsRef.current = attachments ?? [];
  const themeSystem = useOptionalThemeSystem();
  const themeVariant = themeSystem?.currentTheme.metadata.variant === 'light' ? 'light' : 'dark';
  themeVariantRef.current = themeVariant;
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
        const before = current.slice(0, from);
        const separator = before.length === 0 || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';        const insert = `${separator}${markdown}\n`;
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

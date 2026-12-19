import { getRuntimeUrlResolver } from '@/lib/runtime-url';
import type { ProjectRef } from '@/lib/projectContextApi';
import { resolveProjectContextId } from '@/lib/projectContextApi';

export const parseNoteAssetReference = (source: string | null | undefined): string | null => {
  if (!source) return null;
  const match = /^oc-note-asset:\/\/([A-Za-z0-9][A-Za-z0-9_-]*)$/.exec(source.trim());
  return match?.[1] ?? null;
};

export const noteAssetUrl = (project: ProjectRef, assetId: string): string => (
  getRuntimeUrlResolver().authenticatedAsset(`/api/project-context/${encodeURIComponent(resolveProjectContextId(project))}/notes/assets/${encodeURIComponent(assetId)}`)
);

const NOTE_ASSET_MARKDOWN = /!?\[([^\]]*)\]\(oc-note-asset:\/\/[A-Za-z0-9][A-Za-z0-9_-]*\)/g;
const NOTE_ASSET_URL_PATH = /\/notes\/assets\/[A-Za-z0-9][A-Za-z0-9_-]*(?:[/?#]|$)/;

export const extractNoteAssetMarkdown = (source: string) => {
  const references = [...source.matchAll(NOTE_ASSET_MARKDOWN)].map((match) => ({
    markdown: match[0],
    filename: (match[1] ?? '').trim(),
  }));
  const text = source.replace(NOTE_ASSET_MARKDOWN, ' ').replace(/[ \t]+/g, ' ').trim();
  return { text, references };
};

export const isNoteAssetUrl = (source: string | null | undefined): boolean => (
  NOTE_ASSET_URL_PATH.test(source ?? '')
);

const cleanFilename = (filename: string): string => filename.replace(/[[]\]\n\r]/g, '_');

export const noteAssetMarkdown = (filename: string, assetId: string): string => (
  `![${cleanFilename(filename)}](oc-note-asset://${assetId})`
);

export const noteFileMarkdown = (filename: string, assetId: string): string => (
  `[${cleanFilename(filename)}](oc-note-asset://${assetId})`
);

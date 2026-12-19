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

const cleanFilename = (filename: string): string => filename.replace(/[[]\]\n\r]/g, '_');

export const noteAssetMarkdown = (filename: string, assetId: string): string => (
  `![${cleanFilename(filename)}](oc-note-asset://${assetId})`
);

export const noteFileMarkdown = (filename: string, assetId: string): string => (
  `[${cleanFilename(filename)}](oc-note-asset://${assetId})`
);

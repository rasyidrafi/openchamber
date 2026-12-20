import { getRuntimeUrlResolver } from '@/lib/runtime-url';
import type { ProjectRef } from '@/lib/projectContextApi';
import { resolveProjectContextId } from '@/lib/projectContextApi';

const ASSET_SCHEME = 'oc-asset://';
const LEGACY_SCHEME = 'oc-note-asset://';
const ASSET_ID = '[A-Za-z0-9][A-Za-z0-9_-]*';

export const parseAssetReference = (source: string | null | undefined): string | null => {
  if (!source) return null;
  const match = new RegExp(`^(?:${ASSET_SCHEME}|${LEGACY_SCHEME})(${ASSET_ID})$`).exec(source.trim());
  return match?.[1] ?? null;
};


export const assetUrl = (project: ProjectRef, assetId: string): string => (
  getRuntimeUrlResolver().authenticatedAsset(`/api/project-context/${encodeURIComponent(resolveProjectContextId(project))}/notes/assets/${encodeURIComponent(assetId)}`)
);



const ASSET_MARKDOWN = new RegExp(`!?\\[([^\\]]*)\\]\\((?:${ASSET_SCHEME}|${LEGACY_SCHEME})${ASSET_ID}\\)`, 'g');
const ASSET_URL_PATH = /\/notes\/assets\/[A-Za-z0-9][A-Za-z0-9_-]*(?:[/?#]|$)/;
const PLAN_ASSET_URL_PATH = /\/assets\/[A-Za-z0-9][A-Za-z0-9_-]*(?:[/?#]|$)/;

export const extractAssetMarkdown = (source: string) => {
  const references = [...source.matchAll(ASSET_MARKDOWN)].map((match) => ({
    markdown: match[0],
    filename: (match[1] ?? '').trim(),
  }));
  const text = source.replace(ASSET_MARKDOWN, ' ').replace(/[ \t]+/g, ' ').trim();
  return { text, references };
};


export const isAssetUrl = (source: string | null | undefined): boolean => (
  ASSET_URL_PATH.test(source ?? '') || PLAN_ASSET_URL_PATH.test(source ?? '')
);


const cleanFilename = (filename: string): string => filename.replace(/[[\]\n\r]/g, '_');

export const assetMarkdown = (filename: string, assetId: string, kind: 'image' | 'file'): string => {
  const clean = cleanFilename(filename);
  return kind === 'image' ? `![${clean}](${ASSET_SCHEME}${assetId})` : `[${clean}](${ASSET_SCHEME}${assetId})`;
};


export const rewriteAssetScheme = (project: ProjectRef, body: string): string => body.replace(
  new RegExp(`oc-(?:note-)?asset://(${ASSET_ID})`, 'g'),
  (_match, assetId: string) => assetUrl(project, assetId),
);

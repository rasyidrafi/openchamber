import React from 'react';
import { assetMarkdown, rewriteAssetScheme } from '@/lib/noteAssets';
import { noteAssetMarkdownComponents } from '@/components/session/project-context/NoteAssetMarkdown';
import { uploadPlanAsset, type ProjectRef } from '@/lib/projectContextApi';
import { prepareAttachmentFile } from '@/sync/attachment-files';
import { toast } from '@/components/ui';

type PlanAttachTranslate = (key: 'planView.attachUnsupported' | 'planView.attachTooLarge' | 'planView.attachFailed', params?: { name: string }) => string;

const LEADING_HEADING = /^\s*#\s+.+?(?:\n+|$)/;

const appendAssetMarkdown = (current: string, markdown: string): string =>
  `${current.trimEnd()}${current.trim() ? '\n\n' : ''}${markdown}\n`;

export const usePlanAttachments = (input: {
  savedPlanProjectRef: ProjectRef | null;
  savedPlanId: string | null;
  setContent: React.Dispatch<React.SetStateAction<string>>;
  t: PlanAttachTranslate;
}) => {
  const { savedPlanProjectRef, savedPlanId, setContent, t } = input;
  const [planSource, setPlanSource] = React.useState<'shared' | 'personal' | null>(null);
  const [attachingPlanFile, setAttachingPlanFile] = React.useState(false);
  const planFileInputRef = React.useRef<HTMLInputElement | null>(null);

  const previewContentOf = React.useCallback((content: string): string => {
    const heading = LEADING_HEADING.exec(content);
    const body = heading ? content.slice(heading[0].length) : content;
    return savedPlanProjectRef ? rewriteAssetScheme(savedPlanProjectRef, body) : body;
  }, [savedPlanProjectRef]);

  const attachPlanFiles = React.useCallback(async (files: File[]) => {
    if (!files.length || attachingPlanFile || !savedPlanProjectRef || !savedPlanId || planSource === 'shared') return;
    setAttachingPlanFile(true);
    try {
      for (const file of files) {
        const prepared = await Promise.resolve().then(() => prepareAttachmentFile(file)).catch(() => undefined);
        const candidate = prepared?.file ?? file;
        const mime = prepared?.mimeType ?? candidate.type;
        const isImage = mime.startsWith('image/') && mime !== 'image/svg+xml';
        const isPdf = mime === 'application/pdf';
        if (!isImage && !isPdf) {
          toast.error(t('planView.attachUnsupported', { name: file.name }));
          continue;
        }
        if (candidate.size > 10 * 1024 * 1024) {
          toast.error(t('planView.attachTooLarge', { name: file.name }));
          continue;
        }
        try {
          const asset = await uploadPlanAsset(savedPlanProjectRef, savedPlanId, candidate);
          const markdown = assetMarkdown(candidate.name, asset.id, isImage ? 'image' : 'file');
          setContent((current) => appendAssetMarkdown(current, markdown));
        } catch {
          toast.error(t('planView.attachFailed', { name: file.name }));
        }
      }
    } finally {
      setAttachingPlanFile(false);
    }
  }, [attachingPlanFile, planSource, savedPlanId, savedPlanProjectRef, t, setContent]);

  const planExtraComponents = planSource === 'personal' ? noteAssetMarkdownComponents : undefined;

  return {
    planSource,
    attachingPlanFile,
    planFileInputRef,
    setPlanSource,
    attachPlanFiles,
    previewContentOf,
    planExtraComponents,
  };
};
export const planAttachToolbarAction = (input: {
  source: 'shared' | 'personal' | null;
  disabled: boolean;
  label: string;
  onSelect: () => void;
}) => input.source === 'personal' ? [{
  id: 'attach',
  label: input.label,
  icon: 'attachment-2' as const,
  disabled: input.disabled,
  onSelect: input.onSelect,
}] : [];

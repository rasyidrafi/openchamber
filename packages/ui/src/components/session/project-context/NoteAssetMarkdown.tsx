/* oxlint-disable react/only-export-components -- the components are private and assembled into the exported map */
import React from 'react';
import type { Components, ExtraProps } from 'streamdown';

import { MarkdownLink } from '@/components/chat/markdown/MarkdownLink';
import { MarkdownImage } from '@/components/chat/markdown/MarkdownMedia';
import { markdownLinkText } from '@/components/chat/markdown/markdownLinkActions';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { INTERACTIVE_REFERENCE_CHIP_CLASS, REFERENCE_CHIP_LABEL_CLASS } from '@/lib/messages/inlineMessageLinks';
import { isNoteAssetUrl } from '@/lib/noteAssets';

const NoteAssetChip: React.FC<{ href: string; filename: string }> = ({ href, filename }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className={INTERACTIVE_REFERENCE_CHIP_CLASS}
    title={filename}
  >
    <FileTypeIcon filePath={filename} className="h-[1.1em] w-[1.1em] shrink-0" />
    <span className={REFERENCE_CHIP_LABEL_CLASS}>{filename}</span>
  </a>
);

type NoteAssetImageProps = React.ComponentProps<'img'> & ExtraProps & { 'data-oc-media-source'?: string };

const NoteAssetImage: React.FC<NoteAssetImageProps> = (props) => {
  const source = props['data-oc-media-source'] ?? props.src ?? '';
  if (!isNoteAssetUrl(source)) return <MarkdownImage {...props} />;
  return <NoteAssetChip href={source} filename={props.alt?.trim() || source} />;
};

const NoteAssetLink: React.FC<React.ComponentProps<'a'> & ExtraProps> = (props) => {
  const href = props.href ?? '';
  const filename = markdownLinkText(props.node);
  if (!filename || !isNoteAssetUrl(href)) return <MarkdownLink {...props} />;
  return <NoteAssetChip href={href} filename={filename} />;
};

export const noteAssetMarkdownComponents: Components = {
  img: NoteAssetImage,
  a: NoteAssetLink,
};

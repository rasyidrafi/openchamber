import React from 'react';

export const PlanAttachmentInput = (props: {
  visible: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onFiles: (files: File[]) => void;
}) => props.visible ? (
  <input
    ref={props.inputRef}
    type="file"
    multiple
    accept="image/png,image/jpeg,image/gif,image/webp,image/heic,image/heif,application/pdf"
    className="hidden"
    aria-hidden="true"
    tabIndex={-1}
    onChange={(event) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = '';
      props.onFiles(files);
    }}
  />
) : null;

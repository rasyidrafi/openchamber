import React from 'react';
import { Button } from '@/components/ui/button';
import { PanelEmptyContent, PanelEmptyState } from '@/components/ui/PanelEmptyState';
import { Icon } from "@/components/icon/Icon";
import { useI18n } from '@/lib/i18n';
import { useGitCleanLine } from './useGitCleanLine';

interface GitEmptyStateProps {
  inline?: boolean;
  onOpenStashes?: () => void;
}

export const GitEmptyState: React.FC<GitEmptyStateProps> = ({ inline, onOpenStashes }) => {
  const { t } = useI18n();
  const description = useGitCleanLine(t('gitView.empty.cleanDescription'));
  const Empty = inline ? PanelEmptyContent : PanelEmptyState;
  return (
    <Empty icon="git-commit" title={t('gitView.empty.cleanTitle')} description={description}>
      {onOpenStashes ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onOpenStashes}
          className="gap-1.5"
        >
          <Icon name="archive-stack" className="size-4" />
          {t('gitView.stashes.title')}
        </Button>
      ) : null}
    </Empty>
  );
};

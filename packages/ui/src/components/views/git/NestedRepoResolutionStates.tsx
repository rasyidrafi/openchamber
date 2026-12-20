import React from 'react';

import { Button } from '@/components/ui/button';
import { PanelEmptyState } from '@/components/ui/PanelEmptyState';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import type { NestedRepoDiscovery } from '@/stores/useGitStore';

import { InitializeGitButton } from './InitializeGitButton';

type NestedRepoResolutionStatesProps = {
  root: string | null;
  rootIsGitRepo: boolean | null;
  resolvedIsGitRepo: boolean | null;
  nestedRepos: NestedRepoDiscovery | undefined;
  onRetryDiscovery: () => void;
  emptyStateFooter?: React.ReactNode;
};

export const NestedRepoResolutionStates: React.FC<NestedRepoResolutionStatesProps> = ({
  root,
  rootIsGitRepo,
  resolvedIsGitRepo,
  nestedRepos,
  onRetryDiscovery,
  emptyStateFooter,
}) => {
  const { t } = useI18n();

  if (rootIsGitRepo !== false) return null;
  if (resolvedIsGitRepo === true) return null;

  if (nestedRepos === undefined || nestedRepos === null) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-4 text-center">
        <Icon name="loader-4" className="mb-3 size-6 animate-spin text-muted-foreground" />
        <p className="typography-ui-label font-semibold text-foreground">
          {nestedRepos === null
            ? t('gitView.empty.discoverFailed')
            : t('gitView.empty.discoveringRepositories')}
        </p>
        {nestedRepos === null ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3 gap-1.5"
            onClick={onRetryDiscovery}
          >
            <Icon name="refresh" className="size-4" />
            {t('gitView.empty.retryDiscovery')}
          </Button>
        ) : null}
      </div>
    );
  }

  if (nestedRepos === 'unsupported' || nestedRepos.length === 0) {
    return (
      <PanelEmptyState icon="git-branch" title={t('gitView.empty.notGitRepository')} description={t('gitView.empty.notGitRepositoryDescription')}>
        {root ? <InitializeGitButton directory={root} /> : null}
        {emptyStateFooter}
      </PanelEmptyState>
    );
  }

  return (
    <div className="flex h-full flex-col items-center justify-center px-4 text-center">
      <Icon name="loader-4" className="mb-3 size-6 animate-spin text-muted-foreground" />
      <p className="typography-ui-label font-semibold text-foreground">
        {t('gitView.loading.checkingRepository')}
      </p>
    </div>
  );
};

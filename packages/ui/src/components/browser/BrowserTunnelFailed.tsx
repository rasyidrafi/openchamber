import React from 'react';

import { PanelEmptyState } from '@/components/ui/PanelEmptyState';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { spaceIdOfLocation } from '@/lib/locations/location';
import { tunnelFailedHintKey, useMachineNameOf } from './previewPlaceHints';

export const BrowserTunnelFailed: React.FC<{ directory: string; url: string; onlyOnHub?: string | null; onRetry?: () => void }> = ({ directory, url, onlyOnHub, onRetry }) => {
  const { t } = useI18n();
  const machine = useMachineNameOf(directory);
  return (
    <PanelEmptyState
      icon={spaceIdOfLocation(directory) !== null ? 'instance' : 'error-warning'}
      title={onlyOnHub ? t('contextPanel.browser.machinePreviewOnlyOnHub.title', { machine: machine ?? '' }) : t('contextPanel.browser.tunnelFailed')}
      description={onlyOnHub ? t('contextPanel.browser.machinePreviewOnlyOnHub.hint', { hub: onlyOnHub }) : t(tunnelFailedHintKey(directory), { url, machine: machine ?? '' })}
    >
      {onRetry && !onlyOnHub ? (
        <Button type="button" onClick={onRetry}>
          {t('contextPanel.preview.actions.retry')}
        </Button>
      ) : null}
    </PanelEmptyState>
  );
};

import React from 'react';

import { shownEffortLabel } from '@/components/chat/mobileControlsUtils';
import { Icon } from '@/components/icon/Icon';
import { HeaderPlaceMark } from '@/components/session/spaces/HeaderPlaceMark';
import { useSessionPlace } from '@/components/session/useSessionPlace';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { builtinAgentLabel } from '@/lib/agentLabel';
import { isChatDirectoryPath } from '@/lib/chatDirectories';
import { useI18n } from '@/lib/i18n';
import { getProviderModelDisplayName } from '@/lib/modelDisplay';
import { modelVariantNames } from '@/lib/modelVariants';
import { findCatalogModel } from '@/lib/opencode/model';
import { normalizePath } from '@/lib/pathNormalization';
import { useConfigStore } from '@/stores/useConfigStore';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useSession } from '@/sync/sync-context';

export const SideChatSessionLine: React.FC<{ sessionId: string; directory: string | null }> = ({ sessionId, directory }) => {
  const { t, locale } = useI18n();
  const live = useSession(sessionId);
  const listed = useGlobalSessionsStore((state) => state.entityById.get(sessionId));
  const session = live ?? listed;
  const providers = useConfigStore((state) => state.providers);
  const chatContext = isChatDirectoryPath(normalizePath(session?.directory ?? null));
  const { openDirectory, projectLabel, branchLabel } = useSessionPlace({
    sessionId,
    session,
    fallbackDirectory: directory ?? '',
    chatContext,
    activeProjectFallback: false,
  });

  const agent = session?.agent ? (locale !== 'en' && builtinAgentLabel(session.agent, t)) || session.agent : null;
  const provider = providers.find((entry) => entry.id === session?.model?.providerID);
  const modelId = session?.model?.id;
  const modelName = modelId ? getProviderModelDisplayName(provider, modelId) || null : null;
  const hasLevels = Boolean(modelId) && modelVariantNames(findCatalogModel(provider?.models, modelId ?? '')).length > 0;
  const effort = modelName && hasLevels ? shownEffortLabel(session?.model?.variant) : null;
  if (!projectLabel && !branchLabel && !agent && !modelName) return null;

  return (
    <div className="flex h-7 shrink-0 items-center justify-between gap-4 px-3 typography-micro text-muted-foreground select-none">
      <span className="flex min-w-0 items-center gap-3 [&_svg]:size-3.5">
        {projectLabel ? <span className="flex min-w-0 items-center gap-1">
          <Icon name="folder" className="shrink-0" />
          <span dir="auto" className="truncate text-foreground" title={projectLabel}>{projectLabel}</span>
        </span> : null}
        <HeaderPlaceMark directory={openDirectory || null} branch={branchLabel} draft={false} />
      </span>
      {agent || modelName ? (
        <span className="flex min-w-0 items-center gap-1.5">
          <Icon name="robot-2" className="size-3.5 shrink-0" />
          {agent ? <span dir="auto" className="truncate text-foreground" title={agent}>{agent}</span> : null}
          {agent && modelName ? <span aria-hidden="true" className="opacity-60">·</span> : null}
          {modelName ? <Tooltip>
            <TooltipTrigger asChild><span dir="auto" tabIndex={0} className="truncate focus-visible:text-foreground">{modelName}</span></TooltipTrigger>
            <TooltipContent side="top">
              {modelName}
              {effort ? <div>{t('chat.parallel.models.effortAria', { effort })}</div> : null}
            </TooltipContent>
          </Tooltip> : null}
        </span>
      ) : null}
    </div>
  );
};

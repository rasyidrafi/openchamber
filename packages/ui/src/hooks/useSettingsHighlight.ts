import React from 'react';
import { findSettingsSearchAnchor } from '@/lib/settings/search-notifications';
import { afterDelay } from '@/lib/timing/afterDelay';
import { onNextFrame } from '@/lib/timing/onNextFrame';
import { useAgentsStore } from '@/stores/useAgentsStore';

export function useSettingsHighlight(container: React.RefObject<HTMLElement | null>, item: string | null,
  page: string, toolDirectory: string | null | undefined, clear: (value: null) => void) {
  React.useEffect(() => {
    if (!item) return;
    const permission = item.startsWith('agents.permissions.openchamber');
    const machineTool = toolDirectory !== undefined && item.startsWith('sessions.agent-');
    if ((permission && page !== 'agents') || (machineTool && page !== 'general')) return clear(null);
    const agent = useAgentsStore.getState().selectedAgentName;
    let attempts = 0;
    const reveal = () => {
      if (permission && agent !== useAgentsStore.getState().selectedAgentName) return clear(null);
      const target = findSettingsSearchAnchor(container.current, item);
      if (!target) {
        if (!observer && ++attempts < 30) cancelFrame = onNextFrame(reveal);
        return;
      }
      observer?.disconnect();
      cancelFrame();
      clear(null);
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      target.setAttribute('data-settings-search-highlight', 'true');
      afterDelay(1600, () => target.removeAttribute('data-settings-search-highlight'));
    };
    const observer = permission || machineTool ? new MutationObserver(reveal) : null;
    if (container.current) observer?.observe(container.current, { childList: true, subtree: true });
    const expire = observer ? afterDelay(15000, () => clear(null)) : undefined;
    let cancelFrame = onNextFrame(reveal);
    return () => {
      expire?.();
      observer?.disconnect();
      cancelFrame();
    };
  }, [container, item, page, toolDirectory, clear]);
}

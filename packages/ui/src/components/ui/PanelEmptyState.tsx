import type { ReactNode } from 'react';

import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { ScrollableOverlay } from './ScrollableOverlay';

type PanelEmptyStateProps = {
  icon: IconName;
  title: string;
  description: string;
  children?: ReactNode;
};

export const PanelEmptyContent = ({ icon, title, description, children }: PanelEmptyStateProps) => (
  <div className="flex flex-1 flex-col px-5 py-6">
    <div className="m-auto flex w-full max-w-sm shrink-0 flex-col items-center gap-4 [overflow-wrap:anywhere]">
      <div className="flex w-full flex-col items-center gap-2 text-center text-balance">
        <Icon name={icon} className="size-6 text-muted-foreground" />
        <h2 className="typography-ui-label font-semibold text-foreground">{title}</h2>
        <p className="typography-meta text-muted-foreground text-pretty">{description}</p>
      </div>
      {children}
    </div>
  </div>
);

export const PanelEmptyState = (props: PanelEmptyStateProps) => (
  <ScrollableOverlay outerClassName="h-full" className="flex flex-col" disableHorizontal>
    <PanelEmptyContent {...props} />
  </ScrollableOverlay>
);

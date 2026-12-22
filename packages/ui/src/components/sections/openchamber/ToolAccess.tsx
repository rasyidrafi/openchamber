import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { useToolAccess } from '@/hooks/useToolAccess';
import type { Agent } from '@/lib/opencode/model';
import { agentTools } from '@/lib/settings/agentTools';
import { selectSettingsTarget, settingsTarget } from '@/lib/settings/machine-target';
import { useAgentsStore } from '@/stores/useAgentsStore';
import { useUIStore } from '@/stores/useUIStore';
import { toolPermission } from '../agents/agentPermissionModel';

const Catalog = React.createContext<{ agents: Agent[]; machine: string | null; directory: string | null } | null>(null);

export function ToolAccessScope({ children, machine = null }: { children: React.ReactNode; machine?: string | null }) {
  const { t } = useI18n();
  const { directory, agents } = useToolAccess(machine);
  const scope = directory ? `${t('settings.common.scope.project')}: ${directory}` : t('settings.common.scope.global');
  return <Catalog.Provider value={agents?.length ? { agents, machine, directory } : null}>
    <p className="typography-meta text-muted-foreground wrap-anywhere" role="status">
      {t('settings.agents.page.section.toolPermissions')} · {scope}
      {agents === undefined ? ` · ${t('common.loading')}` : !agents?.length ? ` · ${t('common.unavailable')}` : null}
    </p>
    {children}
  </Catalog.Provider>;
}

export function ToolAccess({ item }: { item: string }) {
  const { t } = useI18n();
  const catalog = React.useContext(Catalog);
  const [expanded, setExpanded] = React.useState(false);
  const tool = agentTools.find(entry => entry.item === item);
  if (!tool || !catalog) return null;
  const { agents, machine, directory } = catalog;
  const entries = agents.map(agent => ({ name: agent.name, effect: toolPermission(tool.action, agent.permissions) }));
  const count = entries.filter(entry => entry.effect !== 'deny').length;
  const open = (name: string) => {
    const scope = directory ? 'checkout' : 'machine';
    const current = settingsTarget('opencode', scope);
    if (current.machine !== machine || current.directory !== directory) selectSettingsTarget('opencode', machine, directory);
    const selected = settingsTarget('opencode', scope);
    if (!selected.available || selected.machine !== machine || selected.directory !== directory) return;
    useAgentsStore.getState().setSelectedAgent(name);
    useUIStore.getState().requestSettingsJump('agents', `agents.permissions.${tool.action}`, directory);
  };
  return <div className="typography-meta mt-1">
    <button type="button" aria-expanded={expanded} className="inline-flex items-center gap-1 text-start text-muted-foreground hover:text-foreground" onClick={() => setExpanded(!expanded)}>
      {count === 0 && <Icon name="error-warning" className="size-4 shrink-0 text-[var(--status-warning)]" />}
      {count ? t('settings.openchamber.tools.access.count', { count, total: agents.length }) : t('settings.openchamber.tools.access.none')}
      <Icon name={expanded ? 'arrow-down-s' : 'arrow-right-s'} className="size-4 shrink-0" />
    </button>
    {expanded && <div className="oc-tile mt-1 rounded-lg p-2">
      <code dir="ltr" className="block px-2 typography-micro text-muted-foreground wrap-anywhere">
        {tool.action === 'openchamber' ? 'openchamber · openchamber_lead · openchamber_squad' : tool.action}
      </code>
      {entries.map(({ name, effect }) => <Button key={name} variant="ghost" size="sm" className="w-full justify-between gap-2" onClick={() => open(name)}>
        <span className="truncate" dir="auto">{name}</span>
        <span className="ms-auto text-muted-foreground">{effect === 'mixed' ? t('settings.scope.mixed') : t(`settings.agents.page.permissionsEditor.action.${effect}`)}</span>
        <Icon name="arrow-right-s" className="size-4" />
      </Button>)}
    </div>}
  </div>;
}

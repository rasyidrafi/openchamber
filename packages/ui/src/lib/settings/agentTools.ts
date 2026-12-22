import type { I18nKey } from '@/lib/i18n';
import type { useUIStore } from '@/stores/useUIStore';

type ToolSwitch = Extract<keyof ReturnType<typeof useUIStore.getState>, `agent${string}ToolEnabled`>;

type AgentTool = { action: string; item: string; enabled: ToolSwitch; label: I18nKey; summary: I18nKey };

function tool(name: string, enabled: ToolSwitch, label: I18nKey, summary: I18nKey): AgentTool {
  return {
    action: name === 'control' ? 'openchamber' : `openchamber_${name}`,
    item: `sessions.agent-${name}-tool`, label, enabled, summary,
  };
}

export const agentToolGroups: { title: I18nKey; tools: AgentTool[] }[] = [
  { title: 'settings.openchamber.tools.group.work', tools: [
    tool('control', 'agentControlToolEnabled', 'settings.openchamber.tools.name.control', 'settings.openchamber.tools.field.agentControlToolSummary'),
    tool('workflow', 'agentWorkflowToolEnabled', 'settings.openchamber.tools.name.workflow', 'settings.openchamber.tools.field.agentWorkflowToolSummary'),
    tool('schedule', 'agentScheduleToolEnabled', 'settings.openchamber.tools.name.schedule', 'settings.openchamber.tools.field.agentScheduleToolSummary'),
  ] },
  { title: 'settings.openchamber.tools.group.execution', tools: [
    tool('web', 'agentWebToolEnabled', 'settings.openchamber.tools.name.web', 'settings.openchamber.tools.field.agentWebToolSummary'),
    tool('terminal', 'agentTerminalToolEnabled', 'settings.openchamber.tools.name.terminal', 'settings.openchamber.tools.field.agentTerminalToolSummary'),
    tool('actions', 'agentActionsToolEnabled', 'settings.openchamber.tools.field.agentActionsTool', 'settings.openchamber.tools.field.agentActionsToolSummary'),
  ] },
  { title: 'settings.openchamber.tools.group.chat', tools: [
    tool('render', 'agentRenderToolEnabled', 'settings.openchamber.tools.name.render', 'settings.openchamber.tools.field.agentRenderToolSummary'),
    tool('image', 'agentImageToolEnabled', 'settings.openchamber.tools.name.image', 'settings.openchamber.tools.field.agentImageToolSummary'),
    tool('secret', 'agentSecretToolEnabled', 'settings.openchamber.tools.name.secret', 'settings.openchamber.tools.field.agentSecretToolSummary'),
    tool('notify', 'agentNotifyToolEnabled', 'settings.openchamber.tools.name.notify', 'settings.openchamber.tools.field.agentNotifyToolSummary'),
  ] },
  { title: 'settings.openchamber.tools.group.knowledge', tools: [
    tool('memory', 'agentMemoryToolEnabled', 'settings.openchamber.tools.name.memory', 'settings.openchamber.tools.field.agentMemoryToolSummary'),
    tool('knowledge', 'agentKnowledgeToolEnabled', 'settings.openchamber.tools.name.knowledge', 'settings.openchamber.tools.field.agentKnowledgeToolSummary'),
  ] },
  { title: 'settings.openchamber.tools.group.provider', tools: [
    tool('usage', 'agentUsageToolEnabled', 'settings.openchamber.tools.name.usage', 'settings.openchamber.tools.field.agentUsageToolSummary'),
  ] },
];

export const agentTools = agentToolGroups.flatMap(group => group.tools);

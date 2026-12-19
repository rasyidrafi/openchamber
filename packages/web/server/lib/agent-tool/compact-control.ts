import { OPENCHAMBER_CONTROL_ACTION_DEFINITIONS, OPENCHAMBER_USAGE_ACTION_DEFINITIONS } from '../openchamber-control/actions.js';
import { poolActions } from '../pools/actions.js';
import type { ParameterSchema } from './action-parameters.js';
import type { AgentToolInput } from './runtime.js';

export interface CompactDefinition {
  action: string;
  title: string;
  description: string;
}

export interface CompactToolSchema {
  definitions: readonly CompactDefinition[];
  parameters: Record<string, ParameterSchema>;
}

export interface CompactControlSchema {
  control: CompactToolSchema;
  lead: CompactToolSchema;
  pool: CompactToolSchema;
  usage: CompactToolSchema;
}

const baseDefinitions = new Map<string, CompactDefinition>(
  OPENCHAMBER_CONTROL_ACTION_DEFINITIONS.map((entry) => [entry.action, entry]),
);

const takeDefinition = (action: string, override: Partial<CompactDefinition> = {}): CompactDefinition => {
  const definition = baseDefinitions.get(action);
  if (!definition) throw new Error(`Missing OpenChamber action definition: ${action}`);
  return { ...definition, ...override };
};

const ordinaryDefinitions: CompactDefinition[] = [
  takeDefinition('projects.list'),
  takeDefinition('models.search'),
  takeDefinition('machines.list'),
  takeDefinition('session.create'),
  takeDefinition('session.send'),
  takeDefinition('session.list'),
  takeDefinition('session.messages', {
    description: 'Text messages and sessionStatus of sessionId; sessionStatus includes waitingOn when it waits for the user',
  }),
  takeDefinition('session.archive'),
  takeDefinition('session.fork', { description: 'Fork sessionId at messageId; prompt required' }),
  takeDefinition('session.moveToWorktree'),
  takeDefinition('session.link', {
    description: 'Link a pull request or issue to sessionId (default: this session); link {url,title,kind,identifier}; the same link again updates its title. With remove:true, remove the link named by link.url or link.identifier',
  }),
  {
    action: 'session.workState',
    title: 'Set work state',
    description: "Put sessionId (default: this session) in work with inWork:true, as the Track button does, or mark it done with inWork:false, as the Done button does. Only on the user's word; a later message puts it back",
  },
  takeDefinition('folder.create'),
  takeDefinition('folder.move', {
    description: "Move a worktree or session to a sidebar folder, or remove it from its folder when folder is null. Omit folder to list the sidebar folders. Targets this session's worktree (or this session in the project root) by default; optional sessionId or directory targets another. folder accepts an existing id or name, or a new name to create it. Use when the user or workflow calls for it",
  }),
  takeDefinition('work.name'),
  takeDefinition('wait.start', {
    description: takeDefinition('wait.start').description.replace(
      'See wait.list for available sources, limits and a Pool example.',
      "Omit source to list this session's waits and the sources it can start, with their args and a Pool example.",
    ),
  }),
  takeDefinition('wait.stop'),
  takeDefinition('watch.start', {
    description: takeDefinition('watch.start').description.replace(
      ' Mode quota watches providerId and window from usage.read for a drop to remainingPercent or a reset, without switching models.',
      '',
    ),
  }),
  takeDefinition('watch.read', {
    description: 'Full reports for this session, oldest first, plus its subscriptions. Optional watchId and limit, at most 100. Pass the returned cursor to continue.',
  }),
  takeDefinition('watch.stop'),
  takeDefinition('file.open'),
];

const leadDefinitions: CompactDefinition[] = [
  takeDefinition('lead.publish'),
  takeDefinition('lead.decisions'),
  takeDefinition('lead.brief'),
  takeDefinition('lead.digest'),
];

const poolDefinitions: CompactDefinition[] = poolActions
  .filter((entry) => entry.action !== 'pool.result');

export const COMPACT_ACTION_TITLES: Readonly<Record<string, string>> = Object.freeze({
  'session.workState': 'Set work state',
  'usage.watch': 'Watch usage limits',
});

export const COMPACT_CATALOG_LINES: Readonly<Record<string, string>> = Object.freeze({
  openchamber_lead: 'Lead tools for a session that owns a direction of work: publish the final answer, record decisions, and keep the brief and digest current',
  openchamber_pool: 'Team pools: a lead or primary session starts a team, reads status and results, and answers or steers workers; workers read team facts',
});

export const COMPACT_LEAD_TOOL_DESCRIPTION = "Lead tools for a session that owns a direction of work. One action per call: lead.publish sends the final answer to Chat, lead.decisions reads or records a decision, lead.brief keeps the brief, lead.digest updates Overview. A refusal throws inside a script.";

export const COMPACT_POOL_TOOL_DESCRIPTION = "Team pools: a lead or primary session starts a team on explicit user request, reads progress and evidence, changes roles, adds or answers work, and pauses, resumes or stops it. Pool workers read team facts with pool.knowledge. One action per call; status returns progress, tasks, summaries, evidence and knowledge.";

const compactLinkParameter: ParameterSchema = {
  type: 'object',
  description: 'A change or issue link. session.link with remove:true needs url or identifier; adding or updating needs url, title and kind',
  properties: {
    url: { type: 'string' },
    title: { type: 'string' },
    kind: { type: 'string', enum: ['change', 'issue'], description: 'change: pull, merge or change request. issue: task or ticket' },
    identifier: { type: 'string', description: 'Short label such as !42 or OPS-7' },
  },
  additionalProperties: true,
};

type ParameterMap = Record<string, ParameterSchema>;

const mustParameter = (properties: ParameterMap, name: string): ParameterSchema => {
  const value = properties[name];
  if (value === undefined) throw new Error(`Missing parameter ${name}`);
  return value;
};

const pick = (properties: ParameterMap, names: readonly string[]): ParameterMap => Object.fromEntries(
  names
    .filter((name) => properties[name] !== undefined)
    .map((name) => [name, mustParameter(properties, name)]),
);

export const createCompactControlSchema = (
  allProperties: ParameterMap,
  controlProperties: ParameterMap,
): CompactControlSchema => {
  const merged = { ...allProperties, ...controlProperties };
  const placement = pick(merged, ['branch', 'startRef', 'existingBranch', 'setUpstream', 'pullRequest', 'folder']);
  const options = pick(merged, ['variant', 'goal', 'goalTokenBudget', 'returnResult', 'directionId', 'title', 'lead']);
  const filters = {
    inWork: { type: 'boolean', description: 'Only sessions in In work' },
    busy: mustParameter(merged, 'busy'),
    mine: mustParameter(merged, 'mine'),
    leads: mustParameter(merged, 'leads'),
    children: mustParameter(merged, 'children'),
    withStatus: { type: 'boolean', description: "Add each session's live status to the row" },
  };
  const controlParameters = {
    ...pick(merged, [
      'projectId', 'directory', 'sessionId', 'target', 'prompt', 'agent', 'model', 'ownWork',
      'worktree', 'carry', 'messageId', 'role', 'limit', 'all', 'query', 'provider', 'offset', 'path',
      'name', 'parentId', 'folder', 'title', 'branch', 'watchId', 'childIds', 'cursor',
      'source', 'args', 'waitId',
    ]),
    inWork: { type: 'boolean', description: 'session.workState: true puts the session in work, false marks it done. session.list filters: only sessions in In work' },
    minutes: { type: 'integer', minimum: 1, maximum: 1440, description: 'watch.start: required for batch and overview' },
    mode: { type: 'string', enum: ['immediate', 'intervention', 'batch', 'overview'], description: 'watch.start: report delivery mode' },
    link: compactLinkParameter,
    remove: { type: 'boolean', description: 'session.link: true removes the link named by link.url or link.identifier instead of adding one' },
    placement: { type: 'object', description: 'session.create or session.moveToWorktree placement options', properties: placement, additionalProperties: true },
    options: { type: 'object', description: 'session.create, session.send or session.fork dispatch options', properties: options, additionalProperties: true },
    filters: { type: 'object', description: 'session.list filters', properties: filters, additionalProperties: true },
  };

  const leadParameters: ParameterMap = pick(merged, [
    'topic', 'decision', 'reason', 'supersedes', 'directionId', 'before', 'brief',
    'edits', 'strands', 'tracks', 'questions', 'news', 'suggestions',
  ]);

  const poolParameters: ParameterMap = pick(merged, ['poolId', 'pool']);

  const usageParameters = {
    target: {
      ...mustParameter(allProperties, 'target'),
      description: 'usage.read only: where to read usage from. Default and { kind: "local" }: the machine running the calling agent.',
    },
    providerId: { type: 'string', description: 'usage.read: one provider, such as claude or codex; omit for every configured provider. usage.watch: the provider to watch, required' },
    window: { type: 'string', description: 'usage.watch: usage window key from usage.read' },
    watchId: { type: 'string', description: 'usage.watch: id of an existing watch to replace; omit for a new one' },
    minutes: { type: 'integer', minimum: 1, maximum: 1440, description: 'usage.watch: how often to check, default 5' },
    remainingPercent: { type: 'number', minimum: 0, maximum: 100, description: 'usage.watch: wake when the remaining percent drops to this value' },
    reset: { type: 'boolean', description: 'usage.watch: wake on a confirmed usage window reset' },
  };

  return {
    control: { definitions: ordinaryDefinitions, parameters: controlParameters },
    lead: { definitions: leadDefinitions, parameters: leadParameters },
    pool: { definitions: poolDefinitions, parameters: poolParameters },
    usage: {
      definitions: [
        ...OPENCHAMBER_USAGE_ACTION_DEFINITIONS,
        {
          action: 'usage.watch',
          title: 'Watch usage limits',
          description: 'Wake this session when a provider usage window drops to remainingPercent or resets. providerId and window come from usage.read; pass reset:true, remainingPercent, or both; minutes defaults to 5. Stop it with openchamber watch.stop and watchId.',
        },
      ],
      parameters: usageParameters,
    },
  };
};

export interface CompactWireCall {
  tool: string;
  input: AgentToolInput;
  remapAction?: boolean;
  error?: string;
}

export function compactWireCall(toolName: string, args: AgentToolInput): CompactWireCall {
  const isStringValue = (value: unknown): value is string => typeof value === 'string';
  const isBooleanValue = (value: unknown): value is boolean => value === true || value === false;
  const isNumberValue = (value: unknown): value is number => typeof value === 'number';
  const isRecordValue = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
  const action = isStringValue(args.action) ? args.action.trim() : '';
  if (!action) return { tool: toolName, input: {}, error: 'action is required' };

  if (toolName === 'openchamber_usage') {
    if (action !== 'usage.watch') return { tool: toolName, input: { ...args, action } };
    const allowed = ['providerId', 'window', 'watchId', 'minutes', 'remainingPercent', 'reset'];
    for (const [key, value] of Object.entries(args)) {
      if (key === 'action' || key === 'parameters' || value === undefined) continue;
      if (!allowed.includes(key)) {
        return { tool: toolName, input: {}, error: `usage.watch has no field ${JSON.stringify(key)}. Expected fields: ${allowed.join(', ')}.` };
      }
    }
    const providerId = isStringValue(args.providerId) ? args.providerId.trim() : '';
    const windowKey = isStringValue(args.window) ? args.window.trim() : '';
    const reset = args.reset === true;
    const remaining = args.remainingPercent;
    if (!providerId) return { tool: toolName, input: {}, error: 'usage.watch requires providerId from usage.read' };
    if (!windowKey) return { tool: toolName, input: {}, error: 'usage.watch requires window from usage.read' };
    if (!reset && remaining === undefined) return { tool: toolName, input: {}, error: 'usage.watch requires reset:true or remainingPercent' };
    if (remaining !== undefined && !(isNumberValue(remaining) && Number.isFinite(remaining) && remaining >= 0 && remaining <= 100)) {
      return { tool: toolName, input: {}, error: 'remainingPercent must be a number from 0 to 100' };
    }
    const input: AgentToolInput = { action: 'watch.start', mode: 'quota', providerId, window: windowKey };
    if (args.watchId !== undefined) input.watchId = args.watchId;
    if (args.minutes !== undefined) input.minutes = args.minutes;
    if (remaining !== undefined) input.remainingPercent = remaining;
    if (reset) input.reset = true;
    return { tool: 'openchamber', input, remapAction: true };
  }
  if (toolName === 'openchamber_lead' || toolName === 'openchamber_pool') {
    return { tool: toolName, input: { ...args, action } };
  }

  let input: AgentToolInput = {};
  for (const [key, value] of Object.entries(args)) {
    if (value !== undefined) input = { ...input, [key]: value };
  }
  input.action = action;

  const groups = {
    placement: ['branch', 'startRef', 'existingBranch', 'setUpstream', 'pullRequest', 'folder'],
    options: ['variant', 'goal', 'goalTokenBudget', 'returnResult', 'directionId', 'title', 'lead'],
    filters: ['inWork', 'busy', 'mine', 'leads', 'children', 'withStatus'],
  };
  const booleans = ['setUpstream', 'goal', 'returnResult', 'lead', 'inWork', 'busy', 'mine', 'leads', 'children', 'withStatus', 'remove'];
  for (const [group, fields] of Object.entries(groups)) {
    // SAFETY: group names are the fixed keys of `groups` above, so each one names a field of input.
    const value = input[group as keyof AgentToolInput];
    if (value === undefined) continue;
    const entries = isRecordValue(value) ? Object.entries(value) : null;
    if (!entries) return { tool: toolName, input: {}, error: `${group} must be an object.` };
    const rest = Object.fromEntries(Object.entries(input).filter(([key, entryValue]) => key !== group && entryValue !== undefined));
    for (const [field, nested] of entries) {
      if (!fields.includes(field)) {
        return { tool: toolName, input: {}, error: `${group} has no field ${JSON.stringify(field)}. Expected fields: ${fields.join(', ')}.` };
      }
      if (nested === undefined) continue;
      if (Object.hasOwn(rest, field)) {
        return { tool: toolName, input: {}, error: `${field} is given both at the top level and inside ${group}; pass it once.` };
      }
      rest[field] = booleans.includes(field) && nested === 'true' ? true : booleans.includes(field) && nested === 'false' ? false : nested;
    }
    input = rest satisfies AgentToolInput;
  }
  for (const field of booleans) {
    // SAFETY: boolean names above are fixed AgentToolInput field names, so each one is a key of input.
    const key = field as keyof AgentToolInput;
    if (input[key] === 'true') input = { ...input, [field]: true };
    else if (input[key] === 'false') input = { ...input, [field]: false };
  }

  if (action === 'session.workState') {
    if (!isBooleanValue(input.inWork)) {
      return { tool: toolName, input: {}, error: 'session.workState requires inWork: true (put in work) or false (mark done)' };
    }
    const wire = { action: input.inWork ? 'session.track' : 'session.markDone' } satisfies AgentToolInput;
    for (const [key, value] of Object.entries(input)) {
      if (key !== 'action' && key !== 'inWork' && value !== undefined) Object.assign(wire, { [key]: value });
    }
    return { tool: toolName, input: wire, remapAction: true };
  }
  if (action === 'session.link') {
    const remove = input.remove === true;
    const { remove: _removed, ...wire } = input;
    if (remove) wire.action = 'session.unlink';
    return { tool: toolName, input: wire, remapAction: remove };
  }
  if (action === 'wait.start') {
    const source = isStringValue(input.source) ? input.source.trim() : '';
    if (!source) {
      if (input.args !== undefined) return { tool: toolName, input: {}, error: 'wait.start needs source; without source it lists the waits and sources and takes no args' };
      return { tool: toolName, input: { action: 'wait.list' }, remapAction: true };
    }
    input.source = source;
    return { tool: toolName, input };
  }
  if (action === 'folder.move' && input.folder === undefined) {
    const wire: AgentToolInput = { action: 'folder.list' };
    if (input.projectId !== undefined) wire.projectId = input.projectId;
    if (input.directory !== undefined) wire.directory = input.directory;
    return { tool: toolName, input: wire, remapAction: true };
  }
  return { tool: toolName, input };
}

export interface CompactToolDraft {
  tools?: { openchamber_lead?: object; openchamber_pool?: object };
  sessionID?: string;
}

export interface CompactSessionInfo {
  parentID?: string | null;
  metadata?: { openchamber?: { kind?: unknown; lead?: unknown; poolId?: unknown } | null } | null;
  data?: CompactSessionInfo | null;
}

export interface CompactSessionContext {
  session?: {
    get?: (input: { sessionID: string }) => Promise<CompactSessionInfo | null>;
  };
}

export async function gateCompactControlTools(draft: CompactToolDraft, ctx: CompactSessionContext): Promise<void> {
  if (!draft?.tools) return;
  const fetched = await ctx?.session?.get?.({ sessionID: draft.sessionID ?? '' }).catch(() => null);
  const session = fetched ?? null;
  const data = session?.data ?? session;
  const openchamber = data?.metadata?.openchamber ?? null;
  if (!openchamber?.lead) delete draft.tools.openchamber_lead;
  const parentID = session?.parentID ?? data?.parentID;
  const primary = !parentID && openchamber?.kind !== 'workflow-agent';
  const poolWorker = Boolean(openchamber?.poolId);
  if (!primary && !poolWorker) delete draft.tools.openchamber_pool;
}

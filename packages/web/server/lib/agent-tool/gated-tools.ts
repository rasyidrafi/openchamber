import { REPORT_TOOL, WORKFLOW_ANSWER_TOOL } from '../openchamber-control/actions.js';
import { MODEL_REQUEST_HOOKS } from '../opencode/model-request-hooks.js';
import { INTERIM_NOTE_ENTRY, INTERIM_NOTE_HOOK } from './interim-note.js';
import {
  REPORT_MAX_MINUTES,
  REPORT_STATES,
} from '../dispatch-results/report.js';

export { INTERIM_NOTE_ENTRY, MODEL_REQUEST_HOOKS };

export const WORKFLOW_ANSWER_PARAMETER_PROPERTIES = {
  answer: { type: 'object', description: 'Your answer, the JSON value matching the schema in your prompt. When that schema is not an object, pass { "value": <your value> }' },
};

export const WORKFLOW_ANSWER_TOOL_DESCRIPTION = 'Hand over your answer when your prompt asks for one matching a JSON Schema. It is checked on the spot: a mismatch says what to fix, so call again until it is accepted, then end your turn.';

export const REPORT_PARAMETER_PROPERTIES = {
  state: { type: 'string', enum: [...REPORT_STATES], description: 'Required. done: finished; waiting: something will wake this session; needs-decision: an answer is needed; failed: work stopped' },
  summary: { type: 'string', description: 'Required. Brief result or status for the agent running this session' },
  waitingFor: { type: 'string', description: 'waiting: what will wake this session; defaults to summary' },
  waitingOn: { type: 'array', items: { type: 'string' }, description: 'waiting: the ids of what will wake this session: a background shell (sh_…), a subagent or session (ses_…), a wait or a workflow run. Left out, the wait is bound to everything this session runs now. You are woken when one of them ends or is gone' },
  minutes: { type: 'integer', minimum: 1, maximum: REPORT_MAX_MINUTES, description: 'waiting: estimate in minutes; defaults to 20' },
  question: { type: 'string', description: 'needs-decision: the decision needed; defaults to summary' },
  waitOver: { type: 'boolean', description: 'waiting, needs-decision: true when what you reported waiting for before has come or is no longer needed. Left out, that wait goes on with its first report time and first estimate, also across a question and its answer' },
};

export const REPORT_TOOL_DESCRIPTION = 'Report where this session stands as the last call of every turn. The owner may defer routine results. Decisions and failures go through immediately. A mismatch says what to fix, so call again until accepted, then end your turn.';

export const FETCH_WHEN_SERVER_ANSWERS = `const fetchWhenServerAnswers = async (endpoint, init) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fetch(endpoint, init)
    } catch (error) {
      if (init.signal?.aborted || attempt >= 120) throw error
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }
}

`;

export const REPORT_SUBAGENT_HOOK = `
    const removeReportFromSubagents = async (draft) => {
      if (!draft.tools || ![${JSON.stringify(REPORT_TOOL)}, "openchamber_lead", "openchamber_squad"].some((name) => Object.hasOwn(draft.tools, name))) return
      const session = await ctx.session.get({ sessionID: draft.sessionID }).catch(() => null)
      if (session?.parentID ?? session?.data?.parentID) delete draft.tools[${JSON.stringify(REPORT_TOOL)}]
      gateCompactControlTools(draft, session)
    }
    for (const name of ${JSON.stringify(MODEL_REQUEST_HOOKS)}) await ctx.session.hook(name, removeReportFromSubagents)${INTERIM_NOTE_HOOK}`;

export const managedPermissionRules = ({ includeControl = false, includeWorkflow = false }: { includeControl?: boolean | undefined; includeWorkflow?: boolean | undefined } = {}) => [
  ...(includeWorkflow ? [WORKFLOW_ANSWER_TOOL] : []),
  ...(includeControl ? [REPORT_TOOL] : []),
].map((action) => ({ action, resource: '*', effect: 'deny' }));

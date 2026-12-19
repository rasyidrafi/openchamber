import { fetchWithOutboundProxy } from '../../outbound-proxy.js';
import { z } from 'zod';
import { getStoredLogin } from '../../opencode/auth.js';
import type { LegacyAuthFile, StoredLogin } from '../../opencode/auth.js';
import { isString } from '../../shared/object-guards.js';
import type { UsageWindow } from '../utils/contracts.js';
import {
  asNonEmptyString,
  buildResult,
  formatMoney,
  getAuthEntry,
  normalizeAuthEntry,
  toNumber,
  toTimestamp,
  toUsageWindow,
} from '../utils/index.js';
import { asAuthFields, hasObjectFields } from './fields.js';

interface OpenDesignWindowFields {
  durationSeconds?: unknown;
  usedCredits?: unknown;
  limitCredits?: unknown;
  remainingCredits?: unknown;
  resetsAt?: unknown;
}

interface OpenDesignPlanFields {
  eligible?: unknown;
  tier?: unknown;
  windows?: unknown;
}

interface OpenDesignPayloadFields {
  workspaceId?: unknown;
  balanceUsd?: unknown;
  codingPlan?: unknown;
}

interface OpenDesignWorkspaceFields {
  activeWorkspaceId?: unknown;
  workspaceId?: unknown;
  items?: unknown;
}

interface OpenDesignWorkspaceItemFields {
  workspaceId?: unknown;
}

interface OpenDesignMetadataFields {
  controlKey?: unknown;
  email?: unknown;
}

const hasWindowFields = (value: unknown): value is OpenDesignWindowFields => hasObjectFields(value);
const hasPlanFields = (value: unknown): value is OpenDesignPlanFields => hasObjectFields(value);
const hasPayloadFields = (value: unknown): value is OpenDesignPayloadFields => hasObjectFields(value);
const hasWorkspaceFields = (value: unknown): value is OpenDesignWorkspaceFields => hasObjectFields(value);
const hasWorkspaceItemFields = (value: unknown): value is OpenDesignWorkspaceItemFields => hasObjectFields(value);
const hasMetadataFields = (value: unknown): value is OpenDesignMetadataFields => hasObjectFields(value);

const asWindowFields = z.custom<OpenDesignWindowFields | null>(hasWindowFields).catch(null).parse;
const asPlanFields = z.custom<OpenDesignPlanFields | null>(hasPlanFields).catch(null).parse;
const asPayloadFields = z.custom<OpenDesignPayloadFields | null>(hasPayloadFields).catch(null).parse;
const asWorkspaceFields = z.custom<OpenDesignWorkspaceFields | null>(hasWorkspaceFields).catch(null).parse;
const asWorkspaceItemFields = z.custom<OpenDesignWorkspaceItemFields | null>(hasWorkspaceItemFields).catch(null).parse;
const asMetadataFields = z.custom<OpenDesignMetadataFields | null>(hasMetadataFields).catch(null).parse;

export interface OpenDesignDependencies {
  readLogin?: () => Promise<StoredLogin | null>;
  fetchImpl?: typeof fetch;
}

export const providerId = 'opendesign';
export const providerName = 'OpenDesign';
const aliases = [providerId];

const API_BASE = 'https://amr-api.open-design.ai/api/v1';
const USER_AGENT = 'open-design-cli/1.0.0';
const REQUEST_TIMEOUT_MS = 15_000;
const REJECTED_CONTROL_KEY = 'OpenDesign rejected the Control Key. Sign in with OpenDesign again to refresh it.';
const MISSING_CONTROL_KEY = 'OpenDesign sign-in did not store a Control Key. Sign in with OpenDesign again.';
const WINDOW_SPECS = [
  { durationSeconds: 18000, key: '5h' },
  { durationSeconds: 604800, key: 'weekly' },
] as const;

type ReadFailure =
  | { ok: false; kind: 'auth' | 'http'; status: number }
  | { ok: false; kind: 'timeout' | 'network' | 'invalid' };
type ReadOutcome = { ok: true; payload: unknown } | ReadFailure;
type SourceFailure =
  | { ok: false; kind: 'auth' | 'http'; status: number }
  | { ok: false; kind: 'timeout' | 'network' | 'invalid' | 'mismatch' };
type SourceOutcome = { ok: true; fields: OpenDesignPayloadFields } | SourceFailure;

type WorkspaceResolution =
  | { ok: true; workspaceId: string }
  | { ok: false; kind: 'auth' | 'http'; status: number }
  | { ok: false; kind: 'timeout' | 'network' | 'invalid' | 'no_workspace' }
  | { ok: false; kind: 'ambiguous'; count: number };

const apiKeyOf = (auth: LegacyAuthFile) => {
  const entry = asAuthFields(normalizeAuthEntry(getAuthEntry(auth, aliases)));
  return entry?.type === 'oauth' ? asNonEmptyString(entry.access) : null;
};

export const isConfigured = (auth: LegacyAuthFile) => apiKeyOf(auth) !== null;

const isTimeout = (error: unknown, signal: AbortSignal): error is DOMException => error instanceof DOMException && (
  error.name === 'TimeoutError' || (error.name === 'AbortError' && signal.aborted)
);

const readJson = async (url: string, controlKey: string, workspaceId: string | null, fetchImpl: typeof fetch, signal: AbortSignal): Promise<ReadOutcome> => {
  const headers = new Headers({
    Accept: 'application/json',
    Authorization: `Bearer ${controlKey}`,
    'Accept-Encoding': 'identity',
    'User-Agent': USER_AGENT,
  });
  if (workspaceId) headers.set('x-vela-workspace-id', workspaceId);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal,
    });
    if (response.status === 401 || response.status === 403) {
      return { ok: false, kind: 'auth', status: response.status };
    }
    if (!response.ok) {
      return { ok: false, kind: 'http', status: response.status };
    }
    try {
      return { ok: true, payload: await response.json() };
    } catch (error) {
      if (isTimeout(error, signal)) return { ok: false, kind: 'timeout' };
      return { ok: false, kind: 'invalid' };
    }
  } catch (error) {
    if (isTimeout(error, signal)) return { ok: false, kind: 'timeout' };
    return { ok: false, kind: 'network' };
  }
};

const resolveWorkspaceId = async (controlKey: string, fetchImpl: typeof fetch, signal: AbortSignal): Promise<WorkspaceResolution> => {
  const current = await readJson(`${API_BASE}/workspaces/current`, controlKey, null, fetchImpl, signal);
  if (current.ok) {
    const fields = asWorkspaceFields(current.payload);
    const workspaceId = asNonEmptyString(fields?.activeWorkspaceId) ?? asNonEmptyString(fields?.workspaceId);
    if (workspaceId) return { ok: true, workspaceId };
  } else if (current.kind === 'auth') {
    return { ok: false, kind: 'auth', status: current.status };
  }

  const list = await readJson(`${API_BASE}/workspaces`, controlKey, null, fetchImpl, signal);
  if (!list.ok) return list;
  const fields = asWorkspaceFields(list.payload);
  const items = Array.isArray(fields?.items) ? fields.items : [];
  const ids = [...new Set(items
    .map((item) => asNonEmptyString(asWorkspaceItemFields(item)?.workspaceId))
    .filter((id): id is string => id !== null))];
  if (ids.length === 0) return { ok: false, kind: 'no_workspace' };
  if (ids.length > 1) return { ok: false, kind: 'ambiguous', count: ids.length };
  const workspaceId = ids[0];
  if (!workspaceId) return { ok: false, kind: 'no_workspace' };
  return { ok: true, workspaceId };
};

const creditValueSchema = z.union([
  z.bigint().nonnegative(),
  z.number().int().nonnegative().refine(Number.isSafeInteger).transform((value) => BigInt(value)),
  z.string().regex(/^\d+$/).transform((value) => BigInt(value)),
]);

const parseCredits = z.unknown().transform((value) => {
  const parsed = creditValueSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}).parse;

const parseBalanceUsd = z.unknown().transform((value) => {
  if (isString(value) && value.trim() === '') return null;
  const number = toNumber(value);
  return number !== null && Number.isFinite(number) && number >= 0 ? number : null;
}).parse;

const usedPercentOf = (used: bigint, limit: bigint) => {
  if (limit <= 0n) return null;
  const clamped = used > limit ? limit : used < 0n ? 0n : used;
  const scaled = Number((clamped * 1_000_000n) / limit) / 10_000;
  return Math.max(0, Math.min(100, scaled));
};

const planWindowOf = (fields: OpenDesignWindowFields, windowSeconds: number): UsageWindow | null => {
  const limit = parseCredits(fields.limitCredits);
  if (limit === null || limit <= 0n) return null;
  let used = parseCredits(fields.usedCredits);
  if (used === null) {
    const remaining = parseCredits(fields.remainingCredits);
    if (remaining !== null && remaining <= limit) used = limit - remaining;
  }
  if (used === null) return null;
  const usedPercent = usedPercentOf(used, limit);
  if (usedPercent === null) return null;
  return toUsageWindow({
    usedPercent,
    windowSeconds,
    resetAt: toTimestamp(fields.resetsAt),
  });
};

const planLabelOf = (plan: OpenDesignPlanFields | null) => {
  const tier = asNonEmptyString(plan?.tier);
  if (!tier) return null;
  if (tier.toLowerCase() === 'go') return 'OpenDesign Go';
  return `OpenDesign ${tier.charAt(0).toUpperCase()}${tier.slice(1)}`;
};

const sourceFromRead = (read: ReadOutcome, workspaceId: string): SourceOutcome => {
  if (!read.ok) return read;
  const fields = asPayloadFields(read.payload);
  if (!fields) return { ok: false, kind: 'invalid' };
  if (asNonEmptyString(fields.workspaceId) !== workspaceId) return { ok: false, kind: 'mismatch' };
  return { ok: true, fields };
};

const combinedFailureMessage = (preflight: SourceFailure, wallet: SourceFailure) => {
  if (preflight.kind === 'timeout' && wallet.kind === 'timeout') return 'Request timed out';
  if (preflight.kind === 'invalid' && wallet.kind === 'invalid') return 'Invalid response from provider';
  if (preflight.kind === 'mismatch' && wallet.kind === 'mismatch') return 'OpenDesign returned quota for a different workspace.';
  if (preflight.kind === 'http' && wallet.kind === 'http') {
    return `API error: ${preflight.status}`;
  }
  return 'Could not read OpenDesign quota. Try again in a moment.';
};

const workspaceFailureMessage = (resolution: Exclude<WorkspaceResolution, { ok: true }>) => {
  if (resolution.kind === 'auth') return REJECTED_CONTROL_KEY;
  if (resolution.kind === 'no_workspace') return 'No OpenDesign workspace found for this Control Key.';
  if (resolution.kind === 'ambiguous') {
    return `This Control Key sees ${resolution.count} OpenDesign workspaces. OpenDesign quota needs a Control Key with a single workspace.`;
  }
  if (resolution.kind === 'timeout') return 'Request timed out';
  if (resolution.kind === 'invalid') return 'Invalid response from provider';
  if (resolution.kind === 'http') return `API error: ${resolution.status}`;
  return 'Request failed';
};

export const fetchQuota = async ({ readLogin = () => getStoredLogin(providerId), fetchImpl = fetchWithOutboundProxy }: OpenDesignDependencies = {}) => {
  const login = await readLogin();
  if (!login) {
    return buildResult({
      providerId,
      providerName,
      ok: false,
      configured: false,
      error: 'Not configured',
    });
  }

  const controlKey = asNonEmptyString(asMetadataFields(login.metadata)?.controlKey);
  if (!controlKey) {
    return buildResult({
      providerId,
      providerName,
      ok: false,
      configured: true,
      error: MISSING_CONTROL_KEY,
    });
  }

  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);

  try {
    const resolution = await resolveWorkspaceId(controlKey, fetchImpl, timeoutSignal);
    if (!resolution.ok) {
      return buildResult({
        providerId,
        providerName,
        ok: false,
        configured: true,
        error: workspaceFailureMessage(resolution),
      });
    }

    const workspaceId = resolution.workspaceId;
    const workspacePath = `${API_BASE}/workspaces/${encodeURIComponent(workspaceId)}`;
    const [preflightRead, walletRead] = await Promise.all([
      readJson(`${workspacePath}/billing/preflight`, controlKey, workspaceId, fetchImpl, timeoutSignal),
      readJson(`${workspacePath}/wallet/balance`, controlKey, workspaceId, fetchImpl, timeoutSignal),
    ]);
    const preflight = sourceFromRead(preflightRead, workspaceId);
    const wallet = sourceFromRead(walletRead, workspaceId);

    if ((!preflight.ok && preflight.kind === 'auth') || (!wallet.ok && wallet.kind === 'auth')) {
      return buildResult({
        providerId,
        providerName,
        ok: false,
        configured: true,
        error: REJECTED_CONTROL_KEY,
      });
    }
    if (!preflight.ok && !wallet.ok) {
      return buildResult({
        providerId,
        providerName,
        ok: false,
        configured: true,
        error: combinedFailureMessage(preflight, wallet),
      });
    }

    const windows: Record<string, UsageWindow> = {};
    let planLabel: string | null = null;

    if (preflight.ok) {
      const plan = asPlanFields(preflight.fields.codingPlan);
      planLabel = planLabelOf(plan);
      if (plan && plan.eligible !== false) {
        const rawWindows = Array.isArray(plan.windows) ? plan.windows : [];
        for (const rawWindow of rawWindows) {
          const fields = asWindowFields(rawWindow);
          if (!fields) continue;
          const spec = WINDOW_SPECS.find((entry) => toNumber(fields.durationSeconds) === entry.durationSeconds);
          if (!spec || windows[spec.key]) continue;
          const window = planWindowOf(fields, spec.durationSeconds);
          if (window) windows[spec.key] = window;
        }
      }
    }

    let balance = wallet.ok ? parseBalanceUsd(wallet.fields.balanceUsd) : null;
    if (balance === null && preflight.ok) balance = parseBalanceUsd(preflight.fields.balanceUsd);
    if (balance !== null) {
      windows.credits_balance = toUsageWindow({
        usedPercent: null,
        windowSeconds: null,
        resetAt: null,
        valueLabel: `$${formatMoney(balance)}`,
      });
    }

    if (Object.keys(windows).length === 0) {
      return buildResult({
        providerId,
        providerName,
        ok: false,
        configured: true,
        error: 'No quota data in response',
      });
    }

    return buildResult({
      providerId,
      providerName,
      ok: true,
      configured: true,
      usage: { windows },
      planLabel,
    });
  } catch {
    return buildResult({
      providerId,
      providerName,
      ok: false,
      configured: true,
      error: 'Request failed',
    });
  }
};

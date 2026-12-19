import { fetchWithOutboundProxy } from '../../outbound-proxy.js';
import { z } from 'zod';
import { readOpenCodeCredentials } from '../../opencode/auth.js';
import type { LegacyAuthFile } from '../../opencode/auth.js';
import type { UsageWindow } from '../utils/contracts.js';
import {
  getAuthEntry,
  normalizeAuthEntry,
  buildResult,
  toUsageWindow,
  toNumber,
  toTimestamp,
  asNonEmptyString,
} from '../utils/index.js';
import { asAuthFields, hasObjectFields } from './fields.js';

interface TokenHarborAllowanceFields {
  plan_name?: unknown;
  on_plan?: unknown;
  plan_used_pct?: unknown;
  plan_exhausted?: unknown;
  used_pct?: unknown;
  exhausted?: unknown;
  free_unavailable?: unknown;
  free_unavailable_note?: unknown;
  models_enabled?: unknown;
  activated?: unknown;
  reset_at?: unknown;
  period_ends_at?: unknown;
}

interface TokenHarborErrorFields {
  code?: unknown;
  error?: unknown;
  message?: unknown;
}

const hasAllowanceFields = (value: unknown): value is TokenHarborAllowanceFields => hasObjectFields(value);
const hasErrorFields = (value: unknown): value is TokenHarborErrorFields => hasObjectFields(value);

const asAllowance = z.custom<TokenHarborAllowanceFields | null>(hasAllowanceFields).catch(null).parse;
const asErrorFields = z.custom<TokenHarborErrorFields | null>(hasErrorFields).catch(null).parse;

export interface TokenHarborDependencies {
  readCredentials?: () => LegacyAuthFile | Promise<LegacyAuthFile>;
  fetchImpl?: typeof fetch;
}

export const providerId = 'tokenharbor';
export const providerName = 'Token Harbor';
const aliases = [providerId];

const ALLOWANCE_URL = 'https://tokenharbor.ai/api/cli/free-tier';
const WINDOW_SECONDS = 7 * 24 * 3600;

const apiKeyOf = (auth: LegacyAuthFile) => {
  const entry = asAuthFields(normalizeAuthEntry(getAuthEntry(auth, aliases)));
  return asNonEmptyString(entry?.key) ?? asNonEmptyString(entry?.token) ?? null;
};

export const isConfigured = (auth: LegacyAuthFile) => apiKeyOf(auth) !== null;

const windowPercentOf = (
  fields: TokenHarborAllowanceFields | null,
  percentKey: 'plan_used_pct' | 'used_pct',
  exhaustedKey: 'plan_exhausted' | 'exhausted',
): number | null => {
  const percent = toNumber(fields?.[percentKey]);
  if (percent !== null && Number.isFinite(percent)) return Math.max(0, Math.min(100, percent));
  return fields?.[exhaustedKey] === true ? 100 : null;
};

const errorOf = async (response: Response): Promise<TokenHarborErrorFields | null> => {
  try {
    return asErrorFields(await response.json());
  } catch {
    return null;
  }
};

const failureMessage = (status: number, error: TokenHarborErrorFields | null) => {
  const code = asNonEmptyString(error?.error) ?? asNonEmptyString(error?.code);
  if (status === 401) return 'Token Harbor rejected the API key. Check the key stored for this provider.';
  if (status === 403 && code === 'email_verification_required') {
    return asNonEmptyString(error?.message)
      ?? 'Token Harbor requires a verified email address before API keys work. Verify the email on the account first.';
  }
  if (status >= 500) return 'Token Harbor allowance lookup failed. Try again in a moment.';
  return `API error: ${status}`;
};

const readAllowance = async (apiKey: string, fetchImpl: typeof fetch, signal: AbortSignal) => {
  const response = await fetchImpl(ALLOWANCE_URL, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Accept-Encoding': 'identity',
    },
    signal,
  });
  if (!response.ok) {
    const error = await errorOf(response).catch(() => null);
    return { ok: false as const, status: response.status, error, allowance: null };
  }
  let allowance: TokenHarborAllowanceFields | null = null;
  try {
    const body = await response.json();
    allowance = asAllowance(body);
  } catch (error) {
    const isAbort = error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError');
    if (isAbort || signal.aborted) throw error;
    allowance = null;
  }
  return { ok: true as const, status: response.status, error: null, allowance };
};

export const fetchQuota = async ({ readCredentials = readOpenCodeCredentials, fetchImpl = fetchWithOutboundProxy }: TokenHarborDependencies = {}) => {
  const apiKey = apiKeyOf(await readCredentials());

  if (!apiKey) {
    return buildResult({
      providerId,
      providerName,
      ok: false,
      configured: false,
      error: 'Not configured',
    });
  }

  const timeoutSignal = AbortSignal.timeout(15_000);

  try {
    const read = await readAllowance(apiKey, fetchImpl, timeoutSignal);

    if (!read.ok) {
      return buildResult({
        providerId,
        providerName,
        ok: false,
        configured: true,
        error: failureMessage(read.status, read.error),
      });
    }

    const allowance = read.allowance;
    const onPlan = allowance?.on_plan === true;
    const planLabel = onPlan ? asNonEmptyString(allowance?.plan_name) : null;
    const resetAt = toTimestamp(allowance?.reset_at) ?? toTimestamp(allowance?.period_ends_at);
    const windows: Record<string, UsageWindow> = {};

    if (onPlan) {
      const planPercent = windowPercentOf(allowance, 'plan_used_pct', 'plan_exhausted');
      if (planPercent !== null) {
        windows.weekly = toUsageWindow({ usedPercent: planPercent, windowSeconds: WINDOW_SECONDS, resetAt });
      }
    }

    const freePercent = windowPercentOf(allowance, 'used_pct', 'exhausted');
    if (freePercent !== null) {
      const freeUnavailable = allowance?.free_unavailable === true;
      const freeDisabled = allowance?.models_enabled === false;
      windows.free = toUsageWindow({
        usedPercent: freePercent,
        windowSeconds: WINDOW_SECONDS,
        resetAt,
        valueLabel: freeUnavailable
          ? (asNonEmptyString(allowance?.free_unavailable_note) ?? 'Free allowance unavailable')
          : freeDisabled
            ? 'Free models off'
            : null,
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
  } catch (error) {
    const isTimeout = error instanceof DOMException && (
      error.name === 'TimeoutError' || (error.name === 'AbortError' && timeoutSignal.aborted)
    );
    const isParseError = error instanceof SyntaxError;
    return buildResult({
      providerId,
      providerName,
      ok: false,
      configured: true,
      error: isTimeout
        ? 'Request timed out'
        : isParseError
          ? 'Invalid response from provider'
          : 'Request failed',
    });
  }
};

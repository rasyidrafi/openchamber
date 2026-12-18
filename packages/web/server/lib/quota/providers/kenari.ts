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

interface KenariQuotaWindowFields {
  budget_rp?: unknown;
  used_rp?: unknown;
  used_frac?: unknown;
  remaining_rp?: unknown;
  resets_at?: unknown;
}

interface KenariPlanWindowsFields {
  five_hour?: unknown;
  week?: unknown;
  month?: unknown;
}

interface KenariPlanFields {
  name?: unknown;
  windows?: KenariPlanWindowsFields | null;
}

interface KenariCouponFields {
  name?: unknown;
  used_rp?: unknown;
  remaining_rp?: unknown;
  expires_at?: unknown;
}

interface KenariQuotaFields {
  plan?: unknown;
  coupon?: unknown;
  alert_pct?: unknown;
}

interface KenariBalanceFields {
  balance_micro_idr?: unknown;
  reserved_micro_idr?: unknown;
  available_micro_idr?: unknown;
  currency?: unknown;
}

interface KenariErrorFields {
  code?: unknown;
}

interface KenariErrorBodyFields {
  code?: unknown;
  error?: unknown;
}

const hasQuotaWindowFields = (value: unknown): value is KenariQuotaWindowFields => hasObjectFields(value);
const hasPlanWindowsFields = (value: unknown): value is KenariPlanWindowsFields => hasObjectFields(value);
const hasPlanFields = (value: unknown): value is KenariPlanFields => hasObjectFields(value);
const hasCouponFields = (value: unknown): value is KenariCouponFields => hasObjectFields(value);
const hasQuotaFields = (value: unknown): value is KenariQuotaFields => hasObjectFields(value);
const hasBalanceFields = (value: unknown): value is KenariBalanceFields => hasObjectFields(value);
const hasErrorFields = (value: unknown): value is KenariErrorFields => hasObjectFields(value);
const hasErrorBodyFields = (value: unknown): value is KenariErrorBodyFields => hasObjectFields(value);

const asQuotaWindow = z.custom<KenariQuotaWindowFields | null>(hasQuotaWindowFields).catch(null).parse;
const asPlanWindows = z.custom<KenariPlanWindowsFields | null>(hasPlanWindowsFields).catch(null).parse;
const asPlan = z.custom<KenariPlanFields | null>(hasPlanFields).catch(null).parse;
const asCoupon = z.custom<KenariCouponFields | null>(hasCouponFields).catch(null).parse;
const asQuota = z.custom<KenariQuotaFields | null>(hasQuotaFields).catch(null).parse;
const asBalance = z.custom<KenariBalanceFields | null>(hasBalanceFields).catch(null).parse;
const asErrorFields = z.custom<KenariErrorFields | null>(hasErrorFields).catch(null).parse;
const asErrorBody = z.custom<KenariErrorBodyFields | null>(hasErrorBodyFields).catch(null).parse;

export interface KenariDependencies {
  readCredentials?: () => LegacyAuthFile | Promise<LegacyAuthFile>;
  fetchImpl?: typeof fetch;
}

export const providerId = 'kenari';
export const providerName = 'Kenari';
const aliases = ['kenari', 'kenari-personal'];

const QUOTA_URL = 'https://kenari.id/v1/account/quota';
const BALANCE_URL = 'https://kenari.id/v1/account/balance';
const MICRO_RUPIAH = 1_000_000;

const WINDOWS = [
  { key: 'five_hour', label: '5h', seconds: 5 * 3600 },
  { key: 'week', label: 'weekly', seconds: 7 * 24 * 3600 },
  { key: 'month', label: 'monthly', seconds: 30 * 24 * 3600 },
] as const;

const apiKeyOf = (auth: LegacyAuthFile) => {
  const entry = asAuthFields(normalizeAuthEntry(getAuthEntry(auth, aliases)));
  return asNonEmptyString(entry?.key) ?? asNonEmptyString(entry?.token) ?? null;
};

export const isConfigured = (auth: LegacyAuthFile) => apiKeyOf(auth) !== null;

const formatRupiah = (value: number) => `Rp ${Math.round(value).toLocaleString('en-US')}`;

const windowOf = (fields: KenariQuotaWindowFields | null, label: string, seconds: number): UsageWindow | null => {
  if (!fields) return null;
  const budget = toNumber(fields.budget_rp);
  const used = toNumber(fields.used_rp);
  const remaining = toNumber(fields.remaining_rp);
  const frac = toNumber(fields.used_frac);
  const resetAt = toTimestamp(fields.resets_at);
  const usedPercent = frac !== null && Number.isFinite(frac)
    ? Math.max(0, Math.min(100, frac * 100))
    : null;
  if (budget === null && used === null && remaining === null && usedPercent === null) return null;
  const valueLabel = budget !== null && used !== null
    ? `${formatRupiah(used)} / ${formatRupiah(budget)}`
    : remaining !== null
      ? `${formatRupiah(remaining)} left`
      : null;
  return toUsageWindow({ usedPercent, windowSeconds: seconds, resetAt, valueLabel });
};

const errorCodeOf = async (response: Response): Promise<string | null> => {
  try {
    const body = asErrorBody(await response.json());
    const error = asErrorFields(body?.error);
    return asNonEmptyString(error?.code) ?? asNonEmptyString(body?.code);
  } catch {
    return null;
  }
};

const failureMessage = (status: number, code: string | null) => {
  if (status === 401) return 'Kenari rejected the API key. Check the key stored for this provider.';
  if (code === 'shared_key_not_allowed') return 'Kenari shared keys cannot read account usage. Use an unrestricted key from your own account.';
  if (code === 'restricted_key_not_allowed') return 'Kenari restricted keys cannot read account quota. Use an unrestricted key from your own account.';
  return `API error: ${status}`;
};

const readJson = async (url: string, apiKey: string, fetchImpl: typeof fetch, signal: AbortSignal) => {
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Accept-Encoding': 'identity',
    },
    signal,
  });
  if (!response.ok) {
    const code = await errorCodeOf(response).catch(() => null);
    return { ok: false as const, status: response.status, code };
  }
  const payload: unknown = await response.json().catch(() => null);
  return { ok: true as const, payload };
};

export const fetchQuota = async ({ readCredentials = readOpenCodeCredentials, fetchImpl = fetchWithOutboundProxy }: KenariDependencies = {}) => {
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
    const [quotaRead, balanceRead] = await Promise.all([
      readJson(QUOTA_URL, apiKey, fetchImpl, timeoutSignal),
      readJson(BALANCE_URL, apiKey, fetchImpl, timeoutSignal),
    ]);

    if (!quotaRead.ok) {
      return buildResult({
        providerId,
        providerName,
        ok: false,
        configured: true,
        error: failureMessage(quotaRead.status, quotaRead.code),
      });
    }

    const quota = asQuota(quotaRead.payload);
    const plan = asPlan(quota?.plan);
    const planName = asNonEmptyString(plan?.name);
    const planWindows = asPlanWindows(plan?.windows);
    const windows: Record<string, UsageWindow> = {};

    for (const spec of WINDOWS) {
      const window = windowOf(asQuotaWindow(planWindows?.[spec.key]), spec.label, spec.seconds);
      if (window) windows[spec.label] = window;
    }

    const coupon = asCoupon(quota?.coupon);
    const couponUsed = toNumber(coupon?.used_rp);
    const couponRemaining = toNumber(coupon?.remaining_rp);
    const couponExpiresAt = toTimestamp(coupon?.expires_at);
    if (coupon && (couponUsed !== null || couponRemaining !== null || couponExpiresAt !== null)) {
      const couponLabel = asNonEmptyString(coupon.name) ?? 'Coupon';
      const couponValue = couponRemaining !== null
        ? `${formatRupiah(couponRemaining)} left`
        : couponUsed !== null
          ? formatRupiah(couponUsed)
          : null;
      windows[couponLabel] = toUsageWindow({ usedPercent: null, windowSeconds: null, resetAt: couponExpiresAt, valueLabel: couponValue });
    }

    if (balanceRead.ok) {
      const balance = asBalance(balanceRead.payload);
      const available = toNumber(balance?.available_micro_idr);
      if (available !== null && Number.isFinite(available)) {
        windows.credits_balance = toUsageWindow({
          usedPercent: null,
          windowSeconds: null,
          resetAt: null,
          valueLabel: formatRupiah(Math.max(0, available) / MICRO_RUPIAH),
        });
      }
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
      planLabel: planName,
    });
  } catch (error) {
    const isTimeout = error instanceof DOMException && error.name === 'AbortError' && timeoutSignal.aborted;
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
          : (error instanceof Error ? error.message : 'Request failed'),
    });
  }
};

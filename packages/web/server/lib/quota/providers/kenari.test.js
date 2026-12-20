import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchQuota, isConfigured } from './kenari.js';

const readCredentials = async () => ({ kenari: { type: 'api', key: 'kn-<secret>' } });

afterEach(() => {
  vi.unstubAllGlobals();
});

const mockResponse = (body, init = {}) => ({
  ok: true,
  status: 200,
  json: async () => body,
  ...init,
});

// Documented payload shapes from https://kenari.id/docs/account
// (GET /v1/account/quota and GET /v1/account/balance).
const DOCUMENTED_QUOTA = {
  plan: {
    name: 'Indie',
    windows: {
      week: {
        budget_rp: 75000,
        used_rp: 12000,
        remaining_rp: 63000,
        used_frac: 0.16,
        resets_at: '2026-10-13T07:12:00Z',
      },
      month: {
        budget_rp: 300000,
        used_rp: 12000,
        remaining_rp: 288000,
        used_frac: 0.04,
        resets_at: '2026-10-30T07:12:00Z',
      },
    },
  },
  coupon: null,
  alert_pct: 80,
};

const DOCUMENTED_BALANCE = {
  object: 'account.balance',
  balance_micro_idr: 25000000000,
  reserved_micro_idr: 1500000,
  available_micro_idr: 24998500000,
  currency: 'IDR',
};

const fetchByPath = (overrides = {}) => async (url) => {
  const path = new URL(url).pathname;
  return overrides[path] ? overrides[path]() : mockResponse(path.endsWith('/quota') ? DOCUMENTED_QUOTA : DOCUMENTED_BALANCE);
};

describe('Kenari quota provider', () => {
  it('maps plan windows and the available balance', async () => {
    const result = await fetchQuota({ readCredentials, fetchImpl: fetchByPath() });

    expect(result.ok).toBe(true);
    expect(result.providerId).toBe('kenari');
    expect(result.providerName).toBe('Kenari');
    expect(result.planLabel).toBe('Indie');

    const weekly = result.usage.windows.weekly;
    expect(weekly.usedPercent).toBeCloseTo(16);
    expect(weekly.valueLabel).toBe('Rp 12,000 / Rp 75,000');
    expect(weekly.resetAt).toBe(Date.parse('2026-10-13T07:12:00Z'));

    const monthly = result.usage.windows.monthly;
    expect(monthly.usedPercent).toBeCloseTo(4);
    expect(monthly.valueLabel).toBe('Rp 12,000 / Rp 300,000');

    const balance = result.usage.windows.credits_balance;
    expect(balance).toBeDefined();
    expect(balance.usedPercent).toBeNull();
    expect(balance.valueLabel).toBe('Rp 24,999');
  });

  it('reads the five-hour window and an active coupon', async () => {
    const quota = {
      plan: {
        name: 'Indie',
        windows: {
          five_hour: {
            budget_rp: 10000,
            used_rp: 5000,
            remaining_rp: 5000,
            used_frac: 0.5,
            resets_at: '2026-10-13T07:12:00Z',
          },
        },
      },
      coupon: {
        name: 'Launch',
        used_rp: 1000,
        remaining_rp: 9000,
        expires_at: '2026-11-01T00:00:00Z',
      },
      alert_pct: 80,
    };

    const result = await fetchQuota({
      readCredentials,
      fetchImpl: fetchByPath({ '/v1/account/quota': () => mockResponse(quota) }),
    });

    expect(result.ok).toBe(true);
    expect(result.usage.windows['5h'].usedPercent).toBe(50);
    expect(result.usage.windows.Launch.valueLabel).toBe('Rp 9,000 left');
    expect(result.usage.windows.Launch.resetAt).toBe(Date.parse('2026-11-01T00:00:00Z'));
  });

  it('keeps the plan windows when the balance read fails', async () => {
    const result = await fetchQuota({
      readCredentials,
      fetchImpl: fetchByPath({
        '/v1/account/balance': () => ({ ok: false, status: 500, json: async () => ({}) }),
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.usage.windows.weekly.usedPercent).toBeCloseTo(16);
    expect(result.usage.windows.credits_balance).toBeUndefined();
  });

  it('reports not configured when no credential is stored under the official provider ID', async () => {
    const result = await fetchQuota({
      readCredentials: async () => ({}),
      fetchImpl: async () => { throw new Error('Unexpected fetch'); },
    });

    expect(result.ok).toBe(false);
    expect(result.configured).toBe(false);
    expect(result.error).toBe('Not configured');
    expect(isConfigured({ kenari: { type: 'api', key: 'kn-<secret>' } })).toBe(true);
    expect(isConfigured({})).toBe(false);
  });

  it.each([
    [401, null, 'Kenari rejected the API key. Check the key stored for this provider.'],
    [403, 'shared_key_not_allowed', 'Kenari shared keys cannot read account usage. Use an unrestricted key from your own account.'],
    [403, 'restricted_key_not_allowed', 'Kenari restricted keys cannot read account quota. Use an unrestricted key from your own account.'],
  ])('surfaces HTTP %s with code %s as its own message', async (status, code, message) => {
    const result = await fetchQuota({
      readCredentials,
      fetchImpl: fetchByPath({
        '/v1/account/quota': () => ({
          ok: false,
          status,
          json: async () => (code ? { error: { code } } : {}),
        }),
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.configured).toBe(true);
    expect(result.error).toBe(message);
  });
});

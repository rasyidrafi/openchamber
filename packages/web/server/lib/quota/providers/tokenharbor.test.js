import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchQuota, isConfigured } from './tokenharbor.js';

const readCredentials = async () => ({ tokenharbor: { type: 'api', key: 'thk_<secret>' } });

afterEach(() => {
  vi.unstubAllGlobals();
});

const mockResponse = (body, init = {}) => ({
  ok: true,
  status: 200,
  json: async () => body,
  ...init,
});

// Documented payload shape from https://tokenharbor.ai/docs/api/allowance
// (GET /api/cli/free-tier), plus the live-verified Agent Pass shape.
const DOCUMENTED_ALLOWANCE = {
  plan_name: 'Office Pass',
  on_plan: true,
  plan_used_pct: 37,
  plan_exhausted: false,
  used_pct: 12,
  exhausted: false,
  activated: true,
  period_started_at: '2026-11-05T09:12:44.512+00:00',
  period_ends_at: '2026-11-12T09:12:44.512+00:00',
  reset_at: '2026-11-12T09:12:44.512+00:00',
  models: ['deepseek-v4.1-flash:free', 'mimo-v2.6-flash:free'],
  models_enabled: true,
};

describe('Token Harbor quota provider', () => {
  it('maps the Pass window, the free window, and the plan label', async () => {
    const result = await fetchQuota({
      readCredentials,
      fetchImpl: async () => mockResponse(DOCUMENTED_ALLOWANCE),
    });

    expect(result.ok).toBe(true);
    expect(result.providerId).toBe('tokenharbor');
    expect(result.providerName).toBe('Token Harbor');
    expect(result.planLabel).toBe('Office Pass');

    const weekly = result.usage.windows.weekly;
    expect(weekly.usedPercent).toBe(37);
    expect(weekly.windowSeconds).toBe(7 * 24 * 3600);
    expect(weekly.resetAt).toBe(Date.parse('2026-11-12T09:12:44.512+00:00'));

    const free = result.usage.windows.free;
    expect(free.usedPercent).toBe(12);
    expect(free.resetAt).toBe(Date.parse('2026-11-12T09:12:44.512+00:00'));
    expect(free.valueLabel).toBeUndefined();
  });

  it('reads the live-verified Agent Pass shape', async () => {
    const live = {
      plan_name: 'Agent Pass',
      models: ['deepseek-v4-flash', 'mimo-v2.6-flash', 'mimo-v2.5', 'deepseek-v4.1-flash'],
      models_enabled: true,
      on_plan: true,
      campaign: false,
      req_used: 345,
      reset_at: '2026-12-20T14:51:31.29+00:00',
      unlocked: false,
      used_pct: 16,
      activated: true,
      exhausted: false,
      rpm_limit: 1000000,
      buffer_pct: 0,
      plan_used_pct: 4,
      base_share_pct: 100,
      campaign_label: '',
      period_ends_at: '2026-12-20T14:51:31.29+00:00',
      plan_exhausted: false,
      period_started_at: '2026-12-13T14:51:31.29+00:00',
    };

    const result = await fetchQuota({
      readCredentials,
      fetchImpl: async () => mockResponse(live),
    });

    expect(result.ok).toBe(true);
    expect(result.planLabel).toBe('Agent Pass');
    expect(result.usage.windows.weekly.usedPercent).toBe(4);
    expect(result.usage.windows.free.usedPercent).toBe(16);
    expect(result.usage.windows.weekly.resetAt).toBe(Date.parse('2026-12-20T14:51:31.29+00:00'));
  });

  it('omits the Pass window when the account has no Pass', async () => {
    const noPass = {
      plan_name: null,
      on_plan: false,
      plan_used_pct: 0,
      plan_exhausted: false,
      used_pct: 55,
      exhausted: false,
      activated: true,
      reset_at: '2026-11-12T09:12:44.512+00:00',
      models: ['deepseek-v4.1-flash:free'],
      models_enabled: true,
    };

    const result = await fetchQuota({
      readCredentials,
      fetchImpl: async () => mockResponse(noPass),
    });

    expect(result.ok).toBe(true);
    expect(result.planLabel).toBeUndefined();
    expect(result.usage.windows.weekly).toBeUndefined();
    expect(result.usage.windows.free.usedPercent).toBe(55);
  });

  it('shows 100 percent for an exhausted allowance even without a percent', async () => {
    const exhausted = {
      plan_name: 'Agent Pass',
      on_plan: true,
      plan_exhausted: true,
      exhausted: true,
      activated: true,
      reset_at: '2026-11-12T09:12:44.512+00:00',
      models_enabled: true,
    };

    const result = await fetchQuota({
      readCredentials,
      fetchImpl: async () => mockResponse(exhausted),
    });

    expect(result.ok).toBe(true);
    expect(result.usage.windows.weekly.usedPercent).toBe(100);
    expect(result.usage.windows.free.usedPercent).toBe(100);
  });

  it('labels an unavailable free allowance with the provider note', async () => {
    const unavailable = {
      ...DOCUMENTED_ALLOWANCE,
      used_pct: 100,
      exhausted: true,
      free_unavailable: true,
      free_unavailable_note: 'Free allowance is paused for this account.',
    };

    const result = await fetchQuota({
      readCredentials,
      fetchImpl: async () => mockResponse(unavailable),
    });

    expect(result.ok).toBe(true);
    expect(result.usage.windows.free.valueLabel).toBe('Free allowance is paused for this account.');
  });

  it('labels disabled free models', async () => {
    const disabled = { ...DOCUMENTED_ALLOWANCE, models_enabled: false };

    const result = await fetchQuota({
      readCredentials,
      fetchImpl: async () => mockResponse(disabled),
    });

    expect(result.ok).toBe(true);
    expect(result.usage.windows.free.valueLabel).toBe('Free models off');
  });

  it('reports not configured when no credential is stored under the official provider ID', async () => {
    const result = await fetchQuota({
      readCredentials: async () => ({}),
      fetchImpl: async () => { throw new Error('Unexpected fetch'); },
    });

    expect(result.ok).toBe(false);
    expect(result.configured).toBe(false);
    expect(result.error).toBe('Not configured');
    expect(isConfigured({ tokenharbor: { type: 'api', key: 'thk_<secret>' } })).toBe(true);
    expect(isConfigured({})).toBe(false);
  });

  it('does not treat a lookalike integration ID as configured', async () => {
    expect(isConfigured({ 'tokenharbor-personal': { type: 'api', key: 'thk_<secret>' } })).toBe(false);
  });

  it('fails the refresh when the response carries no usable window', async () => {
    const result = await fetchQuota({
      readCredentials,
      fetchImpl: async () => mockResponse({ hello: 'world' }),
    });

    expect(result.ok).toBe(false);
    expect(result.configured).toBe(true);
    expect(result.error).toBe('No quota data in response');
  });

  it.each([
    [401, { error: 'unauthorized' }, 'Token Harbor rejected the API key. Check the key stored for this provider.'],
  ])('surfaces HTTP %s as its own message', async (status, body, message) => {
    const result = await fetchQuota({
      readCredentials,
      fetchImpl: async () => ({ ok: false, status, json: async () => body }),
    });

    expect(result.ok).toBe(false);
    expect(result.configured).toBe(true);
    expect(result.error).toBe(message);
  });

  it('surfaces the email verification refusal with the provider message', async () => {
    const result = await fetchQuota({
      readCredentials,
      fetchImpl: async () => ({
        ok: false,
        status: 403,
        json: async () => ({
          error: 'email_verification_required',
          message: 'Verify your email to use API keys.',
        }),
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.configured).toBe(true);
    expect(result.error).toBe('Verify your email to use API keys.');
  });

  it('never forwards a transport error message that could carry the key', async () => {
    const secret = 'thk_<secret>';
    const result = await fetchQuota({
      readCredentials: async () => ({ tokenharbor: { type: 'api', key: secret } }),
      fetchImpl: async () => { throw new Error(`Invalid header value: Bearer ${secret}`); },
    });

    expect(result.ok).toBe(false);
    expect(result.configured).toBe(true);
    expect(result.error).toBe('Request failed');
    expect(result.error).not.toContain(secret);
  });

  it('reports a fetch timeout as a timeout', async () => {
    const result = await fetchQuota({
      readCredentials,
      fetchImpl: async () => { throw new DOMException('The operation timed out.', 'TimeoutError'); },
    });

    expect(result.ok).toBe(false);
    expect(result.configured).toBe(true);
    expect(result.error).toBe('Request timed out');
  });

  it('reports a timeout while reading the body as a timeout, not missing data', async () => {
    const result = await fetchQuota({
      readCredentials,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => { throw new DOMException('The operation timed out.', 'TimeoutError'); },
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.configured).toBe(true);
    expect(result.error).toBe('Request timed out');
  });

  it('reports a server failure as a retryable lookup failure', async () => {
    const result = await fetchQuota({
      readCredentials,
      fetchImpl: async () => ({
        ok: false,
        status: 500,
        json: async () => ({ error: 'lookup_failed' }),
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.configured).toBe(true);
    expect(result.error).toBe('Token Harbor allowance lookup failed. Try again in a moment.');
  });
});

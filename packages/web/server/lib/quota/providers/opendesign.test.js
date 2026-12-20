import { describe, expect, it, vi } from 'vitest';

import { fetchQuota, isConfigured } from './opendesign.js';

const API_BASE = 'https://amr-api.open-design.ai/api/v1';
const WS = 'c9cvnjeqq8watiii2r7p3k6g';
const CONTROL_KEY = 'vela_ctrl_test_secret';

const login = (overrides = {}) => ({
  methodID: 'device',
  access: 'sk-amr-runtime-secret',
  expires: 0,
  metadata: { controlKey: CONTROL_KEY, email: 'user@example.com' },
  ...overrides,
});

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

const planWindow = (durationSeconds, usedCredits, limitCredits, resetsAt, extra = {}) => ({
  durationSeconds,
  usedCredits,
  limitCredits,
  resetsAt,
  ...extra,
});

const PREFLIGHT = {
  schemaVersion: 1,
  workspaceId: WS,
  balanceUsd: '1.1000',
  codingPlan: {
    workspaceId: WS,
    eligible: true,
    tier: 'go',
    windows: [
      planWindow(18000, '32210', '50000', '2026-11-12T02:18:32.000Z', { remainingCredits: '17790' }),
      planWindow(604800, '74282', '150000', '2026-11-18T11:18:32.000Z', { remainingCredits: '75718' }),
    ],
  },
};

const WALLET = {
  balanceUsd: '1.1000',
  workspaceId: WS,
};

const asResponse = (value) => {
  if (value instanceof Response) return value;
  if (value instanceof Error) throw value;
  return jsonResponse(value);
};

const mockApi = ({
  current = jsonResponse({ error: 'not found' }, 404),
  list = { items: [{ workspaceId: WS }] },
  preflight = PREFLIGHT,
  wallet = WALLET,
  workspaceId = WS,
} = {}) => {
  const calls = [];
  const preflightUrl = `${API_BASE}/workspaces/${workspaceId}/billing/preflight`;
  const walletUrl = `${API_BASE}/workspaces/${workspaceId}/wallet/balance`;
  const fetchImpl = vi.fn(async (url, init = {}) => {
    const target = String(url);
    calls.push({ url: target, init, headers: new Headers(init?.headers) });
    if (target === `${API_BASE}/workspaces/current`) return asResponse(current);
    if (target === `${API_BASE}/workspaces`) return asResponse(list);
    if (target === preflightUrl) return asResponse(preflight);
    if (target === walletUrl) return asResponse(wallet);
    throw new Error(`unexpected ${target}`);
  });
  return { fetchImpl, calls };
};

describe('OpenDesign quota provider', () => {
  it('maps the 5h and weekly coding-plan windows and the wallet balance', async () => {
    const { fetchImpl, calls } = mockApi();

    const result = await fetchQuota({ readLogin: async () => login(), fetchImpl });

    expect(result).toMatchObject({
      providerId: 'opendesign',
      providerName: 'OpenDesign',
      ok: true,
      configured: true,
      planLabel: 'OpenDesign Go',
    });
    expect(Object.keys(result.usage.windows)).toEqual(['5h', 'weekly', 'credits_balance']);
    expect(result.usage.windows['5h']).toMatchObject({
      usedPercent: 64.42,
      windowSeconds: 18000,
      resetAt: Date.parse('2026-11-12T02:18:32.000Z'),
    });
    expect(result.usage.windows.weekly).toMatchObject({
      usedPercent: 49.5213,
      windowSeconds: 604800,
      resetAt: Date.parse('2026-11-18T11:18:32.000Z'),
    });
    expect(result.usage.windows.credits_balance).toMatchObject({
      usedPercent: null,
      windowSeconds: null,
      resetAt: null,
      valueLabel: '$1.10',
    });

    const workspaceCalls = calls.filter((call) => call.url === `${API_BASE}/workspaces/current` || call.url === `${API_BASE}/workspaces`);
    expect(workspaceCalls.length).toBe(2);
    expect(workspaceCalls[0].url).toBe(`${API_BASE}/workspaces/current`);
    expect(workspaceCalls[1].url).toBe(`${API_BASE}/workspaces`);
    for (const call of workspaceCalls) {
      expect(call.headers.get('authorization')).toBe(`Bearer ${CONTROL_KEY}`);
      expect(call.headers.get('x-vela-workspace-id')).toBeNull();
    }

    const dataCalls = calls.filter((call) => call.url.includes('/workspaces/'));
    const reads = dataCalls.filter((call) => call.url.includes('/billing/preflight') || call.url.includes('/wallet/balance'));
    expect(reads).toHaveLength(2);
    for (const call of reads) {
      expect(call.headers.get('authorization')).toBe(`Bearer ${CONTROL_KEY}`);
      expect(call.headers.get('x-vela-workspace-id')).toBe(WS);
      expect(call.headers.get('accept-encoding')).toBe('identity');
      expect(call.headers.get('accept')).toBe('application/json');
      expect(call.init.redirect).toBe('error');
    }
    expect(JSON.stringify(calls)).not.toContain('sk-amr-runtime-secret');
  });

  it('prefers the active workspace route and skips the workspace list', async () => {
    const WS2 = 'workspace-active';
    const { fetchImpl, calls } = mockApi({
      current: { activeWorkspaceId: WS2 },
      workspaceId: WS2,
      preflight: { ...PREFLIGHT, workspaceId: WS2 },
      wallet: { ...WALLET, workspaceId: WS2 },
    });

    const result = await fetchQuota({ readLogin: async () => login(), fetchImpl });

    expect(result.ok).toBe(true);
    expect(calls.map((call) => call.url)).not.toContain(`${API_BASE}/workspaces`);
    expect(calls.map((call) => call.url)).toContain(`${API_BASE}/workspaces/${WS2}/billing/preflight`);
  });

  it('keeps large decimal credit strings exact when computing the percentage', async () => {
    const used = '4503599627370497';
    const limit = '9007199254740994';
    const { fetchImpl } = mockApi({
      preflight: {
        ...PREFLIGHT,
        codingPlan: {
          ...PREFLIGHT.codingPlan,
          windows: [planWindow(18000, used, limit, '2026-11-12T02:18:32.000Z')],
        },
      },
    });

    const result = await fetchQuota({ readLogin: async () => login(), fetchImpl });

    expect(result.usage.windows['5h'].usedPercent).toBe(50);
  });

  it('derives used credits from remainingCredits and skips unsupported or unusable windows', async () => {
    const { fetchImpl } = mockApi({
      preflight: {
        ...PREFLIGHT,
        codingPlan: {
          ...PREFLIGHT.codingPlan,
          windows: [
            { durationSeconds: 18000, limitCredits: '100', remainingCredits: '25', resetsAt: null },
            { durationSeconds: 604800, limitCredits: '0', usedCredits: '5' },
            { durationSeconds: 3600, usedCredits: '1', limitCredits: '2' },
            { durationSeconds: 604800, limitCredits: 'not-a-number', usedCredits: '2' },
          ],
        },
      },
      wallet: { workspaceId: WS, balanceUsd: '0' },
    });

    const result = await fetchQuota({ readLogin: async () => login(), fetchImpl });

    expect(result.ok).toBe(true);
    expect(Object.keys(result.usage.windows)).toEqual(['5h', 'credits_balance']);
    expect(result.usage.windows['5h']).toMatchObject({ usedPercent: 75, resetAt: null, windowSeconds: 18000 });
    expect(result.usage.windows.credits_balance.valueLabel).toBe('$0.00');
  });

  it('labels non-go tiers and keeps the wallet row when the coding plan is ineligible', async () => {
    const { fetchImpl } = mockApi({
      preflight: {
        ...PREFLIGHT,
        codingPlan: { workspaceId: WS, eligible: false, tier: 'max', windows: [] },
      },
    });

    const result = await fetchQuota({ readLogin: async () => login(), fetchImpl });

    expect(result).toMatchObject({ ok: true, planLabel: 'OpenDesign Max' });
    expect(Object.keys(result.usage.windows)).toEqual(['credits_balance']);
  });

  it('falls back to the preflight balance when the wallet read fails', async () => {
    const { fetchImpl } = mockApi({ wallet: jsonResponse({ error: 'wallet down' }, 500) });

    const result = await fetchQuota({ readLogin: async () => login(), fetchImpl });

    expect(result.ok).toBe(true);
    expect(Object.keys(result.usage.windows)).toEqual(['5h', 'weekly', 'credits_balance']);
    expect(result.usage.windows.credits_balance.valueLabel).toBe('$1.10');
  });

  it('drops only the wallet row when neither wallet nor preflight carries a balance', async () => {
    const { fetchImpl } = mockApi({
      preflight: { ...PREFLIGHT, balanceUsd: undefined },
      wallet: jsonResponse({ error: 'wallet down' }, 500),
    });

    const result = await fetchQuota({ readLogin: async () => login(), fetchImpl });

    expect(result.ok).toBe(true);
    expect(Object.keys(result.usage.windows)).toEqual(['5h', 'weekly']);
  });

  it('keeps the wallet row when the preflight read fails', async () => {
    const { fetchImpl } = mockApi({ preflight: jsonResponse({ error: 'preflight down' }, 500) });

    const result = await fetchQuota({ readLogin: async () => login(), fetchImpl });

    expect(result.ok).toBe(true);
    expect(result.planLabel).toBeUndefined();
    expect(Object.keys(result.usage.windows)).toEqual(['credits_balance']);
  });

  it('rejects answers carrying another workspace ID, keeping only matching sources', async () => {
    const both = mockApi({
      preflight: { ...PREFLIGHT, workspaceId: 'someone-else' },
      wallet: { ...WALLET, workspaceId: 'someone-else' },
    });
    const bothResult = await fetchQuota({ readLogin: async () => login(), fetchImpl: both.fetchImpl });
    expect(bothResult).toMatchObject({ ok: false, configured: true, error: 'OpenDesign returned quota for a different workspace.' });

    const preflightMismatch = mockApi({ preflight: { ...PREFLIGHT, workspaceId: 'someone-else' } });
    const preflightResult = await fetchQuota({ readLogin: async () => login(), fetchImpl: preflightMismatch.fetchImpl });
    expect(preflightResult.ok).toBe(true);
    expect(Object.keys(preflightResult.usage.windows)).toEqual(['credits_balance']);

    const walletMismatch = mockApi({ wallet: { ...WALLET, workspaceId: 'someone-else' } });
    const walletResult = await fetchQuota({ readLogin: async () => login(), fetchImpl: walletMismatch.fetchImpl });
    expect(walletResult.ok).toBe(true);
    expect(Object.keys(walletResult.usage.windows)).toEqual(['5h', 'weekly', 'credits_balance']);
  });

  it('refuses to guess when the Control Key sees several workspaces', async () => {
    const { fetchImpl, calls } = mockApi({
      list: { items: [{ workspaceId: 'ws-one' }, { workspaceId: 'ws-two' }, { workspaceId: 'ws-one' }] },
    });

    const result = await fetchQuota({ readLogin: async () => login(), fetchImpl });

    expect(result).toMatchObject({ ok: false, configured: true });
    expect(result.error).toContain('2 OpenDesign workspaces');
    expect(calls.some((call) => call.url.includes('/billing/preflight'))).toBe(false);
    expect(calls.some((call) => call.url.includes('/wallet/balance'))).toBe(false);
  });

  it('reports a missing workspace when the list is empty', async () => {
    const { fetchImpl } = mockApi({ list: { items: [] } });
    const result = await fetchQuota({ readLogin: async () => login(), fetchImpl });
    expect(result).toMatchObject({ ok: false, configured: true, error: 'No OpenDesign workspace found for this Control Key.' });
  });

  it('surfaces a rejected Control Key from workspace discovery or either quota read', async () => {
    for (const status of [401, 403]) {
      const workspaceAuth = mockApi({ current: jsonResponse({ error: 'unauthorized' }, status) });
      const workspaceResult = await fetchQuota({ readLogin: async () => login(), fetchImpl: workspaceAuth.fetchImpl });
      expect(workspaceResult.ok).toBe(false);
      expect(workspaceResult.configured).toBe(true);
      expect(workspaceResult.error).toContain('rejected the Control Key');

      const readAuth = mockApi({ preflight: jsonResponse({ error: 'unauthorized' }, status) });
      const readResult = await fetchQuota({ readLogin: async () => login(), fetchImpl: readAuth.fetchImpl });
      expect(readResult.ok).toBe(false);
      expect(readResult.configured).toBe(true);
      expect(readResult.error).toContain('rejected the Control Key');
    }
  });

  it('fails only when both quota reads fail', async () => {
    const { fetchImpl } = mockApi({
      preflight: jsonResponse({ error: 'boom' }, 500),
      wallet: jsonResponse({ error: 'boom' }, 500),
    });
    const result = await fetchQuota({ readLogin: async () => login(), fetchImpl });
    expect(result).toMatchObject({ ok: false, configured: true, error: 'API error: 500' });
  });

  it('reports no quota data when both sources answer without a usable row', async () => {
    const { fetchImpl } = mockApi({
      preflight: { workspaceId: WS, codingPlan: { eligible: false, windows: [] } },
      wallet: { workspaceId: WS },
    });

    const result = await fetchQuota({ readLogin: async () => login(), fetchImpl });

    expect(result).toMatchObject({ ok: false, configured: true, error: 'No quota data in response' });
  });

  it('reports malformed JSON and timeouts distinctly', async () => {
    const malformed = mockApi({
      preflight: new Response('not json', { status: 200 }),
      wallet: new Response('not json', { status: 200 }),
    });
    const malformedResult = await fetchQuota({ readLogin: async () => login(), fetchImpl: malformed.fetchImpl });
    expect(malformedResult).toMatchObject({ ok: false, configured: true, error: 'Invalid response from provider' });

    const timeout = new DOMException('The operation timed out.', 'TimeoutError');
    const timedOut = mockApi({ preflight: timeout, wallet: timeout });
    const timeoutResult = await fetchQuota({ readLogin: async () => login(), fetchImpl: timedOut.fetchImpl });
    expect(timeoutResult).toMatchObject({ ok: false, configured: true, error: 'Request timed out' });
  });

  it('never forwards a transport error message that could carry the Control Key', async () => {
    const workspaceFailure = mockApi({
      current: new Error(`Invalid header value: Bearer ${CONTROL_KEY}`),
      list: new Error(`Invalid header value: Bearer ${CONTROL_KEY}`),
    });
    const workspaceResult = await fetchQuota({ readLogin: async () => login(), fetchImpl: workspaceFailure.fetchImpl });
    expect(workspaceResult.error).toBe('Request failed');
    expect(workspaceResult.error).not.toContain(CONTROL_KEY);

    const readFailure = mockApi({
      preflight: new Error(`Invalid header value: Bearer ${CONTROL_KEY}`),
      wallet: new Error(`Invalid header value: Bearer ${CONTROL_KEY}`),
    });
    const readResult = await fetchQuota({ readLogin: async () => login(), fetchImpl: readFailure.fetchImpl });
    expect(readResult.ok).toBe(false);
    expect(readResult.error).not.toContain(CONTROL_KEY);
  });

  it('reports not configured without a login or Control Key, without touching the network', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('Unexpected fetch'); });

    const missingLogin = await fetchQuota({ readLogin: async () => null, fetchImpl });
    expect(missingLogin).toMatchObject({ ok: false, configured: false, error: 'Not configured' });

    const missingKey = await fetchQuota({ readLogin: async () => login({ metadata: { email: 'user@example.com' } }), fetchImpl });
    expect(missingKey).toMatchObject({ ok: false, configured: true });
    expect(missingKey.error).toContain('Control Key');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('is configured only for an active projected OAuth login with a nonblank access token', () => {
    expect(isConfigured({ opendesign: { type: 'oauth', access: 'sk-amr-runtime' } })).toBe(true);
    expect(isConfigured({ opendesign: { type: 'oauth', access: '   ' } })).toBe(false);
    expect(isConfigured({ opendesign: { type: 'api', key: 'sk-amr-runtime' } })).toBe(false);
    expect(isConfigured({ 'opendesign-personal': { type: 'oauth', access: 'sk-amr-runtime' } })).toBe(false);
    expect(isConfigured({})).toBe(false);
  });
});

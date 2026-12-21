import { afterEach, describe, expect, it, vi } from 'vitest';

import { createCoordinator } from './coordinator.js';
import { SyncError } from './contract.js';

const bull = 'aaaaaaaaaaaa';
const studio = 'bbbbbbbbbbbb';
const item = (id, fields, blocked) => blocked ? { id, fields, blocked } : { id, fields };
const request = (collection, extra = {}) => ({ scope: { collection }, source: 'local', destinations: [bull], ...extra });
const fixture = (data) => {
  const machines = Object.fromEntries(Object.entries(data).map(([machine, values]) => [machine, {
    values,
    reads: {},
    writes: [],
    online: true,
    fail: new Map(),
  }]));
  const coordinator = createCoordinator((machine) => ({
    async read({ collection }) {
      const state = machines[machine];
      if (!state?.online) throw new SyncError('unavailable');
      state.reads[collection] = (state.reads[collection] ?? 0) + 1;
      return state.values[collection] ?? [];
    },
    async write(change) {
      const state = machines[machine];
      state.writes.push(change);
      state.onWrite?.();
      const code = state.fail.get(change.id);
      if (code) throw new SyncError(code);
      const rows = state.values[change.scope.collection] ??= [];
      const index = rows.findIndex(({ id }) => id === change.id);
      expect(rows[index] ?? null).toEqual(change.before);
      const saved = item(change.id, change.fields);
      if (change.scope.collection === 'visibility' && !change.fields.hidden) rows.splice(index, 1);
      else if (index < 0) rows.push(saved);
      else rows[index] = saved;
      return saved;
    },
  }));
  return { coordinator, machines };
};

afterEach(() => vi.useRealTimers());

describe('machine sync coordinator', () => {
  it('compares the union with offline machines separate from missing items', async () => {
    const { coordinator, machines } = fixture({
      local: { providers: [item('local-only', { name: 'Local' })] },
      [bull]: { providers: [item('bull-only', { name: 'Bull' })] },
    });
    const comparison = await coordinator.compare(request('providers', { destinations: [bull, studio] }));
    expect(comparison.machines[2]).toEqual({ machine: studio, status: 'unavailable' });
    expect(comparison.rows.map(({ id, cells }) => [id, ...cells.map(({ status }) => status)])).toEqual([
      ['local-only', 'present', 'missing', 'unavailable'], ['bull-only', 'missing', 'present', 'unavailable'],
    ]);
    expect(machines[bull].writes).toEqual([]);
  });

  it('copies reviewed fields without replacing destination-only fields or rows', async () => {
    const { coordinator, machines } = fixture({
      local: { providers: [item('shared', { name: 'New', baseURL: 'https://source.example' }), item('missing', { name: 'Missing' })] },
      [bull]: { providers: [item('shared', { name: 'Old', baseURL: 'https://destination.example', localField: true }), item('extra', { name: 'Extra' })] },
    });
    const args = request('providers');
    const blocked = await coordinator.preview(args);
    expect(blocked.changes.map(({ id, action }) => [id, action])).toEqual([
      ['shared', 'needsSetup'], ['missing', 'needsSetup'], ['extra', 'keep'],
    ]);
    expect(blocked.token).toBeNull();

    const reviewed = await coordinator.preview({ ...args, selection: [{ id: 'shared', fields: ['name'] }] });
    expect(reviewed.changes[0].after).toEqual({ name: 'New', baseURL: 'https://destination.example', localField: true });
    reviewed.changes[0].after.name = 'tampered';
    await expect(coordinator.apply({ token: reviewed.token, values: { name: 'tampered' } })).rejects.toMatchObject({ code: 'invalid' });
    expect(machines[bull].writes).toEqual([]);
    await expect(coordinator.apply({ token: reviewed.token })).resolves.toMatchObject({ results: [{ id: 'shared', status: 'applied' }] });
    expect(machines[bull].values.providers).toEqual([
      item('shared', { name: 'New', baseURL: 'https://destination.example', localField: true }), item('extra', { name: 'Extra' }),
    ]);
  });

  it('rechecks every machine scope once per batch and retries only unavailable operations', async () => {
    const rows = ['a', 'b', 'c'].map((id) => item(id, { name: 'Old' }));
    const { coordinator, machines } = fixture({
      local: { providers: rows.map(({ id }) => item(id, { name: 'New' })) },
      [bull]: { providers: structuredClone(rows) },
      [studio]: { providers: structuredClone(rows) },
    });
    const { token } = await coordinator.preview(request('providers', { destinations: [bull, studio] }));
    machines.local.values.providers[2].fields.name = 'Changed since review';
    machines[studio].values.providers[1].fields.name = 'Changed on destination';
    machines[bull].fail.set('b', 'unavailable');
    const first = await coordinator.apply({ token });
    expect(first.results.map(({ status }) => status)).toEqual(['applied', 'unavailable', 'conflict', 'applied', 'conflict', 'conflict']);
    expect(Object.values(machines).map(({ reads }) => reads.providers)).toEqual([3, 2, 2]);
    expect(first.retryable).toBe(true);
    machines[bull].fail.clear();
    const retry = await coordinator.apply({ token, retryFailed: true });
    expect(retry.results.map(({ status }) => status)).toEqual(['applied', 'applied', 'conflict', 'applied', 'conflict', 'conflict']);
    expect(Object.values(machines).map(({ reads }) => reads.providers)).toEqual([4, 3, 2]);
    expect(machines[bull].writes.map(({ id }) => id)).toEqual(['a', 'b', 'b']);
    expect(machines[studio].writes.map(({ id }) => id)).toEqual(['a']);
    expect(retry.retryable).toBe(false);
    await expect(coordinator.apply({ token, retryFailed: true })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('refuses a stale source after an earlier destination writes', async () => {
    const { coordinator, machines } = fixture({
      local: { providers: [item('shared', { name: 'New' })] },
      [bull]: { providers: [item('shared', { name: 'Old' })] },
      [studio]: { providers: [item('shared', { name: 'Old' })] },
    });
    const { token } = await coordinator.preview(request('providers', { destinations: [bull, studio] }));
    machines[bull].onWrite = () => { machines.local.values.providers[0].fields.name = 'Changed'; };
    expect((await coordinator.apply({ token })).results.map(row => row.status)).toEqual(['applied', 'conflict']);
    expect(machines[studio].writes).toEqual([]);
  });

  it('plans model creation only where the provider exists and checks its binding again', async () => {
    const { coordinator, machines } = fixture({
      local: { models: [item('model', { name: 'Custom' })] },
      [bull]: { providers: [item('provider', { baseURL: 'https://bull.example' })] },
      [studio]: {},
    });
    const args = request('models', { scope: { collection: 'models', providerId: 'provider' }, destinations: [bull, studio] });
    const reviewed = await coordinator.preview(args);
    expect(reviewed.changes.map(({ action }) => action)).toEqual(['create', 'needsSetup']);
    machines[bull].values.providers[0].fields.baseURL = 'https://changed.example';
    expect((await coordinator.apply({ token: reviewed.token })).results[0].status).toBe('conflict');
    expect(machines[bull].writes).toEqual([]);
    const fresh = await coordinator.preview(args);
    expect((await coordinator.apply({ token: fresh.token })).results[0].status).toBe('applied');
    expect(machines[bull].values.models).toEqual([item('model', { name: 'Custom' })]);
  });

  it('keeps destination-only token limits visible in the review and in the saved model', async () => {
    const { coordinator, machines } = fixture({
      local: { models: [item('m', { limit: { context: 16000 } })] },
      [bull]: { providers: [item('provider', { name: 'Provider' })], models: [item('m', { limit: { output: 4000 } })] },
    });
    const plan = await coordinator.preview(request('models', { scope: { collection: 'models', providerId: 'provider' } }));
    expect(plan.changes[0].after.limit).toEqual({ context: 16000, output: 4000 });
    await coordinator.apply({ token: plan.token });
    expect(machines[bull].values.models[0].fields).toEqual(plan.changes[0].after);
  });

  it('links Git identities explicitly and keeps destination-local bindings', async () => {
    const { coordinator, machines } = fixture({
      local: { gitIdentities: [item('a', { name: 'Work', email: 'new@example.org' }, 'needsSetup'), item('b', { name: 'Personal' })] },
      [bull]: { gitIdentities: [item('a', { name: 'Work', email: 'old@example.org' }, 'needsSetup')] },
    });
    const args = request('gitIdentities');
    const unlinked = await coordinator.preview(args);
    expect(unlinked.changes.map(({ action }) => action)).toEqual(['needsSetup', 'conflict', 'keep']);
    const mappings = [{ machine: bull, sourceId: 'a', destinationId: 'a' }, { machine: bull, sourceId: 'b', destinationId: null }];
    const reviewed = await coordinator.preview({ ...args, gitMappings: mappings });
    expect(reviewed.changes.map(({ action }) => action)).toEqual(['update', 'create']);
    const applied = await coordinator.apply({ token: reviewed.token });
    expect(applied.results.map(({ status }) => status)).toEqual(['applied', 'applied']);
    expect(machines[bull].values.gitIdentities[0].fields.email).toBe('new@example.org');
    expect(machines[bull].values.gitIdentities[1].id).not.toBe('b');
    const blockedCreate = await coordinator.preview({ ...args, gitMappings: [{ machine: bull, sourceId: 'a', destinationId: null }] });
    expect(blockedCreate.changes[0].action).toBe('needsSetup');
  });

  it('only groups defaults with explicit identity mappings, even for equal local IDs', async () => {
    const { coordinator } = fixture({
      local: { gitDefault: [item('default', { profileId: 'a' })] },
      [bull]: { gitDefault: [item('default', { profileId: 'b' })] },
      [studio]: { gitDefault: [item('default', { profileId: 'a' })] },
    });
    const args = request('gitDefault', { destinations: [bull, studio], gitMappings: [{ machine: bull, sourceId: 'a', destinationId: 'b' }] });
    expect((await coordinator.compare(args)).rows[0].cells.map(cell => cell.group)).toEqual([0, 0, 1]);
  });

  it('checks mapped default profiles for staleness and treats global as destination-local', async () => {
    const { coordinator, machines } = fixture({
      local: { gitIdentities: [item('a', { name: 'Work' })], gitDefault: [item('default', { profileId: 'a' })] },
      [bull]: { gitIdentities: [item('b', { name: 'Work' })], gitDefault: [item('default', { profileId: null })] },
    });
    const args = request('gitDefault');
    expect((await coordinator.preview(args)).changes[0].action).toBe('needsSetup');
    const reviewed = await coordinator.preview({ ...args, gitMappings: [{ machine: bull, sourceId: 'a', destinationId: 'b' }] });
    expect(reviewed.changes[0].after).toEqual({ profileId: 'b' });
    machines[bull].values.gitIdentities.length = 0;
    expect((await coordinator.apply({ token: reviewed.token })).results[0].status).toBe('conflict');
    machines.local.values.gitDefault[0].fields.profileId = 'global';
    const global = await coordinator.preview(args);
    expect((await coordinator.apply({ token: global.token })).results[0].status).toBe('applied');
    expect(machines[bull].values.gitDefault[0].fields).toEqual({ profileId: 'global' });
  });

  it('requires a separate system confirmation and rejects an expired plan', async () => {
    vi.useFakeTimers();
    const { coordinator, machines } = fixture({
      local: { gitSystem: [item('system', { userName: 'New', userEmail: 'new@example.test' })] },
      [bull]: { gitSystem: [item('system', { userName: 'Old' })] },
    });
    const reviewed = await coordinator.preview(request('gitSystem'));
    await expect(coordinator.apply({ token: reviewed.token })).rejects.toMatchObject({ code: 'forbidden' });
    expect(machines[bull].writes).toEqual([]);
    vi.setSystemTime(reviewed.expiresAt);
    await expect(coordinator.apply({ token: reviewed.token, confirmedSystem: true })).rejects.toMatchObject({ code: 'conflict' });
    const fresh = await coordinator.preview(request('gitSystem'));
    expect((await coordinator.apply({ token: fresh.token, confirmedSystem: true })).results[0].status).toBe('applied');
    expect(machines[bull].writes[0].confirmedSystem).toBe(true);
  });

  it('uses absence as visible only for a successful read and leaves model definitions alone', async () => {
    const { coordinator, machines } = fixture({
      local: { visibility: [item('hide', { hidden: true })] },
      [bull]: { visibility: [item('show', { hidden: true })], models: [item('show', { name: 'Keep' })] },
    });
    const args = request('visibility', { scope: { collection: 'visibility', providerId: 'provider' } });
    const reviewed = await coordinator.preview(args);
    expect(reviewed.changes.map(({ id, before, after }) => [id, before.hidden, after.hidden])).toEqual([
      ['hide', false, true], ['show', true, false],
    ]);
    expect((await coordinator.apply({ token: reviewed.token })).results.map(({ status }) => status)).toEqual(['applied', 'applied']);
    expect(machines[bull].values.visibility).toEqual([item('hide', { hidden: true })]);
    expect(machines[bull].values.models).toEqual([item('show', { name: 'Keep' })]);
    machines.local.online = false;
    expect((await coordinator.preview(args)).token).toBeNull();
  });

  it('never sends raw logos to the browser', async () => {
    const { coordinator, machines } = fixture({
      local: { logos: [item('provider', { blob: 'synthetic-original' })] },
      [bull]: { logos: [item('provider', { blob: 'synthetic-existing' })] },
    });
    const args = request('logos');
    const [{ cells }] = (await coordinator.compare(args)).rows;
    expect(cells.map(({ item, group }) => [item.fields, group])).toEqual([[{ present: true }, 0], [{ present: true }, 1]]);
    const reviewed = await coordinator.preview(args);
    expect(reviewed.changes[0]).toMatchObject({ before: { present: true }, after: { present: true } });
    const applied = await coordinator.apply({ token: reviewed.token });
    expect(JSON.stringify(applied)).not.toContain('synthetic-');
    expect(machines[bull].values.logos[0].fields.blob).toBe('synthetic-original');
  });

  it('rejects malformed scopes, machine identifiers and duplicate Git destinations', async () => {
    const { coordinator } = fixture({});
    for (const args of [
      request('models'),
      request('gitIdentities', { destinations: [bull.toUpperCase()] }),
      request('gitIdentities', { destinations: [bull, bull] }),
      request('providers', { scope: { collection: 'providers', providerId: 'unexpected' } }),
      request('gitIdentities', { gitMappings: [{ machine: bull, sourceId: 'a', destinationId: 'a' }, { machine: bull, sourceId: 'b', destinationId: 'a' }] }),
    ]) await expect(coordinator.compare(args)).rejects.toMatchObject({ code: 'invalid' });
  });
});

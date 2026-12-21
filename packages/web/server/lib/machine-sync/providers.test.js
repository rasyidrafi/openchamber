import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-sync-'));
vi.stubEnv('OPENCODE_CONFIG_DIR', dir);
const { createProviderAdapter, modelFields, providerFields } = await import('./providers.js');
const { SyncError } = await import('./contract.js');
const adapter = createProviderAdapter();
const primary = path.join(dir, 'opencode.json');
const override = path.join(dir, 'opencode.jsonc');
const providerScope = { collection: 'providers' };
const modelScope = { collection: 'models', providerId: 'fixture' };
const local = {
  name: 'Local', package: 'aisdk:@ai-sdk/openai-compatible',
  settings: { baseURL: 'https://local.invalid/v1', tls: { key: '{file:local.pem}' }, apiKey: 'local-fixture-key', custom: 42 },
  headers: { 'X-Private': 'local-only-header' },
  models: {
    existing: { name: 'Existing', headers: { 'X-Private': 'model-header' }, limit: { context: 8000, custom: 250 },
      cost: [{ input: 2, output: 3, cache: { read: 0.5 } }, { tier: { context: 10000 }, input: 8, output: 9 }],
      capabilities: { tools: false, reasoning: true }, variants: [{ id: 'high', settings: { custom: true } }], misc: true },
    'local-only': { name: 'Destination only' },
  },
};

const save = (file, data) => fs.writeFileSync(file, JSON.stringify(data));
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (scope, id, before, fields) => adapter.write({ scope, id, before, fields, sourceId: id, sourceMachine: 'remote' });

beforeEach(() => {
  vi.stubEnv('OPENCODE_CONFIG', '');
  vi.stubEnv('OPENCHAMBER_ENTERPRISE_MODE', '0');
  fs.rmSync(override, { force: true });
  save(primary, { providers: { fixture: local }, disabled_providers: ['fixture'] });
});

afterAll(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { force: true, recursive: true });
});

it('round-trips a provider name without changing local connection options or creating a backup', async () => {
  const before = { id: 'fixture', fields: { name: 'Local', package: local.package, baseURL: local.settings.baseURL } };
  expect(await adapter.read(providerScope)).toEqual([before]);
  const result = await write(providerScope, 'fixture', before, { ...before.fields, name: 'Synced' });
  expect(await adapter.read(providerScope)).toEqual([result]);
  expect(read(primary)).toEqual({ providers: { fixture: { ...local, name: 'Synced' } }, disabled_providers: ['fixture'] });
  expect(fs.existsSync(`${primary}.openchamber.backup`)).toBe(false);
});

it('applies model limit and pricing fields without changing local model options or siblings', async () => {
  const [before] = await adapter.read(modelScope);
  expect(before.fields).toEqual({ name: 'Existing', tools: false, limit: { context: 8000 }, inputPrice: 2, outputPrice: 3, cacheRead: 0.5 });
  const result = await write(modelScope, 'existing', before, { ...before.fields, tools: true, limit: { context: 16000 }, inputPrice: 1 });
  expect((await adapter.read(modelScope))[0]).toEqual(result);
  const added = await write(modelScope, 'team/added-model', null, { name: 'Added', limit: { context: 5000 } });
  expect(await adapter.read(modelScope)).toContainEqual(added);
  expect(read(primary).providers.fixture.models).toEqual({ ...local.models,
    existing: { ...local.models.existing, limit: { context: 16000, custom: 250 }, capabilities: { tools: true, reasoning: true },
      cost: [{ input: 1, output: 3, cache: { read: 0.5 } }, local.models.existing.cost[1]] },
    'team/added-model': { name: 'Added', limit: { context: 5000 } },
  });
});

it('requires local setup for a different connection and rejects nonportable fields and ids', async () => {
  const [before] = await adapter.read(providerScope);
  const original = fs.readFileSync(primary, 'utf8');
  for (const fields of [{ baseURL: 'https://other.invalid/v1' }, { package: 'aisdk:@ai-sdk/anthropic' }]) {
    await expect(write(providerScope, 'fixture', before, fields)).rejects.toEqual(new SyncError('needsSetup'));
  }
  await expect(write(providerScope, 'missing', null, before.fields)).rejects.toEqual(new SyncError('needsSetup'));
  for (const fields of [{ headers: { Authorization: 'fixture' } }, { baseURL: 'https://local.invalid/v1?token=fixture' }, { package: 'npm:arbitrary-package' }]) {
    await expect(write(providerScope, 'fixture', before, fields)).rejects.toEqual(new SyncError('invalid'));
  }
  for (const id of ['constructor', '__proto__', 'org/../model']) {
    await expect(write(modelScope, id, null, { name: 'Blocked' })).rejects.toEqual(new SyncError('invalid'));
  }
  expect(fs.readFileSync(primary, 'utf8')).toBe(original);
  save(primary, { providers: { fixture: { ...local, settings: { baseURL: 'https://local.invalid/fixture-secret/v1' } } } });
  const [unsafe] = await adapter.read(providerScope);
  expect(unsafe).toEqual({ id: 'fixture', fields: { name: 'Local', package: local.package }, blocked: 'unsupported' });
});

it('reads both user layers, rejects stale writes, and never includes external config entries', async () => {
  save(override, { providers: { fixture: { name: 'Higher' } } });
  const [before] = await adapter.read(providerScope);
  const external = path.join(dir, 'external.json');
  save(external, { providers: { external: local } });
  vi.stubEnv('OPENCODE_CONFIG', external);
  expect(await adapter.read(providerScope)).toEqual([before]);
  await expect(write(providerScope, 'fixture', before, { name: 'Renamed' })).resolves.toMatchObject({ fields: { name: 'Renamed' } });
  expect(read(primary).providers.fixture).toEqual(local);
  expect(read(override)).toEqual({ providers: { fixture: { name: 'Renamed' } } });
  await expect(write(providerScope, 'fixture', before, { name: 'Stale' })).rejects.toEqual(new SyncError('conflict'));
  fs.writeFileSync(override, '{ "providers": ');
  await expect(adapter.read(providerScope)).rejects.toEqual(new SyncError('unavailable'));
});

it('refuses provider and model writes under enterprise policy', async () => {
  const [before] = await adapter.read(providerScope);
  vi.stubEnv('OPENCHAMBER_ENTERPRISE_MODE', '1');
  await expect(write(providerScope, 'fixture', before, { name: 'Blocked' })).rejects.toEqual(new SyncError('forbidden'));
  await expect(write(modelScope, 'added', null, { name: 'Blocked' })).rejects.toEqual(new SyncError('forbidden'));
  expect(read(primary).providers.fixture).toEqual(local);
});

it('validates snapshot fields strictly, including nested limits', () => {
  expect(providerFields.safeParse({ name: 'Fixture', package: local.package, baseURL: local.settings.baseURL }).success).toBe(true);
  expect(providerFields.safeParse({ name: 'Fixture', settings: { apiKey: 'fixture' } }).success).toBe(false);
  expect(providerFields.safeParse({ baseURL: 'https://user:pass@local.invalid/v1' }).success).toBe(false);
  expect(modelFields.safeParse({ name: 'Model', limit: { context: 50, output: 20 }, inputPrice: 0.5 }).success).toBe(true);
  expect(modelFields.safeParse({ limit: { context: 50, apiKey: 'fixture' } }).success).toBe(false);
  expect(modelFields.safeParse({ name: 'Model', headers: { Authorization: 'fixture' } }).success).toBe(false);
  expect(modelFields.safeParse({ cacheRead: null }).success).toBe(false);
});

it('blocks malformed entries without losing their valid siblings', async () => {
  save(primary, { providers: { malformed: true, fixture: { ...local, models: { ...local.models, malformed: false } } } });
  expect(await adapter.read(providerScope)).toEqual([
    { id: 'malformed', fields: {}, blocked: 'unavailable' },
    { id: 'fixture', fields: { name: 'Local', package: local.package, baseURL: local.settings.baseURL } },
  ]);
  expect(await adapter.read(modelScope)).toContainEqual({ id: 'malformed', fields: {}, blocked: 'unavailable' });
  expect(await adapter.read(modelScope)).toContainEqual({ id: 'local-only', fields: { name: 'Destination only' } });
});

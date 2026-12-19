import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { materializeOpenDesignPlugin } from './opendesign-plugin.js';

const temporaryDirectories = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
});

const API_BASE = 'https://amr-api.open-design.ai/api/v1';
const DEVICE_URL = `${API_BASE}/cli/device-authorizations`;

const DEVICE = {
  deviceId: 'device-1',
  deviceSecret: 'device-secret-1',
  userCode: 'ABC123',
  activationUrl: 'https://open-design.ai/device',
  pollIntervalSeconds: 0.001,
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
};

const APPROVED = {
  status: 'approved',
  runtimeKey: 'sk-amr-runtime',
  controlKey: 'vela_ctrl_control',
  user: { email: 'user@example.com' },
};

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

const stubFetch = (handler) => {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const entry = {
      url: String(url),
      method: init.method || 'GET',
      headers: new Headers(init.headers),
      body: init.body ? JSON.parse(init.body) : undefined,
      init,
    };
    calls.push(entry);
    return handler(entry.url, entry, calls.length);
  }));
  return calls;
};

const fakeConnection = (id = 'cred-1') => ({ type: 'credential', id, label: 'user@example.com', method: 'oauth' });

const loadPlugin = async ({ connection, credential, modelsResponse, events } = {}) => {
  const instanceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openchamber-opendesign-plugin-'));
  temporaryDirectories.push(instanceDir);
  const directory = await materializeOpenDesignPlugin({ fsPromises: fs, path, instanceDir });
  const { default: plugin } = await import(pathToFileURL(path.join(directory, 'index.js')).href);
  const integrationTransforms = [];
  const providerTransforms = [];
  const reloads = { count: 0 };
  await plugin.setup({
    integration: {
      transform: async (callback) => { integrationTransforms.push(callback); },
      connection: {
        active: async () => connection,
        resolve: async () => credential,
      },
    },
    provider: {
      transform: async (callback) => { providerTransforms.push(callback); },
      reload: async () => { reloads.count += 1; },
    },
    event: events ? { subscribe: () => events } : undefined,
  });
  return { directory, plugin, integrationTransforms, providerTransforms, reloads };
};

const createIntegrationEditor = (initial = []) => {
  const records = new Map();
  for (const entry of initial) {
    records.set(entry.id, {
      ref: { id: entry.id, name: entry.name ?? entry.id },
      methods: (entry.methods ?? []).map((method) => ({ ...method })),
      implementations: new Map(),
    });
  }
  const ensure = (id) => {
    if (!records.has(id)) records.set(id, { ref: { id, name: id }, methods: [], implementations: new Map() });
    return records.get(id);
  };
  const editor = {
    list: () => [...records.values()].map((record) => record.ref),
    get: (id) => records.get(id)?.ref,
    update: (id, update) => {
      const record = ensure(id);
      update(record.ref);
      record.ref.id = id;
    },
    remove: (id) => records.delete(id),
    method: {
      list: (id) => records.get(id)?.methods ?? [],
      update: (input) => {
        const record = ensure(input.integrationID);
        const index = record.methods.findIndex((method) => (
          method.type === input.method.type
          && (!('id' in method) || !('id' in input.method) || method.id === input.method.id)
        ));
        if (index === -1) record.methods.push({ ...input.method });
        else record.methods[index] = { ...input.method };
        if ('authorize' in input) record.implementations.set(input.method.id, input);
      },
      remove: (id, method) => {
        const record = records.get(id);
        if (!record) return;
        const index = record.methods.findIndex((candidate) => (
          candidate.type === method.type
          && (!('id' in candidate) || !('id' in method) || candidate.id === method.id)
        ));
        if (index !== -1) record.methods.splice(index, 1);
        if (method.type === 'oauth') record.implementations.delete(method.id);
      },
    },
  };
  return { editor, records };
};

const runIntegrationTransform = async (transforms, initial) => {
  const state = createIntegrationEditor(initial);
  for (const transform of transforms) transform(state.editor);
  return state.records;
};

const defaultModel = (providerID, modelID) => ({
  id: modelID,
  modelID,
  providerID,
  name: modelID,
  capabilities: { tools: true, input: ['text', 'image'], output: ['text'] },
  variants: [],
  time: { released: 0 },
  cost: [],
  status: 'active',
  enabled: true,
  limit: { context: 200000, output: 32000 },
});

const createProviderEditor = (initial) => {
  const records = new Map();
  if (initial) {
    records.set(initial.provider.id, {
      provider: structuredClone(initial.provider),
      models: new Map((initial.models ?? []).map((model) => [model.id, structuredClone(model)])),
    });
  }
  const ensure = (id) => {
    if (!records.has(id)) {
      records.set(id, {
        provider: { id, name: id, activation: 'auto', package: '' },
        models: new Map(),
      });
    }
    return records.get(id);
  };
  return {
    records,
    editor: {
      list: () => [...records.values()],
      get: (id) => records.get(id),
      add: ({ info, models }) => {
        records.set(info.id, {
          provider: structuredClone(info),
          models: new Map(models.map((model) => [model.id, structuredClone(model)])),
        });
      },
      update: (id, update) => {
        const record = ensure(id);
        update(record.provider);
        record.provider.id = id;
      },
      remove: (id) => records.delete(id),
      models: {
        set: (id, models) => {
          ensure(id).models = new Map(models.map((model) => [model.id, structuredClone(model)]));
        },
        update: (providerID, modelID, update) => {
          const record = ensure(providerID);
          const model = structuredClone(record.models.get(modelID) ?? defaultModel(providerID, modelID));
          update(model);
          model.id = modelID;
          model.providerID = providerID;
          record.models.set(modelID, model);
        },
        remove: (providerID, modelID) => {
          records.get(providerID)?.models.delete(modelID);
        },
      },
    },
  };
};

const runProviderTransform = async (transforms, initial) => {
  const state = createProviderEditor(initial);
  for (const transform of transforms) transform(state.editor);
  return state.records;
};

const oauthMethod = async (initialIntegrations = []) => {
  const { integrationTransforms } = await loadPlugin();
  const integrations = await runIntegrationTransform(integrationTransforms, initialIntegrations);
  return integrations.get('opendesign').implementations.get('device');
};

const authorizeAndCallback = async (method, { device = DEVICE, token }) => {
  stubFetch((url) => {
    if (url === DEVICE_URL) return jsonResponse(device);
    if (url === `${DEVICE_URL}/${device.deviceId}/token`) return token();
    throw new Error(`unexpected ${url}`);
  });
  const authorization = await method.authorize({});
  return { authorization, credential: await authorization.callback };
};

describe('OpenDesign plugin', () => {
  it('is a loadable plugin directory with the fixed id', async () => {
    const { directory, plugin } = await loadPlugin();

    const manifest = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'));
    expect(manifest.exports).toEqual({ '.': './index.js' });
    expect(plugin.id).toBe('openchamber-opendesign');
    const source = await fs.readFile(path.join(directory, 'index.js'), 'utf8');
    expect(source).not.toMatch(/^\s*import\s/m);
  });

  it('names the integration, removes the key method and registers device sign-in', async () => {
    const { integrationTransforms } = await loadPlugin();
    const integrations = await runIntegrationTransform(integrationTransforms, [{
      id: 'opendesign',
      name: 'Old name',
      methods: [{ type: 'key', label: 'Manually enter API Key' }, { type: 'env', names: ['OPENDESIGN_API_KEY'] }],
    }]);

    expect(integrations.get('opendesign').ref.name).toBe('OpenDesign');
    const methods = integrations.get('opendesign').methods;
    expect(methods).toEqual([
      { type: 'env', names: ['OPENDESIGN_API_KEY'] },
      { id: 'device', type: 'oauth', label: 'Sign in with OpenDesign' },
    ]);
    const method = integrations.get('opendesign').implementations.get('device');
    expect(method.label({ metadata: { email: 'user@example.com' } })).toBe('user@example.com');
    expect(method.label({ metadata: {} })).toBeUndefined();
  });

  it('creates the provider with the runtime endpoint and no models before sign-in', async () => {
    const { providerTransforms } = await loadPlugin();
    const records = await runProviderTransform(providerTransforms);

    const record = records.get('opendesign');
    expect(record.provider).toMatchObject({
      id: 'opendesign',
      name: 'OpenDesign',
      integrationID: 'opendesign',
      activation: 'auto',
      package: 'aisdk:@ai-sdk/openai-compatible',
      settings: { baseURL: 'https://amr-link.open-design.ai/v1' },
    });
    expect(record.models.size).toBe(0);
  });

  it('adds missing live models to an existing provider while keeping its configuration and custom models', async () => {
    const connection = fakeConnection();
    const credential = { type: 'oauth', access: 'sk-amr-runtime' };
    const modelsUrl = 'https://amr-link.open-design.ai/v1/models';
    const calls = stubFetch((url) => {
      if (url === modelsUrl) {
        return jsonResponse({
          data: [
            { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', context_length: 200000, max_output_tokens: 32000 },
            { id: 'glm-5.2', display_name: 'GLM-5.2', limit: { context: 100000, output: 8000 }, capabilities: { tools: true, input: ['text', 'image'] } },
          ],
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    const { providerTransforms } = await loadPlugin({ connection, credential });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(modelsUrl);
    expect(calls[0].headers.get('authorization')).toBe('Bearer sk-amr-runtime');

    const customModel = {
      ...defaultModel('opendesign', 'deepseek-v4.1-flash-1214'),
      name: 'Custom 1214',
      limit: { context: 400000, output: 262144 },
    };
    const records = await runProviderTransform(providerTransforms, {
      provider: {
        id: 'opendesign',
        name: 'Custom OpenDesign',
        integrationID: 'other',
        activation: 'disabled',
        package: 'custom-package',
        settings: { baseURL: 'https://custom.example/v1', timeout: 1234 },
      },
      models: [customModel],
    });

    const record = records.get('opendesign');
    expect(record.provider).toMatchObject({
      name: 'Custom OpenDesign',
      integrationID: 'opendesign',
      activation: 'auto',
      package: 'custom-package',
      settings: { baseURL: 'https://custom.example/v1', timeout: 1234 },
    });
    expect(record.models.get('deepseek-v4.1-flash-1214')).toEqual(customModel);
    expect(record.models.get('deepseek-v4.1-flash')).toMatchObject({
      providerID: 'opendesign',
      name: 'DeepSeek V4.1 Flash',
      limit: { context: 200000, output: 32000 },
    });
    expect(record.models.get('glm-5.2')).toMatchObject({
      name: 'GLM-5.2',
      capabilities: { tools: true, input: ['text', 'image'], output: ['text'] },
      limit: { context: 100000, output: 8000 },
    });
  });

  it('registers the fetched models on a fresh provider bound to the connection', async () => {
    const connection = fakeConnection();
    stubFetch((url) => {
      if (url === 'https://amr-link.open-design.ai/v1/models') {
        return jsonResponse({ data: [{ id: 'mimo-v2.6-pro', context_length: 260000 }] });
      }
      throw new Error(`unexpected ${url}`);
    });
    const { providerTransforms } = await loadPlugin({ connection, credential: { type: 'key', key: 'sk-amr-key' } });
    const records = await runProviderTransform(providerTransforms);
    const record = records.get('opendesign');
    expect(record.models.get('mimo-v2.6-pro')).toMatchObject({
      name: 'mimo-v2.6-pro',
      limit: { context: 260000, output: 260000 },
    });
  });

  it('keeps an empty catalog when the models request fails or returns nothing usable', async () => {
    const connection = fakeConnection();
    const credential = { type: 'oauth', access: 'sk-amr-runtime' };
    stubFetch(() => jsonResponse({ error: 'unavailable' }, 503));
    const failed = await loadPlugin({ connection, credential });
    const failedRecords = await runProviderTransform(failed.providerTransforms);
    expect(failedRecords.get('opendesign').models.size).toBe(0);

    stubFetch(() => jsonResponse({ data: [{ name: 'no id' }, null, 'string-row'] }));
    const empty = await loadPlugin({ connection, credential });
    const emptyRecords = await runProviderTransform(empty.providerTransforms);
    expect(emptyRecords.get('opendesign').models.size).toBe(0);
  });

  it('refills provider defaults on an existing provider without signing in', async () => {
    const { providerTransforms } = await loadPlugin();
    const filled = createProviderEditor({
      provider: { id: 'opendesign', name: 'opendesign', activation: 'auto', package: '', settings: {} },
      models: [],
    });
    for (const transform of providerTransforms) transform(filled.editor);
    expect(filled.records.get('opendesign').provider).toMatchObject({
      name: 'OpenDesign',
      activation: 'auto',
      package: 'aisdk:@ai-sdk/openai-compatible',
      settings: { baseURL: 'https://amr-link.open-design.ai/v1' },
    });
  });

  it('starts a device authorization, returns both keys and stores the control key beside the runtime key', async () => {
    const method = await oauthMethod();
    const calls = stubFetch((url) => {
      if (url === DEVICE_URL) return jsonResponse(DEVICE);
      if (url === `${DEVICE_URL}/device-1/token`) {
        const request = calls.at(-1);
        expect(request.body).toEqual({ deviceSecret: 'device-secret-1' });
        return jsonResponse(APPROVED);
      }
      throw new Error(`unexpected ${url}`);
    });

    const authorization = await method.authorize({});
    expect(authorization).toMatchObject({
      mode: 'auto',
      url: DEVICE.activationUrl,
      expiresAt: Date.parse(DEVICE.expiresAt),
    });
    expect(authorization.instructions).toContain('ABC123');

    const started = calls[0];
    expect(started.url).toBe(DEVICE_URL);
    expect(started.method).toBe('POST');
    expect(started.headers.get('user-agent')).toBe('open-design-cli/1.0.0');
    expect(started.headers.get('content-type')).toBe('application/json');
    expect(started.init.redirect).toBe('error');
    expect(started.body).toEqual({ cliVersion: 'openchamber', host: expect.any(String), profile: 'prod' });

    await expect(authorization.callback).resolves.toEqual({
      type: 'oauth',
      methodID: 'device',
      access: 'sk-amr-runtime',
      refresh: '',
      expires: 0,
      metadata: { controlKey: 'vela_ctrl_control', email: 'user@example.com' },
    });
  });

  it.each(['runtimeKey', 'apiKey', 'api_key', 'access_token', 'accessToken'])('accepts the %s runtime key spelling', async (field) => {
    const method = await oauthMethod();
    const tokenBody = { [field]: 'sk-amr-alias', controlKey: 'vela_ctrl_alias' };
    const { credential } = await authorizeAndCallback(method, { token: () => jsonResponse(tokenBody) });

    expect(credential.access).toBe('sk-amr-alias');
    expect(credential.metadata).toEqual({ controlKey: 'vela_ctrl_alias' });
  });

  it('retries a transient device start failure', async () => {
    const method = await oauthMethod();
    let starts = 0;
    stubFetch((url) => {
      if (url === DEVICE_URL) {
        starts += 1;
        return starts === 1 ? jsonResponse({ error: 'unavailable' }, 503) : jsonResponse(DEVICE);
      }
      if (url === `${DEVICE_URL}/device-1/token`) return jsonResponse({ status: 'denied' });
      throw new Error(`unexpected ${url}`);
    });

    const authorization = await method.authorize({});
    expect(starts).toBe(2);
    await expect(authorization.callback).rejects.toThrow(/denied/i);
  });

  it('surfaces a settled device start failure and missing device credentials', async () => {
    const method = await oauthMethod();
    stubFetch(() => jsonResponse({ message: 'nope' }, 400));
    await expect(method.authorize({})).rejects.toThrow(/HTTP 400\): nope/);

    stubFetch(() => jsonResponse({ deviceId: 'only-id' }));
    await expect(method.authorize({})).rejects.toThrow(/missing device credentials/);
  });

  it('keeps polling while pending and accepts an approval after it', async () => {
    const method = await oauthMethod();
    let polls = 0;
    const { credential } = await authorizeAndCallback(method, {
      token: () => {
        polls += 1;
        return polls < 3 ? jsonResponse({ status: 'pending' }) : jsonResponse(APPROVED);
      },
    });

    expect(polls).toBe(3);
    expect(credential.access).toBe('sk-amr-runtime');
    expect(credential.metadata.controlKey).toBe('vela_ctrl_control');
  });

  it('retries a transient token failure in place', async () => {
    const method = await oauthMethod();
    let polls = 0;
    const { credential } = await authorizeAndCallback(method, {
      token: () => {
        polls += 1;
        return polls === 1 ? jsonResponse({ error: 'unavailable' }, 503) : jsonResponse(APPROVED);
      },
    });

    expect(polls).toBe(2);
    expect(credential.access).toBe('sk-amr-runtime');
  });

  it.each([
    [{ status: 'denied' }, /denied/i],
    [{ status: 'rejected' }, /denied/i],
    [{ status: 'expired' }, /expired/i],
    [{ status: 'canceled' }, /cancelled/i],
    [{ status: 'cancelled' }, /cancelled/i],
    [{ message: 'unauthorized' }, /unauthorized/i],
  ])('ends sign-in on terminal answer %j', async (body, message) => {
    const method = await oauthMethod();
    const status = body.message === 'unauthorized' ? 401 : 200;
    stubFetch((url) => {
      if (url === DEVICE_URL) return jsonResponse(DEVICE);
      return jsonResponse(body, status);
    });

    const authorization = await method.authorize({});
    await expect(authorization.callback).rejects.toThrow(message);
  });

  it('fails instead of storing a login missing either key', async () => {
    const method = await oauthMethod();
    stubFetch((url) => {
      if (url === DEVICE_URL) return jsonResponse(DEVICE);
      return jsonResponse({ runtimeKey: 'sk-amr-runtime' });
    });
    const runtimeOnly = await method.authorize({});
    await expect(runtimeOnly.callback).rejects.toThrow(/no Control Key/i);

    vi.unstubAllGlobals();
    stubFetch((url) => {
      if (url === DEVICE_URL) return jsonResponse(DEVICE);
      return jsonResponse({ controlKey: 'vela_ctrl_control' });
    });
    const controlOnly = await method.authorize({});
    await expect(controlOnly.callback).rejects.toThrow(/no runtime key/i);
  });

  it('stops polling at the authorization expiry', async () => {
    const method = await oauthMethod();
    const expiring = { ...DEVICE, expiresAt: new Date(Date.now() + 30).toISOString(), pollIntervalSeconds: 5 };
    const calls = stubFetch((url) => {
      if (url === DEVICE_URL) return jsonResponse(expiring);
      return jsonResponse({ status: 'pending' });
    });

    const authorization = await method.authorize({});
    await expect(authorization.callback).rejects.toThrow(/expired/i);
    expect(calls.filter((call) => call.url.endsWith('/token'))).toHaveLength(1);
  });
});

const PLUGIN_ID = 'openchamber-opendesign';

const OPEN_DESIGN_MODELS = [
  ['deepseek-v4.1-flash', 'DeepSeek V4.1 Flash'],
  ['deepseek-v4-pro', 'DeepSeek V4 Pro'],
  ['deepseek-v4-flash', 'DeepSeek V4 Flash'],
  ['deepseek-v4-flash-vision-exp', 'DeepSeek V4 Flash Vision (Exp)'],
  ['glm-5.3-flashx', 'GLM-5.3 Flash-X'],
  ['glm-5.3-flash', 'GLM-5.3 Flash'],
  ['glm-5.2', 'GLM-5.2'],
  ['kimi-k3', 'Kimi K3'],
  ['kimi-k2.7-code', 'Kimi K2.7 Code'],
  ['mimo-v2.6-flash', 'MiMo V2.6 Flash'],
  ['mimo-v2.6-pro', 'MiMo V2.6 Pro'],
  ['qwen3.7-max', 'Qwen3.7 Max'],
  ['hy4-preview', 'Hy4 Preview'],
  ['gpt-6.1-sol', 'GPT 6.1 Sol'],
  ['gpt-6-sol', 'GPT 6 Sol'],
  ['gpt-6-astra', 'GPT 6 Astra'],
  ['gpt-6-luna', 'GPT 6 Luna'],
  ['gpt-5.6-terra', 'GPT 5.6 Terra'],
  ['gpt-5.6-sol', 'GPT 5.6 Sol'],
  ['gpt-5.6-luna', 'GPT 5.6 Luna'],
  ['claude-opus-5.5', 'Claude Opus 5.5'],
  ['claude-opus-5', 'Claude Opus 5'],
  ['claude-opus-4.8', 'Claude Opus 4.8'],
  ['claude-sonnet-5.5', 'Claude Sonnet 5.5'],
  ['claude-sonnet-5', 'Claude Sonnet 5'],
  ['claude-haiku-5.5', 'Claude Haiku 5.5'],
  ['claude-fable-5.1', 'Claude Fable 5.1'],
  ['claude-fable-5', 'Claude Fable 5'],
  ['gemini-3.8-flash', 'Gemini 3.8 Flash'],
  ['gemini-3.7-flash', 'Gemini 3.7 Flash'],
  ['grok-4.7', 'Grok 4.7'],
  ['grok-4.6', 'Grok 4.6'],
  ['grok-4.5', 'Grok 4.5'],
].map(([id, name]) => ({ id, name }));

const OPEN_DESIGN_MODELS_JSON = JSON.stringify(OPEN_DESIGN_MODELS, null, 2);

const PLUGIN_SOURCE = `// OpenDesign device sign-in and provider defaults for OpenCode.
//
// One device approval returns both keys: the runtime key (sk-amr-...) for model
// traffic and the control key (vela_ctrl_...) for quota reads. The runtime key
// is stored as the OAuth access token so OpenCode sends it to the model lane;
// the control key stays in credential metadata for the quota reader. Neither
// key expires and the vendor issues no refresh token.
const PROVIDER_ID = "opendesign";
const INTEGRATION_ID = "opendesign";
const METHOD_ID = "device";
const API_BASE = "https://amr-api.open-design.ai/api/v1";
const RUNTIME_BASE_URL = "https://amr-link.open-design.ai/v1";
const PACKAGE = "aisdk:@ai-sdk/openai-compatible";
const USER_AGENT = "open-design-cli/1.0.0";
const REQUEST_TIMEOUT_MS = 20_000;
const REQUEST_ATTEMPTS = 3;
const RETRY_DELAY_MS = 500;
const TRANSIENT_STATUS = new Set([502, 503, 504, 520, 521, 522, 523, 524]);
const TERMINAL_STATUS = new Set(["denied", "rejected", "expired", "canceled", "cancelled"]);
const SEED_MODELS = ${OPEN_DESIGN_MODELS_JSON};

const textOf = (value) => typeof value === "string" && value.trim() ? value.trim() : undefined;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hostName = () => textOf(process.env.HOSTNAME) || textOf(process.env.COMPUTERNAME) || "openchamber";
const detailOf = (body) => textOf(body?.error?.message) || textOf(body?.message) || textOf(body?.error);

const requestOnce = async (url, options = {}) => {
  const headers = {
    accept: "application/json",
    "user-agent": USER_AGENT,
    ...(options.body === undefined ? {} : { "content-type": "application/json" }),
    ...(options.headers || {}),
  };
  const response = await fetch(url, {
    method: options.method || "GET",
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    redirect: "error",
  });
  const text = await response.text().catch(() => "");
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { text };
    }
  }
  return { ok: response.ok, status: response.status, body };
};

const requestJson = async (url, options = {}) => {
  for (let attempt = 0; ; attempt += 1) {
    let answer;
    try {
      answer = await requestOnce(url, options);
    } catch (error) {
      if (attempt + 1 >= REQUEST_ATTEMPTS) throw error;
      await sleep(RETRY_DELAY_MS * (attempt + 1));
      continue;
    }
    if (!TRANSIENT_STATUS.has(answer.status) || attempt + 1 >= REQUEST_ATTEMPTS) return answer;
    await sleep(RETRY_DELAY_MS * (attempt + 1));
  }
};

// The token answer names the runtime key differently across the vendor's own
// clients; accept every shape seen so a rename does not strand a sign-in.
const runtimeKeyOf = (body) => textOf(body?.runtimeKey)
  || textOf(body?.apiKey)
  || textOf(body?.api_key)
  || textOf(body?.access_token)
  || textOf(body?.accessToken);

const pollForCredential = async ({ deviceId, deviceSecret, expiresAt, pollIntervalMs }) => {
  const tokenUrl = \`\${API_BASE}/cli/device-authorizations/\${encodeURIComponent(deviceId)}/token\`;
  for (;;) {
    if (Date.now() >= expiresAt) throw new Error("OpenDesign sign-in expired. Start sign-in again.");
    let answer = null;
    try {
      answer = await requestJson(tokenUrl, { method: "POST", body: { deviceSecret } });
    } catch {
      // A transient network failure must not end sign-in the user may already
      // have approved; keep polling until the authorization expires.
    }
    if (answer) {
      const body = answer.body;
      const status = String(body?.status || "").toLowerCase();
      const controlKey = textOf(body?.controlKey);
      const runtimeKey = runtimeKeyOf(body);
      if (answer.ok && runtimeKey) {
        if (!controlKey) {
          throw new Error("OpenDesign sign-in returned a runtime key but no Control Key. Quota reads need both keys, so start sign-in again.");
        }
        const email = textOf(body?.user?.email);
        return {
          type: "oauth",
          methodID: METHOD_ID,
          access: runtimeKey,
          refresh: "",
          expires: 0,
          metadata: {
            controlKey,
            ...(email ? { email } : {}),
          },
        };
      }
      if (answer.ok && controlKey) {
        throw new Error("OpenDesign sign-in returned a Control Key but no runtime key. Start sign-in again.");
      }
      if (answer.status === 401 || answer.status === 404 || answer.status === 410 || TERMINAL_STATUS.has(status)) {
        const denied = status === "denied" || status === "rejected";
        const reason = detailOf(body);
        const message = denied
          ? "OpenDesign sign-in was denied. Start sign-in again."
          : status === "expired"
            ? "OpenDesign sign-in expired. Start sign-in again."
            : status === "canceled" || status === "cancelled"
              ? "OpenDesign sign-in was cancelled. Start sign-in again."
              : reason || "OpenDesign sign-in is no longer valid. Start sign-in again.";
        throw new Error(message);
      }
    }
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) throw new Error("OpenDesign sign-in expired. Start sign-in again.");
    await sleep(Math.min(pollIntervalMs, remaining));
  }
};

const startDeviceAuthorization = async () => {
  const started = await requestJson(\`\${API_BASE}/cli/device-authorizations\`, {
    method: "POST",
    body: { cliVersion: "openchamber", host: hostName(), profile: "prod" },
  });
  if (!started.ok) {
    const detail = detailOf(started.body);
    throw new Error(\`OpenDesign sign-in failed (HTTP \${started.status})\${detail ? \`: \${detail}\` : ""}\`);
  }
  const deviceId = textOf(started.body?.deviceId);
  const deviceSecret = textOf(started.body?.deviceSecret);
  const activationUrl = textOf(started.body?.activationUrl);
  const userCode = textOf(started.body?.userCode);
  if (!deviceId || !deviceSecret || !activationUrl) {
    throw new Error("OpenDesign sign-in response is missing device credentials.");
  }
  const pollSeconds = Number(started.body?.pollIntervalSeconds);
  const pollIntervalMs = (Number.isFinite(pollSeconds) && pollSeconds > 0 ? pollSeconds : 2) * 1000;
  const now = Date.now();
  const parsedExpiry = Date.parse(textOf(started.body?.expiresAt) || "");
  const expiresAt = Number.isFinite(parsedExpiry) ? parsedExpiry : now + 600_000;
  const callback = pollForCredential({ deviceId, deviceSecret, expiresAt, pollIntervalMs });
  return {
    mode: "auto",
    url: activationUrl,
    instructions: userCode
      ? \`Open the OpenDesign sign-in page and enter code \${userCode}.\`
      : "Open the OpenDesign sign-in page to finish signing in.",
    expiresAt,
    callback,
  };
};

const seedModel = (item) => ({
  id: item.id,
  modelID: item.id,
  providerID: PROVIDER_ID,
  name: item.name,
  capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
  variants: [],
  time: { released: 0 },
  cost: [],
  status: "active",
  enabled: true,
  limit: { context: 200_000, output: 32_000 },
});

export default {
  id: ${JSON.stringify(PLUGIN_ID)},
  setup: async (ctx) => {
    await ctx.integration.transform((editor) => {
      editor.update(INTEGRATION_ID, (integration) => {
        integration.name = "OpenDesign";
      });
      for (const method of editor.method.list(INTEGRATION_ID)) {
        if (method.type === "key") editor.method.remove(INTEGRATION_ID, method);
      }
      editor.method.update({
        integrationID: INTEGRATION_ID,
        method: { id: METHOD_ID, type: "oauth", label: "Sign in with OpenDesign" },
        label: (value) => textOf(value?.metadata?.email),
        authorize: () => startDeviceAuthorization(),
      });
    });
    await ctx.provider.transform((editor) => {
      const current = editor.get(PROVIDER_ID);
      if (!current) {
        editor.add({
          info: {
            id: PROVIDER_ID,
            name: "OpenDesign",
            integrationID: INTEGRATION_ID,
            activation: "enabled",
            package: PACKAGE,
            settings: { baseURL: RUNTIME_BASE_URL },
          },
          models: SEED_MODELS.map(seedModel),
        });
        return;
      }
      editor.update(PROVIDER_ID, (provider) => {
        provider.activation = "enabled";
        provider.integrationID = INTEGRATION_ID;
        if (!provider.name || provider.name === provider.id) provider.name = "OpenDesign";
        if (!provider.package) provider.package = PACKAGE;
        if (!provider.settings || !provider.settings.baseURL) {
          provider.settings = { ...provider.settings, baseURL: RUNTIME_BASE_URL };
        }
      });
      const existingModels = editor.get(PROVIDER_ID)?.models;
      for (const item of SEED_MODELS) {
        if (existingModels?.has?.(item.id)) continue;
        const defaults = seedModel(item);
        editor.models.update(PROVIDER_ID, item.id, (model) => {
          model.modelID = defaults.modelID;
          model.name = defaults.name;
          model.capabilities = defaults.capabilities;
          model.limit = defaults.limit;
        });
      }
    });
  },
};
`;

const PLUGIN_PACKAGE_JSON = `${JSON.stringify({
  name: PLUGIN_ID,
  version: '0.0.0',
  private: true,
  type: 'module',
  exports: { '.': './index.js' },
}, null, 2)}\n`;

export interface OpenDesignPluginDependencies {
  fsPromises: Pick<typeof import('node:fs/promises'), 'mkdir' | 'writeFile'>;
  path: Pick<typeof import('node:path'), 'join'>;
  instanceDir: string;
}

export const materializeOpenDesignPlugin = async ({ fsPromises, path, instanceDir }: OpenDesignPluginDependencies) => {
  const pluginDirectory = path.join(instanceDir, 'opendesign', PLUGIN_ID);
  await fsPromises.mkdir(pluginDirectory, { recursive: true });
  await fsPromises.writeFile(path.join(pluginDirectory, 'package.json'), PLUGIN_PACKAGE_JSON, { mode: 0o600 });
  await fsPromises.writeFile(path.join(pluginDirectory, 'index.js'), PLUGIN_SOURCE, { mode: 0o600 });
  return pluginDirectory;
};

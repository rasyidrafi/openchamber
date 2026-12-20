const PLUGIN_ID = 'openchamber-opendesign';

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

const positiveInt = (value) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : undefined);

const modelInfo = (item) => {
  const id = textOf(item?.id);
  if (!id) return null;
  const context = positiveInt(item?.limit?.context) ?? positiveInt(item?.context_length) ?? positiveInt(item?.context_window) ?? positiveInt(item?.contextWindow) ?? positiveInt(item?.max_input_tokens) ?? positiveInt(item?.max_model_len);
  const output = positiveInt(item?.limit?.output) ?? positiveInt(item?.max_output_tokens) ?? positiveInt(item?.max_completion_tokens) ?? positiveInt(item?.maxOutputTokens);
  const inputModalities = Array.isArray(item?.capabilities?.input) ? item.capabilities.input : Array.isArray(item?.modalities?.input) ? item.modalities.input : Array.isArray(item?.input_modalities) ? item.input_modalities : undefined;
  const outputModalities = Array.isArray(item?.capabilities?.output) ? item.capabilities.output : Array.isArray(item?.modalities?.output) ? item.modalities.output : Array.isArray(item?.output_modalities) ? item.output_modalities : undefined;
  const tools = typeof item?.capabilities?.tools === "boolean" ? item.capabilities.tools : typeof item?.supports_tool_call === "boolean" ? item.supports_tool_call : typeof item?.tool_call === "boolean" ? item.tool_call : true;
  const firstText = (values) => (Array.isArray(values) ? values.find((value) => typeof value === "string" && value.trim()) : undefined);
  return {
    id,
    modelID: id,
    providerID: PROVIDER_ID,
    name: textOf(item?.name) || textOf(item?.display_name) || textOf(item?.displayName) || id,
    capabilities: {
      tools,
      input: [firstText(inputModalities) || "text", ...(firstText(inputModalities) === "image" || inputModalities?.includes?.("image") ? ["image"] : [])],
      output: [firstText(outputModalities) || "text"],
    },
    variants: [],
    time: { released: 0 },
    cost: [],
    status: "active",
    enabled: true,
    limit: { context: context ?? output ?? 0, output: output ?? context ?? 0 },
  };
};

const runtimeKey = (credential) => {
  if (!credential || typeof credential !== "object") return undefined;
  if (credential.type === "key") return textOf(credential.key);
  if (credential.type === "oauth") return textOf(credential.access);
  return undefined;
};

const fetchModels = async (apiKey, baseURL) => {
  if (!apiKey) return [];
  const urlBase = (textOf(baseURL) || RUNTIME_BASE_URL).replace(/\\/+$/, "");
  const answer = await requestJson(urlBase + "/models", {
    method: "GET",
    headers: { authorization: \`Bearer \${apiKey}\` },
  });
  if (!answer.ok) return [];
  const rows = Array.isArray(answer.body?.data) ? answer.body.data : Array.isArray(answer.body?.models) ? answer.body.models : Array.isArray(answer.body) ? answer.body : [];
  const byId = new Map();
  for (const row of rows) {
    const model = modelInfo(row);
    if (model && !byId.has(model.id)) byId.set(model.id, model);
  }
  return [...byId.values()];
};

const loadModels = async (ctx) => {
  try {
    const connection = await ctx.integration.connection.active(INTEGRATION_ID).catch(() => undefined);
    if (!connection) return { connection: undefined, models: [] };
    const credential = await ctx.integration.connection.resolve(connection).catch(() => undefined);
    const apiKey = runtimeKey(credential);
    if (!apiKey) return { connection, models: [] };
    const models = await fetchModels(apiKey, RUNTIME_BASE_URL).catch(() => []);
    return { connection, models };
  } catch {
    return { connection: undefined, models: [] };
  }
};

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
    const state = { connection: undefined, models: [], loaded: false };
    const refresh = async () => {
      const next = await loadModels(ctx);
      const changed = next.connection?.id !== state.connection?.id
        || JSON.stringify(next.models.map((model) => model.id)) !== JSON.stringify(state.models.map((model) => model.id));
      state.connection = next.connection;
      state.models = next.models;
      state.loaded = true;
      if (changed) await ctx.provider.reload().catch(() => {});
      return next;
    };
    await ctx.provider.transform((editor) => {
      const current = editor.get(PROVIDER_ID);
      const info = current?.provider ?? {
        id: PROVIDER_ID,
        name: "OpenDesign",
        integrationID: INTEGRATION_ID,
        activation: "auto",
        package: PACKAGE,
        settings: { baseURL: RUNTIME_BASE_URL },
      };
      if (!current) {
        editor.add({
          info: {
            id: PROVIDER_ID,
            name: info.name || "OpenDesign",
            integrationID: INTEGRATION_ID,
            activation: "auto",
            package: PACKAGE,
            settings: { baseURL: RUNTIME_BASE_URL },
          },
          models: state.models,
          sourceConnection: state.connection,
        });
        return;
      }
      editor.update(PROVIDER_ID, (provider) => {
        provider.activation = "auto";
        provider.integrationID = INTEGRATION_ID;
        if (!provider.name || provider.name === provider.id) provider.name = "OpenDesign";
        if (!provider.package) provider.package = PACKAGE;
        if (!provider.settings || !provider.settings.baseURL) {
          provider.settings = { ...provider.settings, baseURL: RUNTIME_BASE_URL };
        }
      });
      if (state.models.length > 0) {
        const existing = new Set(editor.get(PROVIDER_ID)?.models?.keys() ?? []);
        for (const item of state.models) {
          if (existing.has(item.id)) continue;
          editor.models.update(PROVIDER_ID, item.id, (model) => {
            model.modelID = item.modelID;
            model.name = item.name;
            model.capabilities = item.capabilities;
            model.limit = item.limit;
          });
        }
      }
    });
    if (ctx.event?.subscribe) {
      (async () => {
        try {
          for await (const event of ctx.event.subscribe({ types: ["credential.updated", "credential.switched", "integration.updated"] })) {
            if (event?.type === "integration.updated") continue;
            if (event?.data?.integrationID && event.data.integrationID !== INTEGRATION_ID) continue;
            await refresh();
          }
        } catch {}
      })();
    }
    await refresh();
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

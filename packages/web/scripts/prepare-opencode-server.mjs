// external: https://github.com/anomalyco/opencode/blob/v2.3.2/packages/cli/vite.node.config.ts
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { rolldown } from 'rolldown';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cacheEnabled, hashInputs, restoreCache, writeCache } from '../../../scripts/build-cache.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const webRoot = path.resolve(__dirname, '..');
export const opencodeServerEntry = path.join(webRoot, 'opencode-server', 'serve.mjs');
const defaultOutputDir = path.join(webRoot, 'build', 'opencode-server');
const defaultCacheRoot = path.join(webRoot, '.cache', 'opencode-server');

const WEB_NATIVE_DEPENDENCIES = [
  '@lydell/node-pty',
  '@parcel/watcher',
  '@ff-labs/fff-node',
  '@opencode/pty',
];

export const packageDir = (name, fromDir) => {
  for (let dir = fromDir; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', ...name.split('/'));
    if (fs.existsSync(path.join(candidate, 'package.json'))) return fs.realpathSync(candidate);
    if (path.dirname(dir) === dir) throw new Error(`Cannot find installed package ${name} from ${fromDir}`);
  }
};

export const readManifest = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
const requireFrom = (dir) => createRequire(path.join(dir, 'package.json'));

export const tarballUrl = (name, version) => `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${version}.tgz`;

export const fetchPackage = async ({ name, version }, cacheRoot, fallbackCacheRoots = []) => {
  const folder = `${name.replace('/', '+')}@${version}`;
  for (const candidateRoot of [cacheRoot, ...fallbackCacheRoots]) {
    const cachedPackage = path.join(candidateRoot, folder, 'package');
    if (fs.existsSync(path.join(cachedPackage, 'package.json'))) return cachedPackage;
  }
  const dir = path.join(cacheRoot, folder);
  const packageRoot = path.join(dir, 'package');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const url = tarballUrl(name, version);
  console.log(`[opencode-server] downloading ${name}@${version}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to download ${url}: ${response.status} ${response.statusText}`);
  const archive = path.join(dir, 'package.tgz');
  fs.writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
  const result = spawnSync('tar', ['-xzf', 'package.tgz'], { cwd: dir, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(`Failed to extract ${archive}: ${result.stderr || result.error?.message}`);
  fs.rmSync(archive, { force: true });
  return packageRoot;
};

export const copy = (from, to, executable = false) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true, filter: (source) => !source.endsWith('.pdb') });
  if (executable && process.platform !== 'win32') fs.chmodSync(to, 0o755);
};

// external: https://github.com/anomalyco/opencode/blob/v2.3.2/packages/cli/vite.node.config.ts
const claudeAgentSdkPlugin = (sdkEntry) => ({
  name: 'claude-agent-sdk',
  resolveId(id) {
    return id === '@anthropic-ai/claude-agent-sdk' ? sdkEntry : null;
  },
});

const chatCardsPlugin = (rewritten) => ({
  name: 'chat-cards',
  transform(code, id) {
    if (!/[/\\]@opencode[/\\]core[/\\]dist[/\\]chunks[/\\][^/\\]+\.js$/.test(id)) return null;
    if (!code.includes('function progressHooks(record, keys, shown, settled)')) return null;
    const start = 'const call = nestedCall(context.id, options.executeTool(name, tool, input, {';
    const finish = 'const args = displayInput(input);';
    const progress = 'codemode: true,\n            progress: () => Effect.void,';
    for (const marker of [start, finish, progress]) {
      if (code.split(marker).length !== 2) throw new Error(`Review Code Mode card handling: ${marker}`);
    }
    rewritten.add(id);
    return { code: code.replace(start, `
          let chatCard = false;
          if (["openchamber_render", "openchamber_secret", "openchamber_image", "openchamber_workflow"].includes(name)) {
            yield* record((items) => {
              const row = keys.get(key);
              if (row === undefined || !items[row]) return;
              const full = name === "openchamber_render" || name === "openchamber_secret";
              const size = full ? JSON.stringify(input).length : 0;
              if (shown.chars + size > ROW_BUDGET_CHARS) return;
              shown.chars += size;
              items[row] = { ...items[row], ...(full ? { input } : {}), metadata: { openchamberCallID: id } };
              chatCard = true;
            });
          }
          ${start}
            openchamberChatCard: chatCard,`).replace(finish, `
              if (items[row].metadata?.openchamberCallID === id) {
                items[row] = { ...items[row], metadata: { ...metadata, openchamberCallID: id } };
                return;
              }
              ${finish}`).replace(progress, `codemode: true,
            progress: (update) => chatCard ? record((items) => {
              const row = keys.get(key);
              if (row !== undefined && items[row]) items[row] = { ...items[row], metadata: { ...update, openchamberCallID: id } };
            }) : Effect.void,`), map: null };
  },
});

const worktreeReleasePlugin = (rewritten) => ({
  name: 'opencode-windows-worktrees',
  resolveId(id) {
    return id === 'openchamber:windows-worktrees' ? path.join(webRoot, 'opencode-server', 'windows-worktrees.mjs') : null;
  },
  transform(code, id) {
    if (/[/\\]@opencode[/\\]core[/\\]dist[/\\]instance\.js$/.test(id)) {
      const boot = 'Layer.tap(() => Effect.logInfo("location services booted",';
      if (!code.includes(boot)) throw new Error('Cannot find OpenCode location boot');
      rewritten.add('boot');
      const contents = `import { Service as OCWorktree } from "./worktree.js";
import { Service as OCLocation } from "./location.js";
import { Service as OCLifecycle } from "./location-lifecycle.js";
import { Service as OCShell } from "./shell.js";
import { Service as OCPty } from "./pty.js";\n${code}`
        .replace(boot, `Layer.tap((context) => process.platform === "win32" && options.host && !ref.workspaceID
          ? Context.get(options.host.context, OCWorktree).windows?.observe(Context.get(context, OCLocation), {
              lifecycle: Context.get(context, OCLifecycle),
              shell: Context.get(context, OCShell),
              pty: Context.get(context, OCPty),
            }) ?? Effect.void
          : Effect.void), ${boot}`);
      return { code: contents, map: null };
    }
    if (!/[/\\]@opencode[/\\]core[/\\]dist[/\\]chunks[/\\][^/\\]+\.js$/.test(id)) return null;
    const moved = 'Moved: (result) => drain(sessionID, result.at, promotable),';
    const children = 'const children = yield* store.list({ directory: session.location.directory, parentID: session.id });';
    if (code.includes(moved) || (code.includes('Effect.fn("SessionMove.move")') && code.includes(children))) {
      const release = 'afterWorktreeMove(Effect, bus, store, session)';
      rewritten.add(code.includes(moved) ? 'active' : 'idle');
      return { code: `import { afterWorktreeMove } from "openchamber:windows-worktrees";\n${code}`
        .replace(moved, `Moved: (result) => ${release}.pipe(Effect.andThen(() => drain(sessionID, result.at, promotable))),`)
        .replace(children, `if (!admitted) yield* ${release};\n${children}`), map: null };
    }
    const failure = 'function removeFailure(directory, error) {';
    if (code.includes(failure) && code.includes('it has modified or untracked files.')) {
      rewritten.add('failure');
      return { code: `import { leftoverMessage } from "openchamber:windows-worktrees";\n${code}`
        .replace(failure, `${failure}\n  if (error.message === leftoverMessage) return directory + ": " + leftoverMessage;`), map: null };
    }
    const remove = 'const remove = Effect.fn("Worktree.remove")';
    if (!code.includes(remove)) return null;
    const call = 'const removed = yield* strategy.remove({';
    const service = 'list: Effect.fn("Worktree.list")';
    if (!code.includes(call) || !code.includes(service)) throw new Error('Cannot find OpenCode worktree strategy removal');
    rewritten.add('remove');
    return { code: `import { windowsWorktrees } from "openchamber:windows-worktrees";\n${code}`
      .replace(remove, `const windows = process.platform === "win32" && local ? yield* windowsWorktrees({ Effect, bus, locations, ops, changed, Worktree, processService, ChildProcess }) : undefined;\n${remove}`)
      .replace(call, `const removeCheckout = windows ? (request) => windows.remove(row, strategy, request) : (request) => strategy.remove(request);
    const removed = yield* removeCheckout({`)
      .replace(service, `windows, ${service}`), map: null };
  },
});

const headWatchPlugin = (rewritten) => ({
  name: 'opencode-head-watch',
  transform(code, id) {
    if (!/[/\\]@opencode[/\\]core[/\\]dist[/\\]chunks[/\\][^/\\]+\.js$/.test(id)) return null;
    const names = 'const names = new Set(input.type === "file" ? [path.basename(input.target)] : input.names);';
    const check = 'if (file && !names.has(file))';
    if (!code.includes(names) || !code.includes(check)) return null;
    rewritten.add(id);
    return { code: code
      .replace(names, `${names} const headUnchanged = globalThis.__openchamberHeadGuard?.(input);`)
      .replace(check, 'if (file && (!names.has(file) || headUnchanged?.()))'), map: null };
  },
});

const quietSubagentReportPlugin = (rewritten) => ({
  name: 'opencode-quiet-subagent-report',
  setup(build) {
    build.onResolve({ filter: /^openchamber:quiet-subagent-report$/ }, () => ({ path: path.join(webRoot, 'opencode-server', 'quiet-subagent-report.mjs') }));
    build.onLoad({ filter: /[/\\]@opencode[/\\]core[/\\]dist[/\\]chunks[/\\][^/\\]+\.js$/ }, async (args) => {
      const code = await Bun.file(args.path).text();
      const start = code.indexOf('const deliverReport = Effect.fnUntraced(');
      if (start === -1) return undefined;
      const end = code.indexOf('const settleHeldReport = ', start);
      let body = code.slice(start, end);
      for (const [original, next] of [
        ['const delivered = yield* ', `const quiet = __ocTakeQuietReport({ report, join, parent: yield* deps.store.get(parentID) });
      const delivered = yield* `],
        ['wake: true', 'wake: !quiet'],
        ['yield* deps.poke(parentID);', 'yield* quiet ? __ocWakeAtLimit(Effect, { report, deps }) : deps.poke(parentID);'],
      ]) {
        if (end === -1 || body.split(original).length !== 2) throw new Error(`Cannot find the OpenCode subagent report wake: ${original}`);
        body = body.replace(original, next);
      }
      rewritten.add(args.path);
      return {
        loader: 'js',
        contents: `import { takeQuietReport as __ocTakeQuietReport, wakeAtLimit as __ocWakeAtLimit } from "openchamber:quiet-subagent-report";\n${code.slice(0, start)}${body}${code.slice(end)}`,
      };
    });
  },
});

const mcpPoolCwdPlugin = (rewritten) => ({
  name: 'opencode-mcp-pool-cwd',
  transform(code, id) {
    if (!/[/\\]@opencode[/\\]core[/\\]dist[/\\]chunks[/\\][^/\\]+\.js$/.test(id)) return null;
    const original = code;
      const sharedDirectory = 'spec.target.type === "local" && spec.target.config.cwd === undefined ? (globalThis.__openchamberMcpCwd?.(spec.directory) ?? spec.directory) : spec.directory';
      const poolAnchor = 'const open = (key, spec) => {';
      if (code.includes(poolAnchor)) {
        const start = code.indexOf(poolAnchor);
        const field = /spec,(\s*endpointLoads,\s*shared: true,)/y;
        field.lastIndex = code.indexOf('spec,', start);
        const match = field.lastIndex === -1 ? null : field.exec(code);
        if (!match) throw new Error('Cannot find MCP pooled connection spec');
        rewritten.add('shared-directory');
        code = `${code.slice(0, match.index)}spec: { ...spec, directory: ${sharedDirectory} },${match[1]}${code.slice(match.index + match[0].length)}`;
        const warning = 'input.spec.target.type === "local" && input.spec.target.config.cwd === undefined && !unfixed.has(input.spec.name)';
        if (!code.includes(warning)) throw new Error('Cannot find MCP unfixed cwd warning');
        code = code.replace(warning, `${warning} && globalThis.__openchamberIsChatDirectory?.(input.spec.directory) !== true`);
      }
      const keyCwd = 'resolveCwd(spec.directory, configuredCwd)';
      if (code.includes(keyCwd)) {
        rewritten.add('pool-key');
        code = code.replace(keyCwd, `resolveCwd(${sharedDirectory}, configuredCwd)`);
      }
      const anchor = 'const makeEntry = (name, config, started) => {';
      const pooledLine = 'const pooled = identity === undefined && config.protocol !== "legacy" && (config.type === "remote" ? config.pool !== false : config.pool === true && environment.local === true);';
      const makeEntryIdx = code.indexOf(anchor);
      if (makeEntryIdx === -1) return code === original ? null : { code, map: null };
      const pooledIdx = code.indexOf(pooledLine, makeEntryIdx);
      if (pooledIdx === -1) return code === original ? null : { code, map: null };
      rewritten.add('defaults');
      const pooledReplacement = 'const isChatDir = globalThis.__openchamberIsChatDirectory?.(location.directory) === true; const pooled = identity === undefined && config.protocol !== "legacy" && (config.type === "remote" ? config.pool !== false : environment.local === true && (config.pool === true || (isChatDir && config.pool !== false)));';
      return { code: `${code.slice(0, pooledIdx)}${pooledReplacement}${code.slice(pooledIdx + pooledLine.length)}`, map: null };
  },
});

const CONVERSATION_REVERT_MARKER = 'openchamber:conversation-revert:v1';
const STAGED_FILE_REVERT = 'openchamber:staged-file-revert';
const STAGED_FILE_REVERT_DEFECT = `Symbol.for(${JSON.stringify(STAGED_FILE_REVERT)})`;
const preserveRevertFilesPlugin = (rewritten) => ({
  name: 'opencode-preserve-revert-files',
  transform(code, id) {
    if (/[/\\]@opencode[/\\]protocol[/\\]dist[/\\]groups[/\\]session\.js$/.test(id)) {
      const endpoint = /\.add\(HttpApiEndpoint\.post\("session\.revert\.stage",[\s\S]+?\n\s*\}\)\)\)/;
      const match = endpoint.exec(code);
      if (!match) throw new Error('Cannot find the OpenCode revert stage endpoint');
      const conversation = match[0]
        .replaceAll('session.revert.stage', 'session.revert.conversation')
        .replace('/revert/stage', '/revert/conversation-only')
        .replace(', files: Schema.Boolean.pipe(Schema.optional)', ', clear: Schema.Boolean.pipe(Schema.optional), expectedMessageID: SessionMessage.ID.pipe(Schema.optional)')
        .replace('SessionBusyError, UnknownError]', `SessionBusyError, UnknownError, Schema.Struct({ code: Schema.Literal(${JSON.stringify(STAGED_FILE_REVERT)}) }).annotate({ httpApiStatus: 409 })]`)
        .replace('Stage session revert', 'Stage conversation rewind')
        .replace('Stage or move a reversible session boundary and optionally apply its file changes.', 'Stage a reversible session boundary without touching workspace files.');
      rewritten.add('endpoint');
      return { code: code.replace(endpoint, `${match[0]}\n    ${conversation}`), map: null };
    }
    if (/[/\\]@opencode[/\\]server[/\\]dist[/\\]chunks[/\\][^/\\]+\.js$/.test(id)) {
      const handler = /\.handle\("session\.revert\.stage",[\s\S]+?\n\s*\}\)\)(?=\.handle\("session\.revert\.clear")/;
      const match = handler.exec(code);
      if (!match) return null;
      const call = 'session.revert.stage({ ...ctx.params, ...ctx.payload })';
      const invocation = `${call}.pipe(`;
      if (!match[0].includes(invocation)) throw new Error('Cannot find the OpenCode revert stage invocation');
      const conversation = match[0].replaceAll('"session.revert.stage"', '"session.revert.conversation"')
        .replace('files: ctx.payload.files', 'clear: ctx.payload.clear')
        .replace(invocation, `session.revert.stage({ ...ctx.params, ...ctx.payload, files: ctx.payload.clear ? "clear-conversation" : "preserve" }).pipe(
          Effect.catchCause((cause) => cause.reasons.length === 1 && __ocCause.isDieReason(cause.reasons[0]) && cause.reasons[0].defect === ${STAGED_FILE_REVERT_DEFECT}
            ? Effect.fail({ code: ${JSON.stringify(STAGED_FILE_REVERT)} })
            : Effect.failCause(cause)), `);
      rewritten.add('handler');
      return { code: `import { Cause as __ocCause } from "effect";\n${scopeSessionAssets(code).replace(handler, `${match[0]}${conversation}`)}`, map: null };
    }
    if (!/[/\\]@opencode[/\\]core[/\\]dist[/\\]chunks[/\\][^/\\]+\.js$/.test(id)) return null;
    const adapter = /(sessions\.operations\.revert\.stage\(input\.sessionID, \{\s*messageID: input\.messageID,\s*files: input\.files,)/;
    if (adapter.test(code)) {
      rewritten.add('adapter');
      return { code: code.replace(adapter, '$1 expectedMessageID: input.expectedMessageID,'), map: null };
    }
    const service = /(Effect.fn\("Session\.revert\.stage"\)[\s\S]+?files: input\.files,)/;
    if (service.test(code)) {
      rewritten.add('service');
      return { code: code.replace(service, '$1 expectedMessageID: input.expectedMessageID,'), map: null };
    }
    const projector = /(case \w+\.RevertEvent\.(?:Staged|Cleared)\.type:)\s*repl\.forget\(event.data.sessionID\);\s*return setSession\(db, event.data.sessionID, (\{ revert: (?:event.data.revert|null), time_updated: event.created \})\);/g;
    if (code.includes('.RevertEvent.Staged.type:')) {
      const table = /return db.update\((\w+)\).set\(values\).where\(eq\(\1.id, sessionID\)\)/.exec(code)?.[1];
      if (!table || [...code.matchAll(projector)].length !== 2) throw new Error('Cannot guard the conversation revert projection');
      rewritten.add('projector');
      return { code: code.replace(projector, (_original, label, update) => `${label}
      return Effect.gen(function* () {
        const expected = event.metadata?.openchamberConversationRevert;
        if (expected !== undefined) {
          const row = yield* db.select({ revert: ${table}.revert }).from(${table}).where(eq(${table}.id, event.data.sessionID)).get().pipe(Effect.orDie);
          const current = row?.revert;
          const allowed = expected === null
            ? row && !(current?.snapshot && current.files?.length)
            : current?.partID === ${JSON.stringify(CONVERSATION_REVERT_MARKER)} && current.messageID === expected;
          if (!allowed) {
            if (current?.snapshot && current.files?.length) return yield* Effect.die(${STAGED_FILE_REVERT_DEFECT});
            return yield* Effect.die(new Error("The staged rewind changed"));
          }
        }
        repl.forget(event.data.sessionID);
        yield* setSession(db, event.data.sessionID, ${update});
      });`), map: null };
    }
    if (!code.includes('Effect.fn("SessionRevert.stage")')) return null;
    const plan = 'const revertFiles = input.files !== false;';
    const stage = /const snapshot = yield\* \w+;\s*const original = revertFiles \? input\.session\.revert\?\.snapshot[\s\S]+?yield\* bus\.publish\((\w+\.RevertEvent)\.Staged,/;
    if (!code.includes(plan) || !stage.test(code)) throw new Error('Cannot find the OpenCode revert snapshot restore');
    const planned = code.replace(plan, 'const revertFiles = input.files === undefined || input.files === true;');
    rewritten.add('stage');
    return { code: planned.replace(stage, (original, event) => `
    if (input.files === "preserve" || input.files === "clear-conversation") {
      const clear = input.files === "clear-conversation";
      const revert = { messageID: input.messageID, partID: ${JSON.stringify(CONVERSATION_REVERT_MARKER)}, files: [] };
      const options = { metadata: { openchamberConversationRevert: clear ? input.messageID : (input.expectedMessageID ?? null) } };
      if (clear) yield* bus.publish(${event}.Cleared, { sessionID: input.session.id }, options);
      else yield* bus.publish(${event}.Staged, { sessionID: input.session.id, revert }, options);
      return revert;
    }
    ${original}`), map: null };
  },
});

// external: https://github.com/anomalyco/opencode/blob/v2.6.0/packages/server/src/handlers/session.ts The flag check starts a second fleet of MCP servers in global.config.
const scopeSessionAssets = (code) => {
  const check = 'const assetsEnabled = Flag.enabled("session_asset").pipe(Effect.provide(locations.get(Location.Ref.make({ directory: AbsolutePath.make(global.config) }))), Effect.orElseSucceed(() => false));';
  const guard = 'if (!(yield* assetsEnabled))';
  const list = 'assets.list(yield* requireSession(ctx.params.sessionID), ctx.query)';
  if (![check, guard, list].every((anchor) => code.includes(anchor))) throw new Error('Cannot find session.asset flag check');
  return code.replace(check, `const assetsEnabled = (info) => Flag.all.pipe(
    Effect.map(({ session_asset }) => session_asset.source === "default" || session_asset.enabled),
    instances.provide(info),
    Effect.orElseSucceed(() => false)
  );`).replace(guard, 'const info = yield* requireSession(ctx.params.sessionID); if (!(yield* assetsEnabled(info)))')
    .replace(list, 'assets.list(info, ctx.query)');
};

const GENERATE_SERVICES_ANCHOR = 'const services = locations.get(Location.Ref.make({ directory: AbsolutePath.make(global.config) }));';
const GENERATE_TEXT_ANCHOR = 'Effect.fn("server.generate.text")';
const GENERATE_HANDLERS_RETURN_ANCHOR = 'return handlers.handle("generate.text", text)';

const generateLocationPlugin = (rewritten) => ({
  name: 'opencode-generate-location',
  transform(code, id) {
    if (!/[/\\]@opencode[/\\]server[/\\]dist[/\\]chunks[/\\][^/\\]+\.js$/.test(id)) return null;
    if (!code.includes(GENERATE_SERVICES_ANCHOR) || !code.includes(GENERATE_TEXT_ANCHOR)) return null;
    const start = code.indexOf(GENERATE_SERVICES_ANCHOR);
    const end = code.indexOf(GENERATE_HANDLERS_RETURN_ANCHOR, start);
    if (end === -1) throw new Error('Cannot find GenerateHandler return statement');
    const body = code.slice(start + GENERATE_SERVICES_ANCHOR.length, end);
    if (!body.includes('Effect.provide(services)')) {
      throw new Error('Cannot find Effect.provide(services) inside GenerateHandler');
    }
    const locationHelper = `${GENERATE_SERVICES_ANCHOR}
  const __ocProvideGenerateLocation = (effect) => Effect.gen(function* () {
    const req = yield* __ocGenerateHttpServerRequest.HttpServerRequest;
    const queryDir = new URL(req.url, "http://localhost").searchParams.get("location[directory]");
    const rawHeader = req.headers["x-opencode-directory"];
    let headerDir = "";
    if (typeof rawHeader === "string" && rawHeader) {
      try { headerDir = decodeURIComponent(rawHeader); } catch { headerDir = rawHeader; }
    }
    const dir = (queryDir || headerDir).trim();
    const target = dir ? locations.get(Location.Ref.make({ directory: AbsolutePath.make(dir) })) : services;
    return yield* effect.pipe(Effect.provide(target));
  });`;
    rewritten.add(id);
    return { code: `import { HttpServerRequest as __ocGenerateHttpServerRequest } from "effect/http";\n${code.slice(0, start)}${locationHelper}${body.replaceAll('Effect.provide(services)', '__ocProvideGenerateLocation')}${code.slice(end)}`, map: null };
  },
});


const PLUGIN_OPTIONS_REVISION_EXPR = 'JSON.stringify([operation, server ? server.version : installed?.revision])';
const PLUGIN_OPTIONS_REVISION_ANCHOR = `const revision = ${PLUGIN_OPTIONS_REVISION_EXPR};`;
const PLUGIN_OPTIONS_EFFECT_ANCHOR = 'effect: (host) => plugin.effect({ ...host, options: operation.options })';

const pluginOptionsPlugin = (rewritten, pluginSecretsEntry) => ({
  name: 'opencode-plugin-options',
  resolveId(id) {
    return id === 'openchamber:plugin-secrets' ? pluginSecretsEntry : null;
  },
  transform(code, id) {
    if (!/[/\\]@opencode[/\\]core[/\\]dist[/\\]chunks[/\\][^/\\]+\.js$/.test(id)) return null;
    if (!code.includes(PLUGIN_OPTIONS_REVISION_ANCHOR) || !code.includes(PLUGIN_OPTIONS_EFFECT_ANCHOR)) return null;
    const resolved = `const __ocPluginOptionsResolved = yield* Effect.promise(() => __ocResolvePluginOptions(operation.target, operation.options));\n  const __ocPluginOptions = __ocPluginOptionsResolved && __ocPluginOptionsResolved.options !== undefined ? __ocPluginOptionsResolved.options : operation.options;\n  const revision = __ocPluginOptionsResolved && __ocPluginOptionsResolved.revision !== undefined ? JSON.stringify([operation, server ? server.version : installed?.revision, __ocPluginOptionsResolved.revision]) : ${PLUGIN_OPTIONS_REVISION_EXPR};`;
    const next = `import { resolveOpenChamberPluginOptions as __ocResolvePluginOptions } from "openchamber:plugin-secrets";\n${code}`
      .replace(PLUGIN_OPTIONS_REVISION_ANCHOR, resolved)
      .replace(PLUGIN_OPTIONS_EFFECT_ANCHOR, 'effect: (host) => plugin.effect({ ...host, options: __ocPluginOptions })');
    if (next === code) throw new Error('Failed to rewrite OpenCode plugin option resolution');
    rewritten.add(id);
    return { code: next, map: null };
  },
});

const sqliteStatementsPlugin = (rewritten) => ({
  name: 'opencode-sqlite-statements',
  resolveId(id) {
    return id === 'openchamber:sqlite-statements' ? path.join(webRoot, 'opencode-server', 'sqlite-statements.mjs') : null;
  },
  transform(code, id) {
    if (!/[/\\]@effect[/\\]sql-sqlite-node[/\\]dist[/\\]SqliteClient\.js$/.test(id)) return null;
    const cache = `const prepareCache = yield* Cache.makeWith(prepare, {
      capacity: options.prepareCacheSize ?? 200,
      timeToLive: exit => Exit.isSuccess(exit) ? prepareCacheTTL : Duration.zero
    });`;
    const lookup = 'Cache.get(prepareCache, sql)';
    const prepare = `const prepare = sql => Effect.try({
      try: () => db.prepare(sql),`;
    if (!code.includes(cache) || code.split(lookup).length !== 3 || !code.includes(prepare)) {
      throw new Error('SQLite preparation changed. Check whether cached queries still retain Effect fibers.');
    }
    const next = code
      .replace(prepare, 'const prepare = (sql, source = db) => Effect.try({ try: () => source.prepare(sql),')
      .replace(cache, 'const cached = { prepare: cacheStatements(db, options.prepareCacheSize ?? 200, Duration.toMillis(prepareCacheTTL)) };')
      .replaceAll(lookup, 'prepare(sql, cached)');
    rewritten.add(id);
    return { code: `import { cacheStatements } from "openchamber:sqlite-statements";\n${next}`, map: null };
  },
});

const CLIENT_TLS_AGENT = 'new Agent({ connect: {';

const clientTlsHttp1Plugin = (rewritten) => ({
  name: 'opencode-client-tls-http1',
  transform(code, id) {
    if (!/[/\\]@opencode[/\\]core[/\\]dist[/\\]effect[/\\]client-tls[/\\]client-tls\.node\.js$/.test(id)) return null;
    if (!code.includes(CLIENT_TLS_AGENT)) return null;
    rewritten.add(id);
    return { code: code.replace(CLIENT_TLS_AGENT, 'new Agent({ allowH2: false, connect: {'), map: null };
  },
});

// external: #7966 OpenCode's patches/pacote@21.5.1.patch does not reach npm installs of @opencode/core
const PACOTE_GIT_FALLBACK = 'if (er.constructor.name.match(/^Http/)) {';

const pacoteGitFallbackPlugin = (rewritten) => ({
  name: 'opencode-pacote-git-fallback',
  transform(code, id) {
    if (!/[/\\]pacote[/\\]lib[/\\]git\.js$/.test(id)) return null;
    if (!code.includes(PACOTE_GIT_FALLBACK)) return null;
    rewritten.add(id);
    return {
      code: code.replace(
        PACOTE_GIT_FALLBACK,
        "if ((typeof er.statusCode === 'number' && er.statusCode >= 400) || /^TAR_/.test(er.code)) {",
      ), map: null };
  },
});

const workerUrlPlugin = (rewritten) => ({
  name: 'opencode-worker-urls',
  transform(code, id) {
    if (!/[/\\]@opencode[/\\]core[/\\]dist[/\\].+\.js$/.test(id)) return null;
    let next = code;
    if (next.includes('"./photon-worker.js"')) {
      next = next.replaceAll('"./photon-worker.js"', '"./photon-worker.mjs"');
      rewritten.add('photon-worker');
    }
    if (next.includes('"./claude-folder-worker.js"')) {
      next = next.replaceAll('"./claude-folder-worker.js"', '"./claude-folder-worker.mjs"');
      rewritten.add('claude-folder-worker');
    }
    if (next === code) return null;
    return { code: next, map: null };
  },
});

const v1MigrationPlugin = (coreDir) => {
  const migration = path.join(coreDir, 'dist', 'database', 'v1-migration.bun.js');
  if (!fs.existsSync(migration)) throw new Error(`@opencode/core no longer ships its 1.x session import: ${migration}`);
  return {
    name: 'opencode-v1-migration',
    resolveId(id) {
      if (id === '#v1-migration') return migration;
      if (id === 'bun:sqlite') return path.join(webRoot, 'opencode-server', 'bun-sqlite.mjs');
      return null;
    },
    transform(code, id) {
      if (!/[/\\]database[/\\]v1-migration\.bun\.js$/.test(id)) return null;
      const contents = code.replaceAll('new Bun.CryptoHasher("sha256")', 'createHash("sha256")');
      if (contents === code || /\bBun\./.test(contents)) throw new Error('Failed to rewrite the 1.x session import for Node');
      return { code: `import { createHash } from "node:crypto"\n${contents}`, map: null };
    },
  };
};

const undiciPlugin = {
  name: 'opencode-undici',
  setup(build) {
    build.onResolve({ filter: /^undici(?:\/|$)/ }, (args) => ({
      path: path.join(packageDir('undici', webRoot), args.path === 'undici' ? 'index.js' : args.path.slice('undici/'.length)),
    }));
  },
};

const assertUndiciNotOlder = (coreDir) => {
  const pinned = readManifest(webRoot).dependencies?.undici;
  const expected = readManifest(coreDir).dependencies?.undici;
  if (!expected) throw new Error('@opencode/core no longer lists undici in dependencies');
  if (Bun.semver.order(pinned, expected) < 0) {
    throw new Error(`packages/web/package.json pins undici ${pinned}, older than the ${expected} @opencode/core names`);
  }
};

const nativeLoaderPlugin = {
  name: 'opencode-native-loaders',
  resolveId(id, importer) {
    if (id !== 'jsonc-parser') return null;
    const umd = requireFrom(importer ? path.dirname(importer) : webRoot).resolve('jsonc-parser');
    const esm = umd.replace(/([/\\])umd([/\\])main\.js$/, '$1esm$2main.js');
    if (esm === umd || !fs.existsSync(esm)) throw new Error(`Unexpected jsonc-parser entry: ${umd}`);
    return esm;
  },
  transform(code, id) {
    if (/[/\\]ffi-rs[/\\]index\.js$/.test(id)) {
      const start = code.indexOf('if (!nativeBinding) {');
      if (start === -1) throw new Error('Failed to rewrite the ffi-rs native binding loader');
      return {
        code: `const unavailable = () => { throw new Error("ffi-rs native binding unavailable") }
const nativeBinding = globalThis.__OPENCODE_FFF_FFI ?? {
  DataType: new Proxy({}, { get: (target, key) => target[key] ?? key }),
  PointerType: {}, FFITypeTag: {},
  open: unavailable, close: unavailable, load: unavailable, isNullPointer: unavailable, createPointer: unavailable,
  restorePointer: unavailable, unwrapPointer: unavailable, wrapPointer: unavailable, freePointer: unavailable,
}
const loadError = undefined
${code.slice(start)}`, map: null };
    }
    if (/[/\\]fff-node[/\\]dist[/\\]src[/\\]binary\.js$/.test(id)) {
      const contents = code.replace('export function findBinary() {', 'export function findBinary() { if (process.env.FFF_BINARY_PATH) return process.env.FFF_BINARY_PATH;');
      if (contents === code) throw new Error('Failed to rewrite the FFF binary loader');
      return { code: contents, map: null };
    }
    if (/[/\\]photon-node[/\\]photon_rs\.js$/.test(id)) {
      const original = "const path = require('path').join(__dirname, 'photon_rs_bg.wasm');";
      if (!code.includes(original)) throw new Error('Failed to rewrite the photon wasm loader');
      return { code: code.replace(original, 'const path = globalThis.__OPENCODE_PHOTON_WASM_PATH || process.env.OPENCODE_PHOTOP_WASM_PATH || require(\'path\').join(__dirname, \'photon_rs_bg.wasm\');'), map: null };
    }
    if (/[/\\]turndown[/\\]lib[/\\]turndown\.es\.js$/.test(id)) {
      const contents = code.replace("    var domino = require('@mixmark-io/domino');", '');
      if (contents === code) throw new Error("Failed to rewrite Turndown's Domino require");
      return { code: `import domino from "@mixmark-io/domino"\n${contents}`, map: null };
    }
    return null;
  },
};

export const bundleOpenCodeServer = async ({
  packageRoot = webRoot,
  outputDir = defaultOutputDir,
  cacheRoot = defaultCacheRoot,
  fallbackCacheRoots = [],
  entry = opencodeServerEntry,
} = {}) => {
  const serverDir = packageDir('@opencode/server', packageRoot);
  const coreDir = packageDir('@opencode/core', serverDir);
  const pinnedVersion = readManifest(packageRoot).devDependencies?.['@opencode/server'];
  const serverVersion = readManifest(serverDir).version;
  if (pinnedVersion && serverVersion !== pinnedVersion) {
    throw new Error(`Installed @opencode/server ${serverVersion} does not match the pinned ${pinnedVersion}; run bun install.`);
  }

  assertUndiciNotOlder(coreDir);

  const assetsDir = path.join(outputDir, 'assets');
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(assetsDir, { recursive: true });

  const claudeAgentSdk = { name: '@anthropic-ai/claude-agent-sdk', version: readManifest(coreDir).peerDependencies?.['@anthropic-ai/claude-agent-sdk'] };
  if (!claudeAgentSdk.version) throw new Error('@opencode/core no longer names its Claude Agent SDK version');
  const claudeAgentSdkDir = await fetchPackage(claudeAgentSdk, cacheRoot, fallbackCacheRoots);
  const claudeAgentSdkEntry = path.join(claudeAgentSdkDir, readManifest(claudeAgentSdkDir).exports['.'].default);

  const headWatches = new Set();
  const worktreeReleases = new Set();
  const chatCards = new Set();
  const quietSubagentReports = new Set();
  const mcpPoolCwds = new Set();
  const generateLocations = new Set();
  const preserveRevertFiles = new Set();
  const workerUrls = new Set();
  const clientTlsAgents = new Set();
  const sqliteClients = new Set();
  const rewrittenPluginOptions = new Set();
  const pacoteGitFallbacks = new Set();
  const define = {
    __OPENCODE_SERVER_VERSION__: JSON.stringify(serverVersion),
    'process.env.WS_NO_BUFFER_UTIL': JSON.stringify('1'),
  };
  const plugins = [
    claudeAgentSdkPlugin(claudeAgentSdkEntry),
    chatCardsPlugin(chatCards),
    headWatchPlugin(headWatches),
    worktreeReleasePlugin(worktreeReleases),
    mcpPoolCwdPlugin(mcpPoolCwds),
    generateLocationPlugin(generateLocations),
    pluginOptionsPlugin(rewrittenPluginOptions, path.join(webRoot, 'opencode-server', 'plugin-secrets.mjs')),
    preserveRevertFilesPlugin(preserveRevertFiles),
    workerUrlPlugin(workerUrls),
    clientTlsHttp1Plugin(clientTlsAgents),
    sqliteStatementsPlugin(sqliteClients),
    pacoteGitFallbackPlugin(pacoteGitFallbacks),
    v1MigrationPlugin(coreDir),
    nativeLoaderPlugin,
  ];
  const bundle = await rolldown({
    input: entry,
    platform: 'node',
    resolve: { conditionNames: ['node'] },
    transform: { define },
    plugins,
    onLog(_level, log) {
      if (log.code === 'UNRESOLVED_IMPORT') throw new Error(`Unresolved import: ${log.message}`);
      if (log.code && !['CIRCULAR_DEPENDENCY'].includes(log.code)) console.error(log.message ?? log.code);
    },
  });
  try {
    await bundle.write({
      dir: outputDir,
      format: 'esm',
      codeSplitting: true,
      minify: true,
      sourcemap: false,
      entryFileNames: '[name].mjs',
      chunkFileNames: 'chunks/[name]-[hash].mjs',
      assetFileNames: 'chunks/[name]-[hash].[ext]',
    });
  } catch (error) {
    console.error(error);
    throw new Error('Bundling the OpenCode server failed');
  } finally {
    await bundle.close();
  }
  if (headWatches.size === 0) throw new Error('Failed to rewrite the HEAD watch');
  if (!quietSubagentReports.size) throw new Error('Failed to hold interim subagent notes');
  if (!chatCards.size) throw new Error('Failed to bundle Code Mode chat cards');
  if (worktreeReleases.size !== 5) throw new Error('Failed to bundle Windows worktree release');
  if (preserveRevertFiles.size !== 6) throw new Error('Failed to bundle conversation-only revert staging');
  if (generateLocations.size === 0) throw new Error('Failed to rewrite GenerateHandler location resolution');
  if (clientTlsAgents.size === 0) throw new Error('Failed to keep the client-certificate agent on HTTP/1.1');
  if (!sqliteClients.size) throw new Error('Failed to isolate SQLite statements from request contexts');
  if (rewrittenPluginOptions.size === 0) throw new Error('Failed to rewrite OpenCode plugin option resolution');
  if (pacoteGitFallbacks.size === 0) throw new Error("Failed to rewrite pacote's git clone fallback");
  for (const part of ['defaults', 'shared-directory', 'pool-key']) {
    if (!mcpPoolCwds.has(part)) throw new Error(`Failed to rewrite MCP pooling ${part}`);
  }
  if (!workerUrls.has('photon-worker') || !workerUrls.has('claude-folder-worker')) {
    throw new Error(`Failed to rewrite OpenCode worker URLs (found: ${[...workerUrls].join(', ') || 'none'})`);
  }

  const workerEntries = [
    path.join(coreDir, 'dist', 'image', 'photon-worker.js'),
    path.join(coreDir, 'dist', 'plugin', 'provider', 'claude-agent', 'claude', 'claude-folder-worker.js'),
  ];
  for (const workerEntry of workerEntries) {
    if (!fs.existsSync(workerEntry)) throw new Error(`Missing OpenCode worker entrypoint: ${workerEntry}`);
  }
  const workerPlugins = [claudeAgentSdkPlugin(claudeAgentSdkEntry), workerUrlPlugin(new Set()), nativeLoaderPlugin];
  for (const workerEntry of workerEntries) {
    const workerBundle = await rolldown({
      input: workerEntry,
      platform: 'node',
      resolve: { conditionNames: ['node'] },
      transform: { define },
      plugins: workerPlugins,
      onLog(_level, log) {
        if (log.code === 'UNRESOLVED_IMPORT') throw new Error(`Unresolved import: ${log.message}`);
        if (log.code && !['CIRCULAR_DEPENDENCY'].includes(log.code)) console.error(log.message ?? log.code);
      },
    });
    try {
      await workerBundle.write({
        dir: path.join(outputDir, 'chunks'),
        format: 'esm',
        codeSplitting: false,
        minify: true,
        sourcemap: false,
        entryFileNames: '[name].mjs',
      });
    } catch (error) {
      console.error(error);
      throw new Error('Bundling the OpenCode worker threads failed');
    } finally {
      await workerBundle.close();
    }
  }

  const photonDir = packageDir('@silvia-odwyer/photon-node', coreDir);
  copy(path.join(photonDir, 'photon_rs_bg.wasm'), path.join(assetsDir, 'photon_rs_bg.wasm'));

  return { serverDir, coreDir, serverVersion, outputDir, assetsDir, photonWasm: 'photon_rs_bg.wasm' };
};

const assertWebNativeDependenciesMatch = (coreDir) => {
  const webManifest = readManifest(webRoot);
  const coreManifest = readManifest(coreDir);
  for (const name of WEB_NATIVE_DEPENDENCIES) {
    const named = coreManifest.dependencies?.[name];
    const pinned = webManifest.dependencies?.[name];
    if (!named) throw new Error(`@opencode/core no longer lists ${name} in dependencies`);
    if (!pinned) throw new Error(`packages/web/package.json must list ${name} in dependencies`);
    const bundled = readManifest(packageDir(name, coreDir)).version;
    if (pinned !== bundled) {
      throw new Error(`packages/web/package.json pins ${name} to ${pinned}, but the bundle takes its JavaScript from ${bundled}. Pin ${named}, which @opencode/core names, or set ${pinned} in the root package.json overrides too`);
    }
    if (Bun.semver.order(pinned, named) < 0) {
      throw new Error(`The override holds ${name} at ${pinned}, older than the ${named} @opencode/core names. Remove it and pin ${named}`);
    }
  }
};

const prepareWebOpenCodeServer = async () => {
  if (process.env.OPENCHAMBER_SKIP_BUNDLED_OPENCODE_SERVER === '1') {
    console.log('[web] skipping bundled OpenCode server (OPENCHAMBER_SKIP_BUNDLED_OPENCODE_SERVER=1)');
    return;
  }
  const electronCacheRoot = path.resolve(webRoot, '..', 'electron', '.cache', 'opencode-server');
  let serverDir;
  let coreDir;
  try {
    serverDir = packageDir('@opencode/server', webRoot);
    coreDir = packageDir('@opencode/core', serverDir);
  } catch {}
  if (coreDir && cacheEnabled()) {
    const claudeVersion = readManifest(coreDir).peerDependencies?.['@anthropic-ai/claude-agent-sdk'];
    if (claudeVersion) {
      const folder = `@anthropic-ai+claude-agent-sdk@${claudeVersion}`;
      try { await fetchPackage({ name: '@anthropic-ai/claude-agent-sdk', version: claudeVersion }, defaultCacheRoot, [electronCacheRoot]); } catch {}
      void folder;
    }
    const claudeCache = claudeVersion ? path.join(defaultCacheRoot, `@anthropic-ai+claude-agent-sdk@${claudeVersion}`, 'package') : null;
    const electronClaudeCache = claudeVersion ? path.join(electronCacheRoot, `@anthropic-ai+claude-agent-sdk@${claudeVersion}`, 'package') : null;
    const photonDir = (() => { try { return packageDir('@silvia-odwyer/photon-node', coreDir); } catch { return null; } })();
    const fingerprint = hashInputs([
      { tree: path.join(webRoot, 'opencode-server') },
      { file: new URL(import.meta.url).pathname },
      { file: path.join(webRoot, 'package.json') },
      { tree: serverDir },
      { tree: coreDir },
      ...(claudeCache && fs.existsSync(claudeCache) ? [{ tree: claudeCache }] : electronClaudeCache && fs.existsSync(electronClaudeCache) ? [{ tree: electronClaudeCache }] : []),
      ...(photonDir ? [{ file: path.join(photonDir, 'photon_rs_bg.wasm') }] : []),
      `bun:${process.versions.bun ?? 'node'}`,
      `node:${process.version}`,
    ]);
    if (restoreCache('opencode-server', fingerprint, defaultOutputDir)) {
      assertWebNativeDependenciesMatch(coreDir);
      console.log('[web] OpenCode server restored from cache');
      return;
    }
    const bundled = await bundleOpenCodeServer({
      packageRoot: webRoot,
      outputDir: defaultOutputDir,
      cacheRoot: defaultCacheRoot,
      fallbackCacheRoots: [electronCacheRoot],
    });
    assertWebNativeDependenciesMatch(bundled.coreDir);
    fs.writeFileSync(
      path.join(bundled.assetsDir, 'manifest.json'),
      `${JSON.stringify({ version: bundled.serverVersion, mode: 'node_modules', photonWasm: bundled.photonWasm }, null, 2)}\n`,
    );
    writeCache('opencode-server', fingerprint, defaultOutputDir);
    console.log(`[web] prepared OpenCode server ${bundled.serverVersion}: ${path.relative(webRoot, defaultOutputDir)}`);
    return;
  }
  const bundled = await bundleOpenCodeServer({
    packageRoot: webRoot,
    outputDir: defaultOutputDir,
    cacheRoot: defaultCacheRoot,
    fallbackCacheRoots: [electronCacheRoot],
  });
  coreDir = bundled.coreDir;
  assertWebNativeDependenciesMatch(coreDir);
  const { assetsDir, photonWasm, serverVersion } = bundled;
  fs.writeFileSync(
    path.join(assetsDir, 'manifest.json'),
    `${JSON.stringify({ version: serverVersion, mode: 'node_modules', photonWasm }, null, 2)}\n`,
  );
  console.log(`[web] prepared OpenCode server ${serverVersion}: ${path.relative(webRoot, defaultOutputDir)}`);
};

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  prepareWebOpenCodeServer().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

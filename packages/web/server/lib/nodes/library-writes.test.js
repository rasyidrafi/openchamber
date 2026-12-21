import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import express from 'express';
import { expect, it, vi } from 'vitest';
import { promptAdapter } from '@/lib/settings/library-bulk-prompts';
import { snippetAdapter } from '@/lib/settings/library-bulk-snippets';
import { scopedSkillFetch } from '@/lib/settings/library-bulk-skills';
import { configureRuntimeUrlResolver, getRuntimeUrlResolver, setRuntimeUrlResolver } from '@/lib/runtime-url';
import { registerMagicPromptRoutes } from '../magic-prompts/routes.js';
import { registerSkillRoutes } from '../opencode/skill-routes.js';
import * as skills from '../opencode/skills.js';
import { createProjectConfigRuntime } from '../projects/project-config.js';
import { createProjectDirectoryRuntime } from '../projects/project-directory-runtime.js';
import { createRegisteredCheckoutResolver } from '../projects/registered-checkout.js';
import { installSkillsFromRepository } from '../skills-catalog/install.js';
import { parseSkillRepoSource } from '../skills-catalog/source.js';
import { publishLocalCatalog } from '../skills-catalog/test-support/local-catalog.js';
import { registerSnippetBodyRoutes } from '../snippets/routes.js';
import { createNodeDispatcher } from './dispatcher.js';
import { createNoTransitGuard } from './no-transit.js';
import { nodeKeyOf, refuseNodeDirectory } from './paths.js';

const node = 'a1b2c3d4e5f6';
const token = `oc_client_${'a'.repeat(40)}`;
const payload = 'bundle/catalog-skill';
const header = '---\nname: fixture\ndescription: Kept\ncustom: metadata\n---\n';

async function write(root, file, content) {
  const target = path.join(root, file);
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  await fs.promises.writeFile(target, content);
}

const listen = (app) => new Promise((resolve) => {
  const server = app.listen(0, '127.0.0.1', () => resolve(server));
});
const close = (server) => new Promise((resolve) => {
  server.closeAllConnections();
  server.close(resolve);
});

function registerLibrary(app, { directory, id, data }, source) {
  const projects = [{ id, path: directory }];
  const readSettingsFromDisk = async () => ({ projects });
  const paths = createProjectDirectoryRuntime({
    fsPromises: fs.promises, path, normalizeDirectoryPath: (value) => value, sanitizeProjects: (value) => value,
    readSettingsFromDiskMigrated: readSettingsFromDisk, refuseDirectory: refuseNodeDirectory,
  });
  const resolveRegisteredCheckout = createRegisteredCheckoutResolver(paths.resolveOptionalProjectDirectory, async () => projects);
  app.use(express.json());
  registerMagicPromptRoutes(app, {
    fsPromises: fs.promises, path, openchamberDataDir: data, readSettingsFromDisk, sanitizeProjects: (value) => value,
    resolveRegisteredCheckout,
    projectConfigRuntime: createProjectConfigRuntime({ fsPromises: fs.promises, path, projectsDirPath: path.join(data, 'projects') }),
  });
  registerSnippetBodyRoutes(app, { resolveRegisteredCheckout });
  registerSkillRoutes(app, {
    ...paths, ...skills, fs, path, os, readSettingsFromDisk, resolveRegisteredCheckout,
    SKILL_DIR: path.join(data, 'skills'), installSkillsFromRepository, parseSkillRepoSource,
    getCuratedSkillsSources: () => [{ id: 'fixture-catalog', label: 'Fixture catalog', source }],
    sanitizeSkillCatalogs: () => [],
  });
}

it('routes all four Library writes to the paired checkout and preserves the hub and existing metadata', async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'oc-paired-library-'));
  const hub = { directory: path.join(root, 'hub checkout'), id: 'hub-project', data: path.join(root, 'hub data') };
  const peer = { directory: path.join(root, 'peer checkout'), id: 'peer-project', data: path.join(root, 'peer data') };
  const snippetFile = '.opencode/snippet/fixture.md';
  const skillFile = '.opencode/skills/fixture/SKILL.md';
  const catalogFile = '.opencode/skills/catalog-skill/SKILL.md';
  const promptFile = '.openchamber/project.json';
  const promptId = 'walkthrough.instructions';
  const globalFile = 'magic-prompts.json';
  const servers = [];
  const previousResolver = getRuntimeUrlResolver();
  vi.stubEnv('OPENCHAMBER_DATA_DIR', peer.data);
  vi.stubEnv('OPENCODE_CONFIG_DIR', path.join(root, 'unused-config'));
  try {
    const { source, commit } = publishLocalCatalog(root, { [`${payload}/SKILL.md`]: header + 'catalog instructions' });
    for (const host of [hub, peer]) {
      await write(host.directory, promptFile, JSON.stringify({ version: 1, magicPrompts: { [promptId]: host.id, other: 'preserved' } }));
      await write(host.directory, snippetFile, `---\naliases: [shortcut]\ncustom: keep\n---\n${host.id}`);
      await write(host.directory, skillFile, `${header}${host.id}`);
      await write(host.data, globalFile, JSON.stringify({ version: 1, overrides: { fixture: 'global' } }));
    }
    const unchangedFiles = [path.join(hub.data, globalFile), path.join(peer.data, globalFile), ...[promptFile, snippetFile, skillFile].map((file) => path.join(hub.directory, file))];
    const originals = await Promise.all(unchangedFiles.map((file) => fs.promises.readFile(file)));
    const peerApp = express();
    let acceptsInheritedPromptWrites = false;
    peerApp.use((req, res, next) => req.headers.authorization === `Bearer ${token}` ? next() : res.sendStatus(401));
    peerApp.use(createNoTransitGuard({ hubOfToken: async () => ({ hubServerId: 'fixture-hub' }) }).middleware);
    peerApp.put('/api/magic-prompts/:id/inherited-text', (_req, res, next) => acceptsInheritedPromptWrites ? next() : res.sendStatus(404));
    registerLibrary(peerApp, peer, source);
    const peerServer = await listen(peerApp);
    servers.push(peerServer);
    const dispatcher = createNodeDispatcher({
      nodes: {
        isKnown: async (id) => id === node, reachOf: () => 'online', capabilitiesOf: async () => ['node.hub.v1'],
        tokenOf: async () => token, want: () => {},
        requester: {
          hostFor: () => 'fixture.test', close: () => {},
          request: (id, { method, path, headers, body }) => new Promise((resolve, reject) => {
            expect(id).toBe(node);
            const request = http.request({ host: '127.0.0.1', port: peerServer.address().port, method, path, headers }, (response) => {
              resolve({ status: response.statusCode, headers: response.headers, body: response });
            });
            request.on('error', reject);
            if (body instanceof Readable) body.pipe(request);
            else request.end(body ?? undefined);
          }),
        },
      },
      sessions: { holderOf: () => null, confirmHolder: async () => null, findHolder: async () => null, isConflicting: () => false },
    });
    const hubApp = express();
    hubApp.use(dispatcher.middleware);
    registerLibrary(hubApp, hub, source);
    const hubServer = await listen(hubApp);
    servers.push(hubServer);
    configureRuntimeUrlResolver({ apiBaseUrl: `http://127.0.0.1:${hubServer.address().port}` });
    const target = { machine: node, label: 'Fixture', directory: nodeKeyOf(node, peer.directory), projectId: null };
    const send = async (route, method = 'GET', body, directory = peer.directory) => {
      const response = await fetch(`http://127.0.0.1:${hubServer.address().port}${route}`, {
        method, headers: { 'content-type': 'application/json', 'x-opencode-directory': encodeURIComponent(nodeKeyOf(node, directory)), 'x-opencode-directory-encoding': 'uri' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    const prompt = await promptAdapter.read(target, promptId);
    expect(prompt.text).toBe(peer.id);
    await promptAdapter.write(target, promptId, prompt.baseline, 'new prompt');
    expect(JSON.parse(await fs.promises.readFile(path.join(peer.directory, promptFile), 'utf8')).magicPrompts).toEqual({ [promptId]: 'new prompt', other: 'preserved' });

    const inheritedId = 'git.commit.generate.instructions';
    const readProjectPrompts = async () => JSON.parse(await fs.promises.readFile(path.join(peer.directory, promptFile), 'utf8')).magicPrompts;
    const stalePrompt = await promptAdapter.read(target, inheritedId);
    await write(peer.data, globalFile, JSON.stringify({ version: 1, overrides: { [inheritedId]: 'Updated environment text' } }));
    await expect(promptAdapter.write(target, inheritedId, stalePrompt.baseline, 'Draft')).rejects.toThrow('prompt_write_404');
    expect(await readProjectPrompts()).not.toHaveProperty(inheritedId);
    acceptsInheritedPromptWrites = true;
    await expect(promptAdapter.write(target, inheritedId, stalePrompt.baseline, 'Draft')).rejects.toThrow('prompt_write_409');
    expect(await readProjectPrompts()).not.toHaveProperty(inheritedId);
    const freshPrompt = await promptAdapter.read(target, inheritedId);
    expect(freshPrompt.text).toBe('Updated environment text');
    await promptAdapter.write(target, inheritedId, freshPrompt.baseline, 'Draft');
    expect((await readProjectPrompts())[inheritedId]).toBe('Draft');
    await fs.promises.writeFile(path.join(peer.data, globalFile), originals[1]);

    const snippetPath = '/api/config/snippets/fixture/body?scope=project';
    const snippet = await snippetAdapter.read(target, 'fixture');
    expect(snippet.text).toBe(peer.id);
    await snippetAdapter.write(target, 'fixture', snippet.baseline, 'new snippet');
    const latestSnippet = await send(snippetPath);
    expect(await send(`${snippetPath}&projectId=${hub.id}`)).toMatchObject({ status: 409 });
    expect(await send(snippetPath, 'GET', undefined, hub.directory)).toMatchObject({ status: 409 });

    const skillEdit = await scopedSkillFetch(target, '/api/config/skills/fixture/instructions', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      scope: 'project', targetPath: path.join(peer.directory, skillFile), expectedInstructions: peer.id, instructions: 'new skill',
    }) });
    expect(skillEdit).toMatchObject({ status: 200 });
    const install = await scopedSkillFetch(target, '/api/config/skills/catalog/install-pinned', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      source, sourceId: 'fixture-catalog', commit, scope: 'project', targetSource: 'opencode', selections: [{ skillDir: payload }],
    }) });
    expect(install.status).toBe(200);
    expect(await install.json()).toMatchObject({ installed: [{ skillName: 'catalog-skill', scope: 'project', commit }] });

    expect(await fs.promises.readFile(path.join(peer.directory, snippetFile), 'utf8')).toBe('---\naliases: [shortcut]\ncustom: keep\n---\nnew snippet');
    expect(await fs.promises.readFile(path.join(peer.directory, skillFile), 'utf8')).toBe(header + 'new skill');
    expect(await fs.promises.readFile(path.join(peer.directory, catalogFile), 'utf8')).toBe(header + 'catalog instructions');
    expect(await Promise.all(unchangedFiles.map((file) => fs.promises.readFile(file)))).toEqual(originals);
    await expect(fs.promises.access(path.join(hub.directory, catalogFile))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.promises.access(path.join(hub.data, 'skills-installed-sources.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await fs.promises.readFile(path.join(peer.data, 'skills-installed-sources.json'), 'utf8')).toContain(peer.directory);

    const unregistered = path.join(root, 'unregistered checkout');
    await write(unregistered, skillFile, header + 'unregistered instructions');
    const edits = [
      [`/api/magic-prompts/${promptId}/text?scope=project`, 'PUT', { text: 'wrong checkout', expectedText: 'new prompt', projectPath: peer.directory }],
      [snippetPath, 'PUT', { content: 'wrong checkout', expectedRevision: latestSnippet.body.revision }],
      ['/api/config/skills/fixture/instructions?', 'PATCH', { scope: 'project', targetPath: path.join(unregistered, skillFile), expectedInstructions: 'unregistered instructions', instructions: 'wrong checkout' }],
      ['/api/config/skills/catalog/install-pinned?', 'POST', { source, sourceId: 'fixture-catalog', commit, scope: 'project', targetSource: 'opencode', selections: [{ skillDir: payload }] }],
    ];
    for (const [route, method, body] of edits) {
      const withProject = (id) => `${route}${route.endsWith('?') ? '' : '&'}projectId=${id}`;
      expect(await send(withProject(peer.id), method, body, unregistered)).toMatchObject({ status: 409 });
      expect(await send(withProject(hub.id), method, body)).toMatchObject({ status: 409 });
      expect(await send(route, method, body, unregistered)).toMatchObject({ status: 409 });
    }
    expect(await send(`/api/magic-prompts/${promptId}/text?scope=project&projectId=${peer.id}&directory=${encodeURIComponent(nodeKeyOf(node, hub.directory))}`,
      'PUT', { text: 'conflicting selectors', expectedText: 'new prompt', projectPath: peer.directory })).toMatchObject({ status: 409 });
    expect(await fs.promises.readFile(path.join(unregistered, skillFile), 'utf8')).toBe(header + 'unregistered instructions');
    await expect(fs.promises.access(path.join(unregistered, catalogFile))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    setRuntimeUrlResolver(previousResolver);
    await Promise.all(servers.map(close));
    vi.unstubAllEnvs();
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

import { z } from 'zod';
import { createCatalogIdentityResolver, listGitIdentitiesForResponse, registerCatalogIdentityRoute, type CatalogIdentityDependencies } from './catalog-git-identities.js';
import { createSkillClientFactory, withSkillBody } from './skill-body.js';
import { createSkillListReader } from './skill-list-read.js';
import { waitForLocationPlugins } from './location-plugins.js';
import { buildAppliedResponse } from './config-mutation-response.js';
import { OPENCODE_CONFIG_DIR } from './config-files.js';
import { skillSwitchRequestSchema } from './config-v2.js';
import { setScopedSkillEnabled, setSkillEnabled } from './skill-switch.js';
import { buildSkillListResponse } from './external-skill-switches.js';
import { asNonEmptyString, isBoolean, isRecord, isString } from '../shared/guards.js';
import { isPortableRepoSource } from '../account-sync/adapters/library-source.js';
import { appendInstalledSources, readInstalledSources, removeInstalledSources } from '../skills-catalog/installed-sources.js';
import { getSkillDirAt, serializeSkillWrite, updateExactSkillField } from './skills.js';
import { readExactSkillSupportingFile, type SkillFieldChange } from './skill-instructions.js';
import { catalogInstallation, checkedInstallationId, validSkillFolder } from './catalog-installation.js';
import { retainedSkillSources } from './skill-deletion.js';
import { listMcpConfigs } from './mcp.js';
import type { Application, Request, RequestHandler } from '../shared/http-contracts.js';
import type { JsonValue } from '../shared/json-values.js';
import type { createProjectDirectoryRuntime } from '../projects/project-directory-runtime.js';
import type { getCacheKey, scanWithCache } from '../skills-catalog/cache.js';
import type { CuratedSkillsSource, getCuratedSkillsSources } from '../skills-catalog/curated-sources.js';
import type { CatalogGitOptions } from '../skills-catalog/git.js';
import type { fetchGitHubRepoMetas } from '../skills-catalog/github-meta.js';
import type { installSkillsFromRepository } from '../skills-catalog/install.js';
import { namesCheckout, type ResolveRegisteredCheckout } from '../projects/registered-checkout.js';
import { installedSkillDigest } from '../skills-catalog/installed-skill-files.js';
import type { scanSkillsRepository } from '../skills-catalog/scan.js';
import type { SKILL_SCOPE } from './config-files.js';
import type { createOpenCodeLifecycleRuntime } from './lifecycle.js';
import type { readSkillSupportingFile, writeSkillSupportingFile, deleteSkillSupportingFile } from './skill-files.js';
import type { ListedSkill, createSkill, deleteSkill, discoverSkills, getSkillSources, isManagedSkillPath, mergeDiscoveredSkills, renameSkill, updateSkill } from './skills.js';

type Directory = string | null;
type CatalogSettings = { skillCatalogs?: unknown };
type SkillSource = ListedSkill['source'];
interface SkillParams { name: string }
interface SkillFileParams extends SkillParams { filePath: string | string[] }
interface CustomSource {
  id: string;
  label: string;
  description: string;
  source: string;
  defaultSubpath: string | undefined;
  gitIdentityId: string | undefined;
}
type CatalogSource = (CuratedSkillsSource & { gitIdentityId?: undefined }) | (CustomSource & { excludedSkills?: undefined });
const catalogBody = z.object({
  commit: z.json().optional(),
  source: z.json().optional(),
  subpath: z.json().optional(),
  sourceId: z.json().optional(),
  gitIdentityId: z.json().optional(),
  scope: z.json().optional(),
  targetSource: z.json().optional(),
  selections: z.array(z.object({ skillDir: z.string() })).optional(),
  conflictPolicy: z.json().optional(),
  conflictDecisions: z.record(z.string(), z.json()).nullish(),
});
const catalogCommit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const routeExactDenyPath = z.object({ expectedDenyPath: z.string().optional(), validateOnly: z.boolean().optional() });
interface MutationFields { content?: JsonValue; scope?: JsonValue; source?: JsonValue; renameTo?: JsonValue; targetPath?: JsonValue }
interface WireSkill {
  id?: unknown;
  name?: unknown;
  path?: unknown;
  location?: unknown;
  description?: unknown;
  content?: unknown;
}
interface RepoMetaFields { stars?: unknown; repoUpdatedAt?: unknown }
interface SkillSettings { skillCatalogs?: unknown }
interface CustomCatalogSetting { id: string; label: string; source: string; subpath?: string; gitIdentityId?: string }
interface ErrorFields { code?: unknown; message?: unknown }
interface CachedScan {
  commit?: unknown;
  ok?: unknown;
  error?: unknown;
  items?: unknown;
}
interface CachedSkill { skillName?: unknown; skillDir?: unknown }
type SkillRouteOptions =
  & Pick<ReturnType<typeof createProjectDirectoryRuntime>, 'resolveProjectDirectory' | 'resolveOptionalProjectDirectory'>
  & Pick<CatalogGitOptions, 'credentialResolver'>
  & CatalogIdentityDependencies
  & {
    resolveRegisteredCheckout: ResolveRegisteredCheckout;
    fs: typeof import('node:fs');
    path: typeof import('node:path');
    os: Pick<typeof import('node:os'), 'homedir'>;
    refreshOpenCodeAfterConfigChange?: ReturnType<typeof createOpenCodeLifecycleRuntime>['refreshOpenCodeAfterConfigChange'];
    clientReloadDelayMs?: number;
    buildOpenCodeUrl: (path: string, prefix: string) => string;
    getOpenCodeAuthHeaders: () => Record<string, string>;
    getOpenCodePort: () => number | null | undefined;
    getManagedOpenCodeProcessEnv: ReturnType<typeof createOpenCodeLifecycleRuntime>['getManagedOpenCodeProcessEnv'];
    readSettingsFromDisk: () => Promise<SkillSettings>;
    updateCatalogSettings?: (mutate: (current: CatalogSettings) => CatalogSettings) => Promise<CatalogSettings>;
    sanitizeSkillCatalogs: (value: SkillSettings['skillCatalogs']) => CustomCatalogSetting[] | undefined;
    isUnsafeSkillRelativePath: (value: string) => boolean;
    getSkillSources: typeof getSkillSources;
    discoverSkills: typeof discoverSkills;
    mergeDiscoveredSkills: typeof mergeDiscoveredSkills;
    createSkill: typeof createSkill;
    updateSkill: typeof updateSkill;
    deleteSkill: typeof deleteSkill;
    renameSkill: typeof renameSkill;
    isManagedSkillPath: typeof isManagedSkillPath;
    readSkillSupportingFile: typeof readSkillSupportingFile;
    writeSkillSupportingFile: typeof writeSkillSupportingFile;
    deleteSkillSupportingFile: typeof deleteSkillSupportingFile;
    SKILL_SCOPE: typeof SKILL_SCOPE;
    SKILL_DIR: string;
    getCuratedSkillsSources: typeof getCuratedSkillsSources;
    getCacheKey: typeof getCacheKey;
    scanWithCache: typeof scanWithCache;
    scanSkillsRepository: typeof scanSkillsRepository;
    installSkillsFromRepository: typeof installSkillsFromRepository;
    fetchGitHubRepoMetas: typeof fetchGitHubRepoMetas;
  };

const hasMutationFields = (value: unknown): value is MutationFields => value != null;
const hasErrorFields = (value: unknown): value is ErrorFields => value != null;
const hasScanFields = (value: unknown): value is CachedScan => value != null;
const hasCachedSkillFields = (value: unknown): value is CachedSkill => value != null;
const hasKind = (value: unknown): value is { kind?: unknown } => value != null;
const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);
const isAccessError = (value: unknown): value is ErrorFields & { code: 'EACCES' | 'EPERM' } =>
  value !== null && typeof value === 'object' && hasErrorFields(value) && (value.code === 'EACCES' || value.code === 'EPERM');
const isNumber = (value: unknown): value is number => typeof value === 'number';
const isScope = (value: string | null): value is ListedSkill['scope'] => value === 'user' || value === 'project';
const isSource = (value: string | null): value is SkillSource => value === 'opencode' || value === 'claude' || value === 'agents';
const errorMessage = (cause: unknown) => {
  if (!hasErrorFields(cause)) throw new TypeError('Cannot read skill error message');
  return cause.message;
};

export const registerSkillRoutes = (app: Application, dependencies: SkillRouteOptions) => {
  const {
    fs,
    path,
    os,
    resolveProjectDirectory, resolveOptionalProjectDirectory,
    readSettingsFromDisk,
    sanitizeSkillCatalogs,
    isUnsafeSkillRelativePath,
    buildOpenCodeUrl,

    getOpenCodeAuthHeaders,
    getOpenCodePort,
    getManagedOpenCodeProcessEnv,
    getSkillSources,
    discoverSkills,
    mergeDiscoveredSkills,
    createSkill,
    updateSkill,
    deleteSkill,
    renameSkill,
    isManagedSkillPath,
    readSkillSupportingFile,
    writeSkillSupportingFile,
    deleteSkillSupportingFile,
    SKILL_SCOPE,
    SKILL_DIR,
    getCuratedSkillsSources,
    getCacheKey,
    scanWithCache,
    parseSkillRepoSource,
    scanSkillsRepository,
    installSkillsFromRepository,
    fetchGitHubRepoMetas,
    getProfiles,
    credentialResolver,
  } = dependencies;

  const resolveCatalogGitIdentity = createCatalogIdentityResolver(dependencies);

  const findWorktreeRootForSkills = (workingDirectory: Directory) => {
    if (!workingDirectory) return null;
    let current = path.resolve(workingDirectory);
    while (true) {
      if (fs.existsSync(path.join(current, '.git'))) {
        return current;
      }
      const parent = path.dirname(current);
      if (parent === current) {
        return null;
      }
      current = parent;
    }
  };

  const getSkillProjectAncestors = (workingDirectory: Directory) => {
    if (!workingDirectory) return [];
    const result = [];
    let current = path.resolve(workingDirectory);
    const stop = findWorktreeRootForSkills(workingDirectory) || current;
    while (true) {
      result.push(current);
      if (current === stop) break;
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    return result;
  };

  const isPathInside = (candidatePath: string, parentPath: string | null | undefined) => {
    if (!candidatePath || !parentPath) return false;
    const normalizedCandidate = path.resolve(candidatePath);
    const normalizedParent = path.resolve(parentPath);
    return normalizedCandidate === normalizedParent || normalizedCandidate.startsWith(`${normalizedParent}${path.sep}`);
  };

  const inferSkillScopeAndSourceFromPath = (skillPath: string, projectAncestors: string[]) => {
    const resolvedPath = path.resolve(skillPath);
    const home = os.homedir();
    const source: SkillSource = resolvedPath.includes(`${path.sep}.agents${path.sep}skills${path.sep}`)
      ? 'agents'
      : resolvedPath.includes(`${path.sep}.claude${path.sep}skills${path.sep}`)
        ? 'claude'
        : 'opencode';

    const isProjectScoped = projectAncestors.some((ancestor) => {
      const candidates = [
        path.join(ancestor, '.opencode'),
        path.join(ancestor, '.claude', 'skills'),
        path.join(ancestor, '.agents', 'skills'),
      ];
      return candidates.some((candidate) => isPathInside(resolvedPath, candidate));
    });

    if (isProjectScoped) {
      return { scope: SKILL_SCOPE.PROJECT, source };
    }

    const userRoots = [
      OPENCODE_CONFIG_DIR,
      path.join(home, '.opencode'),
      path.join(home, '.claude', 'skills'),
      path.join(home, '.agents', 'skills'),
      process.env.OPENCODE_CONFIG_DIR ? path.resolve(process.env.OPENCODE_CONFIG_DIR) : null,
    ].filter(Boolean);

    if (userRoots.some((root) => isPathInside(resolvedPath, root))) {
      return { scope: SKILL_SCOPE.USER, source };
    }

    return { scope: SKILL_SCOPE.USER, source };
  };

  const openCodeClient = createSkillClientFactory(getOpenCodeAuthHeaders, buildOpenCodeUrl);
  const readSkillList = createSkillListReader({ discoverSkills, mergeDiscoveredSkills, isManagedSkillPath });
  const fetchOpenCodeDiscoveredSkills = async (workingDirectory: Directory, req: Pick<Request, 'query'>) => {
    if (!getOpenCodePort()) {
      return null;
    }

    try {
      const response = await openCodeClient(workingDirectory).skill.list();
      const payload = response?.data;
      if (!Array.isArray(payload)) {
        return null;
      }

      const projectAncestors = getSkillProjectAncestors(workingDirectory);
      let globalMcpServers: Set<string> | undefined;
      return payload
        .map((item: WireSkill | null | undefined): ListedSkill | null => {
          const name = isString(item?.name) ? item.name.trim() : '';
          const rawLocation = isString(item?.path) ? item.path : (isString(item?.location) ? item.location : '');
          const location = rawLocation.startsWith('/builtin/') || rawLocation.startsWith('skill://') ? '<built-in>' : rawLocation;
          const description = isString(item?.description) ? item.description : '';
          const content = isString(item?.content) ? item.content : '';
          if (!name || !location) {
            return null;
          }
          if (location === '<built-in>') {
            const separator = name.indexOf(':');
            if (req.query.machineOnly === '1' && separator > 0) {
              if (!response.location?.directory) return null;
              globalMcpServers ??= new Set(listMcpConfigs(response.location.directory)
                .filter((server) => server.scope === 'user').map((server) => server.name.replace(/[/\\]/g, encodeURIComponent)));
              if (!globalMcpServers.has(name.slice(0, separator))) return null;
            }
            return {
              id: asNonEmptyString(item?.id) ?? name,
              name,
              path: location,
              scope: SKILL_SCOPE.USER,
              source: 'opencode',
              description,
              content,
            };
          }
          if (req.query.machineOnly === '1' && !isManagedSkillPath(location, null)) return null;
          const inferred = inferSkillScopeAndSourceFromPath(location, projectAncestors);
          const skill: ListedSkill = {
            name,
            path: location,
            scope: inferred.scope,
            source: inferred.source,
            description,
          };
          if (content) {
            skill.content = content;
          }
          return skill;
        })
        .filter((skill) => skill !== null);
    } catch (error) {
      console.error('Failed to list OpenCode skills:', error);
      return null;
    }
  };

  const resolveSkillsDirectory = async (req: Pick<Request, 'get' | 'query'>) => {
    const optional = await resolveOptionalProjectDirectory(req);
    if (optional.error || optional.directory || req.query?.machineOnly === '1') return optional;
    try {
      const fallback = await resolveProjectDirectory(req);
      return fallback.directory ? fallback : optional;
    } catch {
      return optional;
    }
  };

  app.get('/api/config/skills', async (req, res) => {
    try {
      const { directory, error } = await resolveSkillsDirectory(req);
      if (error) {
        return res.status(400).json({ error });
      }
      const scope = `${req.query.machineOnly === '1' ? 'machine' : 'project'}:${directory ?? ''}`;
      const list = await readSkillList(scope, directory, async () => {
        if (getOpenCodePort()) await waitForLocationPlugins(openCodeClient(directory)).catch(() => false);
        return fetchOpenCodeDiscoveredSkills(directory, req);
      });
      res.json(buildSkillListResponse(list.skills, getManagedOpenCodeProcessEnv(), !list.complete));
    } catch (error) {
      console.error('Failed to list skills:', error);
      res.status(500).json({ error: 'Failed to list skills' });
    }
  });

  app.put('/api/config/skill-switch', async (req, res) => {
    try {
      const parsed = skillSwitchRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'id must be a skill id, enabled a boolean and scope user or project' });
      }
      const { id, enabled, scope } = parsed.data;
      if (req.query.exact !== undefined) return res.sendStatus(400);
      const { directory, error } = await resolveSkillsDirectory(req);
      if (error || (scope === 'project' && !directory)) {
        return res.status(400).json({ error: error || 'A project skill needs a directory' });
      }
      res.json(setSkillEnabled({ id, enabled, scope, directory }));
    } catch (error) {
      console.error('Failed to switch skill:', error);
      res.status(500).json({ error: errorMessage(error) || 'Failed to switch skill' });
    }
  });

  app.put('/api/config/skill-switch/scoped', async (req, res) => {
    try {
      const parsed = skillSwitchRequestSchema.safeParse(req.body);
      const raw = routeExactDenyPath.safeParse(req.body);
      if (!parsed.success || !raw.success) return res.sendStatus(400);
      const { id, enabled, scope } = parsed.data;
      if (scope === 'user' && (namesCheckout(req) || req.query.machineOnly !== '1')) return res.sendStatus(409);
      const checkout = scope === 'project' ? await dependencies.resolveRegisteredCheckout(req) : null;
      if (scope === 'project' && !checkout) return res.sendStatus(409);
      const result = setScopedSkillEnabled({ id, enabled, scope, directory: checkout?.directory ?? null, ...raw.data });
      if (!result.changed.length) return res.sendStatus(409);
      return res.json(result);
    } catch (error) {
      console.error('Failed to switch scoped skill:', error);
      return res.sendStatus(500);
    }
  });

  const readCatalog = (scoped: boolean): RequestHandler => async (req, res) => {
    try {
      const { error } = await resolveOptionalProjectDirectory(req);
      if (error) {
        return res.status(400).json({ error });
      }

      const curatedSources = getCuratedSkillsSources();
      const settings = await readSettingsFromDisk();
      const customSourcesRaw = sanitizeSkillCatalogs(settings.skillCatalogs) || [];

      const customSources = customSourcesRaw.map((entry) => ({
        id: entry.id,
        label: entry.label,
        description: entry.source,
        source: entry.source,
        defaultSubpath: entry.subpath,
        gitIdentityId: entry.gitIdentityId,
      }));

      const sources: CatalogSource[] = [...curatedSources, ...customSources].filter((entry) => !scoped || isPortableRepoSource(entry.source));

      const githubRepos = sources
        .map((src) => parseSkillRepoSource(src.source))
        .flatMap((parsed) => parsed.ok && parsed.host === 'github.com' ? [parsed.normalizedRepo] : []);
      const repoMetas = await fetchGitHubRepoMetas(githubRepos);

      const sourcesForUi = sources.map(({ gitIdentityId: _gitIdentityId, excludedSkills: _excludedSkills, ...rest }) => {
        const parsed = parseSkillRepoSource(rest.source);
        const meta: RepoMetaFields = parsed.ok && parsed.host === 'github.com'
          ? repoMetas[parsed.normalizedRepo] || {}
          : {};
        return {
          ...rest,
          stars: isNumber(meta.stars) ? meta.stars : null,
          repoUpdatedAt: isString(meta.repoUpdatedAt) ? meta.repoUpdatedAt : null,
        };
      });

      const response = { ok: true, sources: sourcesForUi, itemsBySource: {} };
      if (scoped) Object.assign(response, { scopedWrites: !!dependencies.updateCatalogSettings });
      res.json(response);
    } catch (error) {
      console.error('Failed to load skills catalog:', error);
      res.status(500).json({ ok: false, error: { kind: 'unknown', message: errorMessage(error) || 'Failed to load catalog' } });
    }
  };
  app.get('/api/config/skills/catalog', readCatalog(false));
  app.get('/api/config/skills/catalog/scoped', readCatalog(true));

  registerCatalogIdentityRoute(app, getProfiles);

  app.get('/api/config/skills/catalog/source', async (req, res) => {
    try {
      const { directory, error } = await resolveSkillsDirectory(req);
      if (error) {
        return res.status(400).json({ ok: false, error: { kind: 'invalidSource', message: error } });
      }

      const sourceId = isString(req.query.sourceId) ? req.query.sourceId : null;
      if (!sourceId) {
        return res.status(400).json({ ok: false, error: { kind: 'invalidSource', message: 'Missing sourceId' } });
      }

      const refresh = String(req.query.refresh || '').toLowerCase() === 'true';

      const curatedSources = getCuratedSkillsSources();
      const settings = await readSettingsFromDisk();
      const customSourcesRaw = sanitizeSkillCatalogs(settings.skillCatalogs) || [];

      const customSources = customSourcesRaw.map((entry) => ({
        id: entry.id,
        label: entry.label,
        description: entry.source,
        source: entry.source,
        defaultSubpath: entry.subpath,
        gitIdentityId: entry.gitIdentityId,
      }));

      const sources: CatalogSource[] = [...curatedSources, ...customSources];
      const src = sources.find((entry) => entry.id === sourceId);

      if (!src) {
        return res.status(404).json({ ok: false, error: { kind: 'invalidSource', message: 'Unknown source' } });
      }
      if (req.query.scopedCatalog === '1' && !isPortableRepoSource(src.source)) {
        return res.status(400).json({ ok: false, error: { kind: 'invalidSource', message: 'Catalog source cannot be used across environments' } });
      }

      const scopedCatalog = req.query.scopedCatalog === '1';
      const destinationScope = scopedCatalog ? directory ? 'project' : 'user' : undefined;
      const primarySkills = (await fetchOpenCodeDiscoveredSkills(directory, req)) ?? [];
      const localSkills = await discoverSkills(directory);
      const resolvedDiscovered = destinationScope
        ? [...primarySkills, ...localSkills].filter((entry) => entry.scope === destinationScope)
        : mergeDiscoveredSkills(primarySkills, localSkills);
      const installedByName = new Set(resolvedDiscovered.map(({ name }) => name));

      const parsed = parseSkillRepoSource(src.source);
      if (!parsed.ok) {
        return res.status(400).json({ ok: false, error: parsed.error });
      }

      const effectiveSubpath = src.defaultSubpath || parsed.effectiveSubpath || null;
      const cacheKey = getCacheKey({
        normalizedRepo: parsed.cloneUrlHttps,
        ref: parsed.ref,
        subpath: effectiveSubpath || '',
        identityId: src.gitIdentityId || '',
      });
      const resolvedIdentity = await resolveCatalogGitIdentity(src.gitIdentityId, src.source);
      if (!resolvedIdentity.ok) {
        return res.status(401).json({
          ok: false,
          error: { ...resolvedIdentity.error, identities: listGitIdentitiesForResponse(getProfiles) },
        });
      }

      const scanResult = await scanWithCache(
        cacheKey,
        () => scanSkillsRepository({
          source: src.source,
          subpath: src.defaultSubpath,
          defaultSubpath: src.defaultSubpath,
          identity: resolvedIdentity.identity,
          credentialResolver,
        }),
        { refresh },
      );

      if (!hasScanFields(scanResult)) throw new TypeError('Cannot read catalog scan');
      if (!scanResult.ok) {
        if (hasKind(scanResult.error) && scanResult.error.kind === 'authRequired') {
          return res.status(401).json({
            ok: false,
            error: { ...scanResult.error, identities: listGitIdentitiesForResponse(getProfiles) },
          });
        }
        return res.status(500).json({ ok: false, error: scanResult.error });
      }

      const excludedSkills = new Set<unknown>(src.excludedSkills || []);
      const provenanceByName = readInstalledSources();
      const scannedItems = scanResult.items || [];
      if (!isList(scannedItems)) throw new TypeError('Catalog scan items must be an array');
      const items = scannedItems.filter((item): item is CachedSkill => {
        if (!hasCachedSkillFields(item)) throw new TypeError('Cannot read catalog skill');
        return !excludedSkills.has(item.skillName);
      }).map((item) => {
        const skillName = isString(item.skillName) ? item.skillName : undefined;
        const installed = skillName && isString(item.skillDir) ? catalogInstallation(provenanceByName.get(skillName), skillName, src.id, item.skillDir, directory, installedByName.has(skillName), parsed, destinationScope) : { isInstalled: false };
        let contentDigest: string | undefined;
        const installedScope = installed.scope ?? null;
        const installedSource = installed.source ?? null;
        if (scopedCatalog && skillName && installed.installationId && isScope(installedScope) && isSource(installedSource)) {
          const folder = getSkillDirAt({ scope: installedScope, source: installedSource }, skillName, directory);
          try { if (folder) contentDigest = installedSkillDigest(folder); } catch { contentDigest = undefined; }
        }
        return {
          sourceId: src.id,
          ...item,
          gitIdentityId: src.gitIdentityId,
          installed: { ...installed, contentDigest },
        };
      });

      return res.json({ ok: true, items, commit: catalogCommit.safeParse(scanResult.commit).data });
    } catch (error) {
      console.error('Failed to load catalog source:', error);
      return res.status(500).json({
        ok: false,
        error: { kind: 'unknown', message: errorMessage(error) || 'Failed to load catalog source' },
      });
    }
  });

  app.delete('/api/config/skills/catalog/source', async (req, res) => {
    if (!dependencies.updateCatalogSettings) return res.sendStatus(501);
    if (namesCheckout(req)) return res.sendStatus(400);
    const expected = z.object({ id: z.string().startsWith('custom:'), label: z.string(), source: z.string(), subpath: z.string().optional() }).safeParse(req.body);
    if (!expected.success || !isPortableRepoSource(expected.data.source)) return res.sendStatus(400);
    const { id, label, source, subpath } = expected.data;
    try {
      let changed = false;
      await dependencies.updateCatalogSettings((current) => {
        const entries = current.skillCatalogs;
        if (!Array.isArray(entries)) return current;
        const matches = entries.filter((entry) => isRecord(entry) && entry.id === id);
        const match = matches[0];
        if (matches.length !== 1 || !isRecord(match) || match.label !== label || match.source !== source || match.subpath !== subpath) return current;
        changed = true;
        return { ...current, skillCatalogs: entries.filter((entry) => entry !== match) };
      });
      return res.sendStatus(changed ? 204 : 409);
    } catch {
      return res.sendStatus(500);
    }
  });

  app.post('/api/config/skills/scan', async (req, res) => {
    try {
      const parsed = catalogBody.pick({ source: true, subpath: true, gitIdentityId: true }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ ok: false, error: { kind: 'invalidSource', message: 'Invalid skill catalog request' } });
      const { source, subpath, gitIdentityId } = parsed.data;
      const resolvedIdentity = await resolveCatalogGitIdentity(gitIdentityId, source);
      if (!resolvedIdentity.ok) {
        return res.status(401).json({
          ok: false,
          error: { ...resolvedIdentity.error, identities: listGitIdentitiesForResponse(getProfiles) },
        });
      }

      const result = await scanSkillsRepository({
        source: isString(source) ? source : undefined,
        subpath,
        identity: resolvedIdentity.identity,
        credentialResolver,
      });

      if (!result.ok) {
        if (result.error?.kind === 'authRequired') {
          return res.status(401).json({
            ok: false,
            error: {
              ...result.error,
              identities: listGitIdentitiesForResponse(getProfiles),
            },
          });
        }

        return res.status(400).json({ ok: false, error: result.error });
      }

      res.json({ ok: true, items: result.items, commit: result.commit });
    } catch (error) {
      console.error('Failed to scan skills repository:', error);
      res.status(500).json({ ok: false, error: { kind: 'unknown', message: errorMessage(error) || 'Failed to scan repository' } });
    }
  });

  const installFromCatalog = (pinned: boolean, requireCatalogMatch = false): RequestHandler => async (req, res) => {
    try {
      const parsed = catalogBody.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ ok: false, error: { kind: 'invalidSource', message: 'Invalid skill install request' } });
      const {
        commit: requestedCommit,
        source,
        subpath,
        sourceId,
        gitIdentityId,
        scope,
        targetSource,
        selections,
        conflictPolicy,
        conflictDecisions,
      } = parsed.data;

      const commit = pinned ? catalogCommit.safeParse(requestedCommit).data : undefined;
      if (pinned && (!commit || !isString(source) || !isPortableRepoSource(source) || (scope !== 'user' && scope !== 'project')
        || (targetSource !== 'opencode' && targetSource !== 'agents')
        || (conflictPolicy !== undefined && conflictPolicy !== 'skipAll') || conflictDecisions !== undefined)) {
        return res.status(400).json({ ok: false, error: { kind: 'invalidSource', message: 'Pinned installs require a credential-free source, a commit, and an explicit destination without overwrite decisions' } });
      }

      let workingDirectory = null;
      if (pinned && scope === 'user' && namesCheckout(req)) {
        return res.status(409).json({ ok: false, error: { kind: 'projectChanged', message: 'A user install cannot name a project checkout' } });
      }
      if (scope === 'project') {
        const resolved = pinned ? await dependencies.resolveRegisteredCheckout(req) : await resolveOptionalProjectDirectory(req);
        if (pinned && !resolved) return res.status(409).json({ ok: false, error: { kind: 'projectChanged', message: 'The selected project checkout is unavailable' } });
        if (!resolved?.directory) {
          return res.status(400).json({
            ok: false,
            error: { kind: 'invalidSource', message: (resolved && 'error' in resolved ? resolved.error : null) || 'Project installs require a directory parameter' },
          });
        }
        workingDirectory = resolved.directory;
      }

      if (pinned && requireCatalogMatch) {
        const settings = await readSettingsFromDisk();
        const candidates = [
          ...getCuratedSkillsSources().map((entry) => ({ ...entry, gitIdentityId: undefined })),
          ...(sanitizeSkillCatalogs(settings.skillCatalogs) ?? []).map((entry) => ({ ...entry, defaultSubpath: entry.subpath })),
        ].filter((entry) => entry.id === sourceId || entry.source === source && entry.defaultSubpath === subpath);
        const match = candidates[0];
        if (candidates.length !== 1 || !match || match.id !== sourceId || match.source !== source || match.defaultSubpath !== subpath || match.gitIdentityId !== gitIdentityId) {
          return res.status(409).json({ ok: false, error: { kind: 'invalidSource', message: 'The selected catalog changed. Refresh the catalog.' } });
        }
      }

      const resolvedIdentity = await resolveCatalogGitIdentity(gitIdentityId, source);
      if (!resolvedIdentity.ok) {
        return res.status(401).json({
          ok: false,
          error: { ...resolvedIdentity.error, identities: listGitIdentitiesForResponse(getProfiles) },
        });
      }

      const result = await serializeSkillWrite(() => installSkillsFromRepository({
        source,
        subpath,
        identity: resolvedIdentity.identity,
        credentialResolver,
        scope,
        targetSource,
        workingDirectory,
        userSkillDir: SKILL_DIR,
        selections,
        conflictPolicy: pinned ? 'skipAll' : conflictPolicy,
        conflictDecisions,
        commit,
        recordInstall: (entry) => appendInstalledSources([{
          ...entry, directory: workingDirectory ?? undefined, sourceId: asNonEmptyString(sourceId) ?? 'direct', sourceRef: source,
        }]),
      }));

      if (!result.ok) {
        if (result.error?.kind === 'conflicts') {
          return res.status(409).json({ ok: false, error: result.error });
        }

        if (result.error?.kind === 'authRequired') {
          return res.status(401).json({
            ok: false,
            error: {
              ...result.error,
              identities: listGitIdentitiesForResponse(getProfiles),
            },
          });
        }

        return res.status(400).json({ ok: false, error: result.error });
      }

      const installed = result.installed || [];
      const skipped = result.skipped || [];
      const installedAny = installed.length > 0;

      res.json({
        ok: true,
        installed,
        skipped,
        ...(installedAny
          ? buildAppliedResponse('Skills installed successfully.')
          : {
            requiresReload: false,
            message: 'No skills were installed',
          }),
      });
    } catch (error) {
      console.error('Failed to install skills:', error);
      res.status(500).json({ ok: false, error: { kind: 'unknown', message: errorMessage(error) || 'Failed to install skills' } });
    }
  };
  app.post('/api/config/skills/install', installFromCatalog(false));
  app.post('/api/config/skills/install-pinned', installFromCatalog(true));
  app.post('/api/config/skills/catalog/install-pinned', installFromCatalog(true, true));

  app.get<unknown, SkillParams>('/api/config/skills/:name', async (req, res) => {
    try {
      const skillName = req.params.name;
      const { directory, error } = await resolveSkillsDirectory(req);
      if (error) {
        return res.status(400).json({ error });
      }
      const discoveredSkill = await withSkillBody(((await fetchOpenCodeDiscoveredSkills(directory, req)) ?? [])
        .find((skill) => skill.name === skillName) || null, openCodeClient(directory));
      const sources = await getSkillSources(skillName, directory, discoveredSkill);

      res.json({
        name: skillName,
        sources: sources,
        scope: sources.md.scope,
        source: sources.md.source,
        exists: sources.md.exists
      });
    } catch (error) {
      console.error('Failed to get skill sources:', error);
      res.status(500).json({ error: 'Failed to get skill configuration metadata' });
    }
  });

  app.get<unknown, SkillFileParams>('/api/config/skills/:name/files/*filePath', async (req, res) => {
    try {
      const skillName = req.params.name;
      const targetPath = isString(req.query.targetPath) ? req.query.targetPath : undefined;
      const filePath = targetPath === undefined ? decodeURIComponent(String(req.params.filePath))
        : Array.isArray(req.params.filePath) ? req.params.filePath.join('/') : req.params.filePath;
      if (isUnsafeSkillRelativePath(filePath)) {
        return res.status(400).json({ error: 'Invalid file path' });
      }
      const { directory, error } = await resolveSkillsDirectory(req);
      if (error) {
        return res.status(400).json({ error });
      }

      const discoveredSkill = ((await fetchOpenCodeDiscoveredSkills(directory, req)) ?? [])
        .find((skill) => skill.name === skillName) || null;
      const sources = await getSkillSources(skillName, directory, discoveredSkill);
      if (!sources.md.exists || !sources.md.dir) {
        return res.status(404).json({ error: 'Skill not found' });
      }
      if (targetPath !== undefined && sources.md.path !== targetPath) return res.sendStatus(409);

      const content = targetPath !== undefined
        ? readExactSkillSupportingFile(targetPath, filePath)
        : readSkillSupportingFile(sources.md.dir, filePath);
      if (content === null) {
        return res.status(404).json({ error: 'File not found' });
      }

      res.json({ path: filePath, content });
    } catch (error) {
      if (isAccessError(error)) {
        return res.status(403).json({ error: 'Access to file denied' });
      }
      console.error('Failed to read skill file:', error);
      res.status(500).json({ error: 'Failed to read skill file' });
    }
  });

  app.post<unknown, SkillParams>('/api/config/skills/:name', async (req, res) => {
    try {
      const skillName = req.params.name;
      if (!hasMutationFields(req.body)) throw new TypeError('Cannot read skill fields');
      const { scope, source: skillSource, ...config } = req.body;
      const { directory, error } = await resolveSkillsDirectory(req);
      if (error || (scope === SKILL_SCOPE.PROJECT && !directory)) {
        return res.status(400).json({ error: error || 'Project skill creation requires a directory' });
      }

      console.log('[Server] Creating skill:', skillName);
      console.log('[Server] Scope:', scope, 'Working directory:', directory);

      await createSkill(skillName, { ...config, source: skillSource }, directory, scope);
      res.json(buildAppliedResponse(
        `Skill ${skillName} created successfully.`,
      ));
    } catch (error) {
      console.error('Failed to create skill:', error);
      res.status(500).json({ error: errorMessage(error) || 'Failed to create skill' });
    }
  });

  app.patch<unknown, SkillParams>('/api/config/skills/:name/instructions', async (req, res) => {
    const body = req.body;
    if (!isRecord(body) || !isString(body.targetPath)
      || (body.scope !== 'user' && body.scope !== 'project')) {
      return res.status(400).json({ error: 'An exact skill installation is required' });
    }
    const change: SkillFieldChange | null = body.field === 'description' && isString(body.expected) && isString(body.value) && body.value.trim()
      ? { field: 'description', expected: body.expected, value: body.value }
      : body.field === 'supporting' && isString(body.path) && isString(body.expected) && isString(body.value) && !body.value.includes('\0')
        ? { field: 'supporting', path: body.path, expected: body.expected, value: body.value }
      : body.field === 'manual' && isBoolean(body.expected) && isBoolean(body.value)
        ? { field: 'manual', expected: body.expected, value: body.value }
        : body.field === undefined && isString(body.expectedInstructions) && isString(body.instructions)
          ? { field: 'instructions', expected: body.expectedInstructions, value: body.instructions }
          : null;
    if (!change) return res.status(400).json({ error: 'A skill field and its current value are required' });
    try {
      if (body.scope === 'user' && namesCheckout(req)) {
        return res.status(409).json({ error: 'A user skill edit cannot name a project checkout', code: 'project_changed' });
      }
      const directory = body.scope === 'project' ? await dependencies.resolveRegisteredCheckout(req) : null;
      if (body.scope === 'project' && !directory) {
        return res.status(409).json({ error: 'The selected project checkout is unavailable', code: 'project_changed' });
      }
      if (!await updateExactSkillField(req.params.name, body.targetPath, directory?.directory ?? null, change)) {
        return res.status(409).json({ error: 'The selected skill installation is unavailable or its field has changed' });
      }
      return res.json(buildAppliedResponse(`Skill ${req.params.name} updated successfully.`));
    } catch {
      return res.status(500).json({ error: 'Failed to update skill instructions' });
    }
  });

  app.patch<unknown, SkillParams>('/api/config/skills/:name', async (req, res) => {
    try {
      const skillName = req.params.name;
      const updates = req.body;
      const { directory, error } = await resolveSkillsDirectory(req);
      if (error) {
        return res.status(400).json({ error });
      }

      if (hasMutationFields(updates) && isString(updates.renameTo)) {
        const newName = updates.renameTo.trim();
        console.log(`[Server] Renaming skill: ${skillName} -> ${newName}`);
        console.log('[Server] Working directory:', directory);
        await renameSkill(skillName, newName, directory);
        return res.json({
          ...buildAppliedResponse(`Skill renamed to ${newName} successfully.`),
          name: newName,
        });
      }

      console.log(`[Server] Updating skill: ${skillName}`);
      console.log('[Server] Working directory:', directory);

      await updateSkill(skillName, updates, directory, hasMutationFields(updates) ? updates.targetPath : undefined);
      res.json(buildAppliedResponse(
        `Skill ${skillName} updated successfully.`,
      ));
    } catch (error) {
      console.error('[Server] Failed to update skill:', error);
      res.status(500).json({ error: errorMessage(error) || 'Failed to update skill' });
    }
  });

  app.put<unknown, SkillFileParams>('/api/config/skills/:name/files/*filePath', async (req, res) => {
    try {
      const skillName = req.params.name;
      const filePath = decodeURIComponent(String(req.params.filePath));
      if (isUnsafeSkillRelativePath(filePath)) {
        return res.status(400).json({ error: 'Invalid file path' });
      }
      if (!hasMutationFields(req.body)) throw new TypeError('Cannot read skill file content');
      const { content } = req.body;
      const { directory, error } = await resolveSkillsDirectory(req);
      if (error) {
        return res.status(400).json({ error });
      }

      const discoveredSkill = ((await fetchOpenCodeDiscoveredSkills(directory, req)) ?? [])
        .find((skill) => skill.name === skillName) || null;
      const sources = await getSkillSources(skillName, directory, discoveredSkill);
      if (!sources.md.exists || !sources.md.dir) {
        return res.status(404).json({ error: 'Skill not found' });
      }

      const skillDir = sources.md.dir;
      await serializeSkillWrite(async () => { writeSkillSupportingFile(skillDir, filePath, content || ''); });

      res.json({
        success: true,
        message: `File ${filePath} saved successfully`,
      });
    } catch (error) {
      if (isAccessError(error)) {
        return res.status(403).json({ error: 'Access to file denied' });
      }
      console.error('Failed to write skill file:', error);
      res.status(500).json({ error: errorMessage(error) || 'Failed to write skill file' });
    }
  });

  app.delete<unknown, SkillFileParams>('/api/config/skills/:name/files/*filePath', async (req, res) => {
    try {
      const skillName = req.params.name;
      const filePath = decodeURIComponent(String(req.params.filePath));
      if (isUnsafeSkillRelativePath(filePath)) {
        return res.status(400).json({ error: 'Invalid file path' });
      }
      const { directory, error } = await resolveSkillsDirectory(req);
      if (error) {
        return res.status(400).json({ error });
      }

      const discoveredSkill = ((await fetchOpenCodeDiscoveredSkills(directory, req)) ?? [])
        .find((skill) => skill.name === skillName) || null;
      const sources = await getSkillSources(skillName, directory, discoveredSkill);
      if (!sources.md.exists || !sources.md.dir) {
        return res.status(404).json({ error: 'Skill not found' });
      }

      const skillDir = sources.md.dir;
      await serializeSkillWrite(async () => { deleteSkillSupportingFile(skillDir, filePath); });

      res.json({
        success: true,
        message: `File ${filePath} deleted successfully`,
      });
    } catch (error) {
      if (isAccessError(error)) {
        return res.status(403).json({ error: 'Access to file denied' });
      }
      console.error('Failed to delete skill file:', error);
      res.status(500).json({ error: errorMessage(error) || 'Failed to delete skill file' });
    }
  });

  const deleteSkillAt = (exactCatalog: boolean): RequestHandler<unknown, SkillParams> => async (req, res) => {
    try {
      const skillName = req.params.name;
      if (!validSkillFolder(skillName)) {
        return res.status(400).json({ error: 'Invalid skill folder name' });
      }
      const checkout = exactCatalog && req.query.scope === 'project' ? await dependencies.resolveRegisteredCheckout(req) : null;
      const { directory, error } = exactCatalog
        ? req.query.scope === 'project'
          ? { directory: checkout?.directory ?? null, error: checkout ? null : 'The selected project checkout is unavailable' }
          : { directory: null, error: namesCheckout(req) ? 'A user uninstall cannot name a project checkout' : null }
        : await resolveSkillsDirectory(req);
      if (error) {
        return res.status(400).json({ error });
      }

      const scope = asNonEmptyString(req.query.scope);
      const source = asNonEmptyString(req.query.source);
      let location: Parameters<typeof deleteSkill>[2];
      const installationId = asNonEmptyString(req.query.installationId);
      const contentDigest = asNonEmptyString(req.query.contentDigest);
      if (exactCatalog && (!isScope(scope) || !isSource(source) || !installationId || installationId.startsWith('root:') || !contentDigest || !/^[0-9a-f]{64}$/.test(contentDigest))) {
        return res.status(400).json({ error: 'An exact catalog installation is required' });
      }
      if (scope || source || req.query.installationId !== undefined) {
        if (!isScope(scope) || !isSource(source) || (req.query.installationId !== undefined && !installationId)) {
          return res.status(400).json({ error: 'scope must be user or project and source opencode, claude or agents' });
        }
        location = { scope, source, installationId: installationId ?? undefined };
      }

      await serializeSkillWrite(async () => {
        const folder = location && getSkillDirAt(location, skillName, directory);
        const id = checkedInstallationId(folder, installationId?.startsWith('root:') ? null : installationId);
        if (exactCatalog && (!folder || installedSkillDigest(folder) !== contentDigest)) throw new Error('The installed skill changed. Refresh the catalog.');
        const keep = retainedSkillSources(location, id, directory);
        deleteSkill(skillName, directory, location, () => removeInstalledSources(skillName, undefined, keep));
      });
      res.json(buildAppliedResponse(
        `Skill ${skillName} deleted successfully.`,
      ));
    } catch (error) {
      console.error('Failed to delete skill:', error);
      res.status(500).json({ error: errorMessage(error) || 'Failed to delete skill' });
    }
  };
  app.delete<unknown, SkillParams>('/api/config/skills/:name', deleteSkillAt(false));
  app.delete<unknown, SkillParams>('/api/config/skills/catalog/installed/:name', deleteSkillAt(true));
};

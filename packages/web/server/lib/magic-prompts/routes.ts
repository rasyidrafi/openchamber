import type { promises as fsPromises } from 'node:fs';
import { z } from 'zod';
import { isRecord as isRecordValue } from '../shared/guards.js';
import { createMagicPromptOwnerResolver, createMagicPromptRuntime, createProjectMagicPromptRuntime } from './runtime.js';
import type { JsonValue, MagicPromptOwnerDependencies, MagicPromptProject, ProjectMagicPromptDependencies } from './runtime.js';
import { createMagicPromptService } from './service.js';
import type { MagicPromptHttpResponse, MagicPromptQueryValue, MagicPromptRequest } from './service.js';
import type { Request, Response, Router } from '../shared/http-contracts.js';
import { namesCheckout, type ResolveRegisteredCheckout } from '../projects/registered-checkout.js';

type HttpRequest = Request<unknown, { id: string }, Record<string, MagicPromptQueryValue | undefined>>;
type HttpResponse = Response<MagicPromptHttpResponse['body']>;
type RouteHandler = (req: HttpRequest, res: HttpResponse) => Promise<HttpResponse>;
type RouteApp = Pick<Router, 'get' | 'put' | 'delete'>;

type RouteDependencies = Omit<MagicPromptOwnerDependencies, 'realpath' | 'listProjects'> & ProjectMagicPromptDependencies & {
  runtime?: ReturnType<typeof createMagicPromptRuntime> | undefined;
  fsPromises: Pick<typeof fsPromises, 'mkdir' | 'readFile' | 'rename' | 'rm' | 'writeFile' | 'realpath'>;
  openchamberDataDir: string;
  readSettingsFromDisk: () => Promise<{ projects?: JsonValue } | null>;
  sanitizeProjects: (input: JsonValue | undefined) => MagicPromptProject[] | undefined;
  resolveRegisteredCheckout: ResolveRegisteredCheckout;
};

const valuesOf = (value: MagicPromptQueryValue | undefined) => (value === undefined ? [] : [value]);
const isRecord = (value: unknown): value is Record<string, unknown> => isRecordValue(value);
const hasText = (value: unknown): value is { text: string } =>
  value !== null && typeof value === 'object' && 'text' in value && typeof value.text === 'string';
const textConditionSchema = z.object({ expectedText: z.string().nullable(), projectPath: z.string().optional(), reset: z.literal(true).optional() });
const inheritedConditionSchema = z.object({ text: z.string(), expectedEffectiveText: z.string().nullable(), projectPath: z.string() }).strict();
const scopeConditionSchema = z.object({ expectedOverrides: z.record(z.string(), z.string()), projectPath: z.string().optional() });

const requestOf = (req: HttpRequest, method: MagicPromptRequest['method'], id: string | null): MagicPromptRequest => ({
  method,
  id,
  projectId: valuesOf(req.query?.projectId),
  scope: valuesOf(req.query?.scope),
  sessionDirectory: valuesOf(req.query?.sessionDirectory),
  text: hasText(req.body) ? req.body.text : null,
  bodyNamesSelector: isRecord(req.body) && ('scope' in req.body || 'projectId' in req.body),
});

export const registerMagicPromptRoutes = (app: RouteApp, dependencies: RouteDependencies) => {
  const {
    fsPromises,
    path,
    openchamberDataDir,
    projectConfigRuntime,
    readSettingsFromDisk,
    sanitizeProjects,
    resolvePrimaryWorktreeRoot,
    resolveWorktreeTopLevel,
  } = dependencies;

  const listProjects = async () => sanitizeProjects((await readSettingsFromDisk())?.projects) || [];
  const service = createMagicPromptService({
    path,
    runtime: dependencies.runtime ?? createMagicPromptRuntime({ fsPromises, path, filePath: path.join(openchamberDataDir, 'magic-prompts.json') }),
    projectRuntime: createProjectMagicPromptRuntime({ projectConfigRuntime }),
    listProjects,
    ownerOfDirectory: createMagicPromptOwnerResolver({ path, realpath: (value) => fsPromises.realpath(value), listProjects, resolvePrimaryWorktreeRoot, resolveWorktreeTopLevel }),
  });

  const answer = (method: MagicPromptRequest['method'], withId: boolean): RouteHandler => async (req, res) => {
    const { status, body } = await service.handle(requestOf(req, method, withId ? req.params.id : null));
    return res.status(status).json(body);
  };

  app.get('/api/magic-prompts', answer('GET', false));
  app.put('/api/magic-prompts/:id', answer('PUT', true));
  const conditionalRequest = async (req: HttpRequest, method: 'GET' | 'PUT') => {
    const request = requestOf(req, method, req.params.id);
    if (req.query.scope === 'project') {
      const checkout = await dependencies.resolveRegisteredCheckout(req);
      return checkout ? { ...request, scope: method === 'GET' ? [] : request.scope, projectId: [checkout.project.id] } : null;
    }
    if ((req.query.scope !== 'global' && req.query.scope !== undefined) || request.sessionDirectory.length || namesCheckout(req)) return null;
    return { ...request, scope: method === 'GET' ? [] : request.scope };
  };
  app.get('/api/magic-prompts/:id/text', async (req: HttpRequest, res: HttpResponse) => {
    const request = await conditionalRequest(req, 'GET');
    if (!request) return res.status(409).json({ error: 'The selected project checkout is unavailable', code: 'project_changed' });
    const { status, body } = await service.handle(request);
    return res.status(status).json(body);
  });
  app.put('/api/magic-prompts/:id/text', async (req: HttpRequest, res: HttpResponse) => {
    const parsed = textConditionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'An expected text or null is required', code: 'invalid_prompt' });
    }
    const { expectedText, projectPath, reset } = parsed.data;
    if (reset && hasText(req.body)) return res.status(400).json({ error: 'Choose text or reset', code: 'invalid_prompt' });
    const condition: NonNullable<MagicPromptRequest['condition']> = { expectedText };
    if (projectPath !== undefined) condition.projectPath = projectPath;
    const request = await conditionalRequest(req, 'PUT');
    if (!request) return res.status(409).json({ error: 'The selected project checkout is unavailable', code: 'project_changed' });
    const { status, body: result } = await service.handle({
      ...request,
      method: reset ? 'DELETE' : 'PUT',
      condition,
    });
    return res.status(status).json(result);
  });
  app.put('/api/magic-prompts/:id/inherited-text', async (req: HttpRequest, res: HttpResponse) => {
    const parsed = inheritedConditionSchema.safeParse(req.body);
    if (!parsed.success || req.query.scope !== 'project') {
      return res.status(400).json({ error: 'A project checkout, text and expected effective text are required', code: 'invalid_prompt' });
    }
    const request = await conditionalRequest(req, 'PUT');
    if (!request) return res.status(409).json({ error: 'The selected project checkout is unavailable', code: 'project_changed' });
    const { text, expectedEffectiveText, projectPath } = parsed.data;
    const { status, body } = await service.handle({ ...request, text, condition: { expectedEffectiveText, projectPath } });
    return res.status(status).json(body);
  });
  app.put('/api/magic-prompts/scope/reset', async (req: HttpRequest, res: HttpResponse) => {
    const parsed = scopeConditionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Expected overrides are required', code: 'invalid_prompt' });
    const request = await conditionalRequest(req, 'PUT');
    if (!request) return res.status(409).json({ error: 'The selected project checkout is unavailable', code: 'project_changed' });
    const { expectedOverrides, projectPath } = parsed.data;
    const condition: NonNullable<MagicPromptRequest['condition']> = { expectedOverrides };
    if (projectPath !== undefined) condition.projectPath = projectPath;
    const { status, body } = await service.handle({ ...request, method: 'DELETE', id: null, condition });
    return res.status(status).json(body);
  });
  app.delete('/api/magic-prompts/:id', answer('DELETE', true));
  app.delete('/api/magic-prompts', answer('DELETE', false));

  return { overridesForDirectory: service.overridesForDirectory };
};

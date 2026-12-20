import { createHash } from 'node:crypto';
import type { Application, ExpressFactory, Request } from '../shared/http-contracts.js';
import type { createUiAuth } from '../ui-auth/ui-auth.js';
import type { createTunnelAuth } from '../tunnels/tunnel-auth.js';
import { getBearerTokenFromRequest } from '../ui-auth/bearer-token.js';
import { ENTERPRISE_MODE_ERROR, isEnterpriseMode } from '../enterprise-mode.js';
import { createVoiceConfigStore, voiceConfigPatchSchema } from './config.js';
import { registerCallRoutes } from './calls.js';
import { registerHistoryRoutes } from './history.js';
import { createVoiceSessionReader } from './read-session.js';
import { followDeletedVoiceSessions } from './deletion.js';
import type { GlobalMessageStreamHub } from '../event-stream/global-hub.js';
import type { RequestHandler } from '../shared/http-contracts.js';

const isDirectLoopback = (req: Request) => {
  const peer = req.socket.remoteAddress;
  return (peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1')
    && !req.headers.forwarded && !req.headers['x-forwarded-for'] && !req.headers['x-forwarded-host'] && !req.headers['x-openchamber-relay-proof'];
};

export const registerVoiceCallRoutes = (app: Application, express: ExpressFactory, options: {
  directory: string;
  uiAuth: ReturnType<typeof createUiAuth>;
  tunnelAuth: ReturnType<typeof createTunnelAuth>;
  readSession: (req: Request, sessionId: string, directory: string) => Promise<{ id: string; directory: string } | null>;
}) => {
  const router = express.Router();
  const store = createVoiceConfigStore(options.directory);
  router.use(async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const scope = options.tunnelAuth.classifyRequestScope(req);
    if (scope === 'tunnel' || scope === 'unknown-public') return res.status(403).json({ error: 'Voice calls are unavailable through this connection' });
    const bearer = getBearerTokenFromRequest(req);
    const authRequest = bearer ? { ...req, headers: { ...req.headers, cookie: undefined } } : req;
    const context = await options.uiAuth.resolveAuthContext(authRequest, res, { allowClientAuth: true, allowUrlToken: false });
    const identity = context?.type === 'client' ? context.clientId : context?.token;
    if (!identity) return res.status(401).json({ error: 'Authentication required' });
    res.locals.voiceOwner = createHash('sha256').update(`${context?.type}:${identity}`).digest('hex');
    res.locals.voiceCanConfigure = context?.type === 'client'
      ? context.client?.clientKind === 'desktop-local'
      : options.uiAuth.enabled || isDirectLoopback(req);
    const callRoute = /^\/calls(?:\/|$)/i.test(req.path);
    if (isEnterpriseMode() && !callRoute) return res.status(403).json({ error: ENTERPRISE_MODE_ERROR, code: 'enterprise_mode' });
    next();
  });
  router.get('/config', async (_req, res) => {
    try {
      const { apiKey, ...config } = await store.getConfig();
      return res.json({ ...config, hasApiKey: Boolean(apiKey), configured: Boolean(config.enabled && config.baseUrl && config.model && apiKey), canConfigure: res.locals.voiceCanConfigure === true });
    } catch {
      return res.status(500).json({ error: 'Cannot read voice call settings' });
    }
  });
  router.put('/config', async (req, res) => {
    if (res.locals.voiceCanConfigure !== true) return res.status(403).json({ error: 'This client cannot change voice call settings' });
    try {
      await store.update(voiceConfigPatchSchema.parse(req.body));
      const { apiKey, ...config } = await store.getConfig();
      return res.json({ ...config, hasApiKey: Boolean(apiKey), configured: Boolean(config.enabled && config.baseUrl && config.model && apiKey), canConfigure: true });
    } catch {
      return res.status(400).json({ error: 'Cannot save voice call settings' });
    }
  });
  registerCallRoutes(router, store.getConfig);
  registerHistoryRoutes(router, { dataDir: options.directory, readSession: options.readSession });
  app.use('/api/voice-call', router);
};

export function mountVoiceCallGateway(app: Application, express: ExpressFactory, options: {
  directory: string;
  guard: RequestHandler;
  routeRemotes: RequestHandler;
  uiAuth: ReturnType<typeof createUiAuth>;
  tunnelAuth: ReturnType<typeof createTunnelAuth>;
  hub: GlobalMessageStreamHub;
  reader: Parameters<typeof createVoiceSessionReader>[0];
}) {
  app.use(options.guard);
  app.use(options.routeRemotes);
  registerVoiceCallRoutes(app, express, { ...options, readSession: createVoiceSessionReader(options.reader) });
  followDeletedVoiceSessions(options.directory, options.hub);
}

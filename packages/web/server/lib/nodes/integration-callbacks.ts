import { isJsonObject, isString } from '../event-stream/guards.js';
import type { JsonValue } from '../event-stream/contracts.js';
import type { Request, Response } from '../shared/http-contracts.js';
import type { NodeDispatcherNodes } from './dispatcher.js';
import { requestOrigin, renderOauthCallbackPage } from '../guests/routes.js';
import { areRemoteMachinesBlocked, isEnterpriseMode } from '../enterprise-mode.js';

export function integrationCallbacks(nodes: NodeDispatcherNodes) {
  const pending = new Map<string, { machine: string; callback: string; expires: number }>();
  function start(req: Request, machine: string, path: string) {
    const match = /^\/api\/(guests\/[a-z][a-z0-9-]*\/oauth|tracker\/ext-[a-z][a-z0-9-]*\/auth)\/(start|status)$/.exec(path);
    if (!match || req.method !== (match[2] === 'start' ? 'POST' : 'GET')) return;
    const origin = requestOrigin(req);
    if (!origin || !URL.canParse(origin)) return;
    const callbackOrigin = new URL(origin);
    if (!['http:', 'https:'].includes(callbackOrigin.protocol) || origin !== callbackOrigin.origin) return;
    const callback = path.replace(/\/(?:auth|oauth)\/(?:start|status)$/, '/oauth/callback');
    const remember = (payload: JsonValue) => {
      if (!isJsonObject(payload) || !isString(payload.authorizationUrl) || !URL.canParse(payload.authorizationUrl)) return payload;
      const params = new URL(payload.authorizationUrl).searchParams;
      const state = params.get('state');
      if (!state || !/^[\w-]{32,128}$/.test(state) || params.get('redirect_uri') !== origin + callback) return payload;
      const now = Date.now();
      for (const [key, entry] of pending) {
        if (entry.expires <= now || (entry.machine === machine && entry.callback === callback)) pending.delete(key);
      }
      if (pending.size < 256 && !pending.has(state)) pending.set(state, { machine, callback, expires: now + 10 * 60_000 });
      return payload;
    };
    return { callbackOrigin, remember: match[2] === 'start' ? remember : null };
  }

  function handle(url: URL, res: Response) {
    const state = url.searchParams.get('state');
    if (!state) return false;
    const owner = pending.get(state);
    if (!owner || owner.callback !== url.pathname) return false;
    pending.delete(state);
    const finish = (ok: boolean) => {
      res.setHeader('Cache-Control', 'no-store');
      res.status(ok ? 200 : 400).type('html').send(renderOauthCallbackPage(ok
        ? { title: 'Connected', message: 'You can close this tab and return to OpenChamber.' }
        : { title: 'Could not connect', message: 'Start sign-in again in OpenChamber.' }));
    };
    const complete = async () => {
      if (owner.expires <= Date.now() || areRemoteMachinesBlocked() || isEnterpriseMode() || !await nodes.isKnown(owner.machine)) return false;
      const token = await nodes.tokenOf(owner.machine);
      if (!token) return false;
      const query = new URLSearchParams({ state });
      for (const field of ['code', 'error', 'error_description']) {
        const value = url.searchParams.get(field);
        if (value) query.set(field, value);
      }
      const reply = await nodes.requester.request(owner.machine, {
        method: 'GET', path: `${owner.callback}?${query}`, body: null,
        headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000),
      });
      reply.body.resume();
      return reply.status === 200;
    };
    void complete().then(finish, () => finish(false));
    return true;
  }
  return { start, handle };
}

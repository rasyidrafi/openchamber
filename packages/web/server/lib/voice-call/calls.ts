import { randomUUID } from 'node:crypto';
import type { Router, Response } from '../shared/http-contracts.js';
import WebSocket from 'ws';
import { z } from 'zod';
import { asNonEmptyString } from '../shared/object-guards.js';
import { isEnterpriseMode } from '../enterprise-mode.js';
import type { VoiceConfig } from './config.js';

const eventSchema = z.looseObject({});
type Event = z.infer<typeof eventSchema>;
type Call = {
  owner: string; config: VoiceConfig; upstreamId: string; socket?: WebSocket;
  events: { cursor: number; event: Event; bytes: number }[]; eventBytes: number; cursor: number; closed: boolean;
  listeners: Set<() => void>; timer?: ReturnType<typeof setTimeout>; policyTimer?: ReturnType<typeof setInterval>;
};

const MAX_EVENTS = 512;
const MAX_EVENT_BYTES = 64 * 1024;
const MAX_CALLS = 100;
const TIMEOUT = 15_000;
const offerSchema = z.object({ sdp: z.string().min(1).max(256_000), instructions: z.string().max(64_000) });
const eventBatchSchema = z.object({ events: z.array(eventSchema).max(64) });
const tool = {
  type: 'function', name: 'delegate_task', description: 'Delegate a task or instruction to the execution agent.',
  parameters: { type: 'object', properties: { task: { type: 'string', description: 'The task or instruction to perform.' } }, required: ['task'], additionalProperties: false },
};
const ownerOf = (res: Response): string | null => asNonEmptyString(res.locals.voiceOwner) ? res.locals.voiceOwner ?? null : null;
const endpoint = (base: string, suffix: string) => `${base.replace(/\/+$/, '')}/realtime${suffix}`;

export function registerCallRoutes(router: Router, getConfig: () => Promise<VoiceConfig>): void {
  const calls = new Map<string, Call>();
  let pending = 0;
  const notify = (call: Call) => { for (const listener of call.listeners) listener(); };
  const hangupUpstream = async (config: VoiceConfig, id: string) => {
    await fetch(endpoint(config.baseUrl, `/calls/${encodeURIComponent(id)}/hangup`), {
      method: 'POST', headers: { Authorization: `Bearer ${config.apiKey}` }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT),
    });
  };
  const close = (id: string, call: Call) => {
    if (call.closed) return;
    call.closed = true;
    calls.delete(id);
    if (call.timer) clearTimeout(call.timer);
    if (call.policyTimer) clearInterval(call.policyTimer);
    call.events.length = 0;
    call.eventBytes = 0;
    call.socket?.terminate();
    notify(call);
    void hangupUpstream(call.config, call.upstreamId).catch(() => {});
  };
  const find = (res: Response, id: string): Call | null => {
    const owner = ownerOf(res);
    if (!owner) { res.status(401).json({ error: 'Authentication required' }); return null; }
    const call = calls.get(id);
    if (!call || call.owner !== owner || call.closed) { res.status(404).json({ error: 'Call not found' }); return null; }
    if (isEnterpriseMode()) { close(id, call); res.status(403).json({ error: 'Voice calls are unavailable in enterprise mode', code: 'enterprise_mode' }); return null; }
    return call;
  };

  router.post('/calls', async (req, res) => {
    const owner = ownerOf(res);
    if (!owner) { res.status(401).json({ error: 'Authentication required' }); return; }
    if (isEnterpriseMode()) { res.status(403).json({ error: 'Voice calls are unavailable in enterprise mode', code: 'enterprise_mode' }); return; }
    const offer = offerSchema.safeParse(req.body);
    if (!offer.success) {
      res.status(400).json({ error: 'Invalid call request' }); return;
    }
    let config: VoiceConfig;
    try { config = await getConfig(); } catch { res.status(500).json({ error: 'Voice configuration unavailable' }); return; }
    if (isEnterpriseMode()) { res.status(403).json({ error: 'Voice calls are unavailable in enterprise mode', code: 'enterprise_mode' }); return; }
    if (!config.enabled || !config.apiKey || !config.model || !['sideband', 'datachannel'].includes(config.transport)) { res.status(400).json({ error: 'Voice call is not configured' }); return; }
    if (config.transport === 'sideband' && /^m=application\s/im.test(offer.data.sdp)) { res.status(400).json({ error: 'Sideband calls cannot use a data channel' }); return; }
    let base: URL;
    try {
      base = new URL(config.baseUrl);
      if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw new Error();
    } catch { res.status(400).json({ error: 'Invalid voice endpoint' }); return; }
    if (calls.size + pending >= MAX_CALLS) { res.status(503).json({ error: 'Too many calls' }); return; }
    pending++;
    const audio = { input: { transcription: { model: 'gpt-4o-mini-transcribe' } }, output: config.transport === 'datachannel' ? { voice: config.voice } : undefined };
    const session = { type: 'realtime', model: config.model, instructions: offer.data.instructions, tool_choice: 'auto', tools: [tool], audio };
    const body = new FormData(); body.set('sdp', offer.data.sdp); body.set('session', JSON.stringify(session));
    let upstreamId: string | undefined;
    let call: Call | undefined;
    const id = randomUUID();
    let disconnected = false;
    const onDisconnect = () => { disconnected = true; if (call) close(id, call); };
    res.once('close', onDisconnect);
    try {
      const response = await fetch(endpoint(config.baseUrl, '/calls'), { method: 'POST', headers: { Authorization: `Bearer ${config.apiKey}` }, body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) });
      if (response.status !== 201) throw new Error('Upstream rejected call');
      const location = response.headers.get('location');
      if (!location) throw new Error('Missing call location');
      const parsed = new URL(location, base);
      const match = parsed.pathname.match(/\/realtime\/calls\/([^/]+)\/?$/)?.[1];
      if (parsed.origin !== base.origin || !match) throw new Error('Invalid call location');
      upstreamId = decodeURIComponent(match);
      if (!upstreamId || upstreamId.includes('/')) throw new Error('Invalid call id');
      call = { owner, config, upstreamId, events: [], eventBytes: 0, cursor: 0, closed: false, listeners: new Set() };
      calls.set(id, call);
      pending--;
      if (disconnected) { close(id, call); return; }
      if (isEnterpriseMode()) { close(id, call); res.status(403).json({ error: 'Voice calls are unavailable in enterprise mode', code: 'enterprise_mode' }); return; }
      const current = call;
      call.policyTimer = setInterval(() => { if (isEnterpriseMode()) close(id, current); }, 1000);
      call.policyTimer.unref();
      const sdp = await response.text();
      if (isEnterpriseMode()) { close(id, call); res.status(403).json({ error: 'Voice calls are unavailable in enterprise mode', code: 'enterprise_mode' }); return; }
      if (call.closed || disconnected) throw new Error('Call closed');
      if (!sdp || sdp.length > 256_000) throw new Error('Invalid SDP answer');
      if (config.transport === 'sideband') {
        const url = new URL(endpoint(config.baseUrl, '')); url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'; url.searchParams.set('call_id', upstreamId);
        const socket = new WebSocket(url, { headers: { Authorization: `Bearer ${config.apiKey}` }, maxPayload: MAX_EVENT_BYTES, handshakeTimeout: TIMEOUT, followRedirects: false });
        call.socket = socket;
        socket.on('message', data => {
          if (isEnterpriseMode()) { close(id, current); return; }
          if (current.closed) return;
          try {
            const text = data.toString();
            const event = eventSchema.safeParse(JSON.parse(text));
            if (!event.success) return;
            const bytes = text.length;
            current.events.push({ cursor: ++current.cursor, event: event.data, bytes });
            current.eventBytes += bytes;
            while (current.events.length > MAX_EVENTS || current.eventBytes > 1024 * 1024) current.eventBytes -= current.events.shift()?.bytes ?? 0;
            notify(current);
          } catch { return; }
        });
        socket.on('error', () => close(id, current));
        socket.on('close', () => close(id, current));
        await new Promise<void>((resolve, reject) => {
          socket.once('open', resolve); socket.once('error', reject); socket.once('close', () => reject(new Error('Sideband closed')));
        });
        if (isEnterpriseMode()) { close(id, current); res.status(403).json({ error: 'Voice calls are unavailable in enterprise mode', code: 'enterprise_mode' }); return; }
        if (current.closed || disconnected) throw new Error('Call closed');
      }
      call.timer = setTimeout(() => close(id, current), 60 * 60 * 1000); call.timer.unref();
      res.json({ callId: id, sdp, transport: config.transport });
    } catch {
      if (call) close(id, call);
      else if (upstreamId) void hangupUpstream(config, upstreamId).catch(() => {});
      if (!disconnected) {
        if (isEnterpriseMode()) res.status(403).json({ error: 'Voice calls are unavailable in enterprise mode', code: 'enterprise_mode' });
        else res.status(502).json({ error: 'Unable to establish voice call' });
      }
    } finally { if (!call) pending--; res.off('close', onDisconnect); }
  });

  router.get<unknown, { id: string }>('/calls/:id/events', (req, res) => {
    const call = find(res, req.params.id); if (!call) return;
    if (call.config.transport !== 'sideband') { res.status(400).json({ error: 'Call uses a data channel' }); return; }
    const after = Number(req.query.after ?? 0);
    if (!Number.isSafeInteger(after) || after < 0 || after > call.cursor) { res.status(400).json({ error: 'Invalid event cursor' }); return; }
    const respond = () => {
      if (isEnterpriseMode()) { close(req.params.id, call); res.status(403).json({ error: 'Voice calls are unavailable in enterprise mode', code: 'enterprise_mode' }); return; }
      if (call.closed) { res.status(410).json({ error: 'Call closed' }); return; }
      const first = call.events[0];
      if (first && after < first.cursor - 1) { res.status(409).json({ error: 'Event history expired' }); return; }
      const events = call.events.filter(entry => entry.cursor > after);
      res.json({ events: events.map(entry => entry.event), cursor: events.at(-1)?.cursor ?? after });
    };
    if (call.cursor > after) { respond(); return; }
    if (call.listeners.size >= 4) { res.status(429).json({ error: 'Too many event requests' }); return; }
    const cleanup = () => { clearTimeout(timer); call.listeners.delete(deliver); res.off('close', cleanup); };
    const deliver = () => { cleanup(); respond(); };
    const timer = setTimeout(deliver, 20_000);
    call.listeners.add(deliver); res.once('close', cleanup);
  });

  router.post<unknown, { id: string }>('/calls/:id/events', (req, res) => {
    const call = find(res, req.params.id); if (!call) return;
    if (call.config.transport !== 'sideband' || call.socket?.readyState !== WebSocket.OPEN) { res.status(409).json({ error: 'Sideband unavailable' }); return; }
    const batch = eventBatchSchema.safeParse(req.body);
    if (!batch.success) { res.status(400).json({ error: 'Invalid events' }); return; }
    const events = batch.data.events.map(event => JSON.stringify(event));
    if (events.some((event: string) => Buffer.byteLength(event) > MAX_EVENT_BYTES) || call.socket.bufferedAmount > MAX_EVENT_BYTES * 4) { res.status(413).json({ error: 'Events exceed limit' }); return; }
    for (const event of events) call.socket.send(event);
    res.json({ ok: true });
  });

  router.post<unknown, { id: string }>('/calls/:id/hangup', (req, res) => {
    const call = find(res, req.params.id); if (!call) return;
    close(req.params.id, call); res.json({ ok: true });
  });
}

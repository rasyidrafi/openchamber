import { expect, spyOn, test } from 'bun:test';
import { createVoiceCallGateway, getVoiceCallConfig, getVoiceCallHistory } from './callGateway';
import { switchRuntimeEndpoint } from '@/lib/runtime-switch';

test('voice configuration rejects malformed responses and reports server refusals', async () => {
  const fetch = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ enabled: true }))
    .mockResolvedValueOnce(Response.json({ error: 'Voice calls are disabled' }, { status: 403 }));
  try {
    await expect(getVoiceCallConfig()).rejects.toThrow('Invalid voice call configuration');
    await expect(getVoiceCallConfig()).rejects.toThrow('Voice calls are disabled');
  } finally {
    fetch.mockRestore();
  }
});

test('a history response with an invalid row fails as a whole', async () => {
  const item = { id: 'call:one', callId: 'call', role: 'user', text: 'Hello', createdAt: 1 };
  const fetch = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ items: [item] }))
    .mockResolvedValueOnce(Response.json({ items: [item, { ...item, createdAt: '2' }] }));
  try {
    expect(await getVoiceCallHistory('session', '/voice-test')).toEqual([item]);
    await expect(getVoiceCallHistory('session', '/voice-test')).rejects.toThrow('Invalid voice call history item');
  } finally {
    fetch.mockRestore();
  }
});

test('sideband reads retain event properties and reject invalid or backward cursors', async () => {
  const events = [{ type: 'response.done', response: { status: 'completed', output: [] } }];
  const fetch = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ events, cursor: 2 }))
    .mockResolvedValueOnce(Response.json({ events: [null], cursor: 3 }))
    .mockResolvedValueOnce(Response.json({ events, cursor: 1 }));
  try {
    const signal = new AbortController().signal;
    const voiceCallGateway = createVoiceCallGateway();
    expect(await voiceCallGateway.readEvents('call', 1, signal)).toEqual({ events, cursor: 2 });
    await expect(voiceCallGateway.readEvents('call', 2, signal)).rejects.toThrow('Invalid voice call events');
    await expect(voiceCallGateway.readEvents('call', 2, signal)).rejects.toThrow('Invalid voice call events');
  } finally {
    fetch.mockRestore();
  }
});

test('switching runtimes before offer dispatch contacts neither runtime', async () => {
  switchRuntimeEndpoint({ apiBaseUrl: 'https://voice-a.example', clientToken: 'test-a' });
  const gateway = createVoiceCallGateway();
  switchRuntimeEndpoint({ apiBaseUrl: 'https://voice-b.example', clientToken: 'test-b' });
  const fetch = spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ ok: true }));
  try {
    await expect(gateway.start('offer', 'instructions')).rejects.toThrow('Runtime changed while preparing cleanup');
    expect(fetch.mock.calls.map(([input]) => String(input)).filter(url => !url.endsWith('/auth/url-token'))).toEqual([]);
  } finally {
    fetch.mockRestore();
    switchRuntimeEndpoint({ apiBaseUrl: '' });
  }
});

for (const switchBeforeAnswer of [false, true]) {
  test(`hangup targets the admitting runtime when switching ${switchBeforeAnswer ? 'before' : 'after'} the answer`, async () => {
    const original = { apiBaseUrl: 'https://voice-a.example', clientToken: 'test-a' };
    const next = { apiBaseUrl: 'https://voice-b.example', clientToken: 'test-b' };
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    let respond!: (value: Response) => void;
    const heldAnswer = new Promise<Response>((resolve) => { respond = resolve; });
    const requests: Array<{ url: string; auth: string | null }> = [];
    switchRuntimeEndpoint(original);
    const fetch = spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/voice-call/')) requests.push({ url, auth: new Headers(init?.headers).get('Authorization') });
      if (url.endsWith('/api/voice-call/calls')) {
        markStarted();
        return heldAnswer;
      }
      return Response.json({ ok: true });
    });
    try {
      const voiceCallGateway = createVoiceCallGateway();
      const pending = voiceCallGateway.start('offer', 'instructions');
      await started;
      if (switchBeforeAnswer) switchRuntimeEndpoint(next);
      respond(Response.json({ callId: 'original-call', sdp: 'answer', transport: 'datachannel' }));
      const call = await pending;
      if (!switchBeforeAnswer) switchRuntimeEndpoint(next);
      await expect(voiceCallGateway.sendEvents(call.callId, [{ type: 'response.create' }])).rejects.toThrow('server changed');
      await expect(voiceCallGateway.readEvents(call.callId, 0, new AbortController().signal)).rejects.toThrow('server changed');
      await voiceCallGateway.end(call.callId);
      expect(requests).toEqual([
        { url: `${original.apiBaseUrl}/api/voice-call/calls`, auth: 'Bearer test-a' },
        { url: `${original.apiBaseUrl}/api/voice-call/calls/original-call/hangup`, auth: 'Bearer test-a' },
      ]);
    } finally {
      fetch.mockRestore();
      switchRuntimeEndpoint({ apiBaseUrl: '' });
    }
  });
}

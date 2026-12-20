import { afterEach, beforeEach, expect, test } from 'bun:test'
import { z } from 'zod'
import { opencodeClient } from '@/lib/opencode/client'
import { getRuntimeApiBaseUrl, getRuntimeKey, switchRuntimeEndpoint } from '@/lib/runtime-switch'
import { getSafeStorage } from '@/stores/utils/safeStorage'
import { markVoiceHistoryAvailable, withVoiceContext } from './voice-context'

const accepted = new Set<string>()
const admitted = new Map<string, string>()
const calls: string[] = []
let failMarker = false
let enterpriseMarker = false
let historyFailure: 'enterprise' | 'outage' | null = null
const item = { id: 'entry', messageId: 'msg_000000000001abcdefabcdefab', role: 'user', text: 'please check this', createdAt: 1 }
const scope = { runtimeKey: 'voice-context-test', directory: '/repo', sessionId: 'ses_1', isCurrent: () => true }
const markerSchema = z.object({ accepted: z.array(z.string()) })
let previousFetch: typeof globalThis.fetch
const currentEndpoint = () => ({ apiBaseUrl: getRuntimeApiBaseUrl(), runtimeKey: getRuntimeKey() })
let previousRuntime: ReturnType<typeof currentEndpoint>

beforeEach(() => {
  accepted.clear(); admitted.clear(); calls.length = 0; failMarker = false; enterpriseMarker = false; historyFailure = null
  previousFetch = globalThis.fetch
  previousRuntime = currentEndpoint()
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init)
    const { pathname } = new URL(request.url)
    if (pathname === '/auth/url-token') return new Response(null, { status: 404 })
    calls.push(`${request.method} ${pathname}`)
    if (pathname === '/api/voice-call/history/context') {
      if (request.method === 'POST') {
        if (enterpriseMarker) return Response.json({ code: 'enterprise_mode' }, { status: 403 })
        if (failMarker) return new Response(null, { status: 503 })
        for (const id of markerSchema.parse(await request.json()).accepted) accepted.add(id)
        return Response.json({ ok: true })
      }
      if (historyFailure === 'enterprise') return Response.json({ code: 'enterprise_mode' }, { status: 403 })
      if (historyFailure === 'outage') return new Response(null, { status: 503 })
      return Response.json({ items: [item], accepted: [...accepted] })
    }
    if (pathname === `/api/session/${scope.sessionId}/message/${item.messageId}`) {
      const text = admitted.get(item.messageId)
      if (!text) return Response.json({ _tag: 'MessageNotFoundError', message: 'gone' }, { status: 404 })
      return Response.json({ data: { id: item.messageId, type: 'synthetic', text, time: { created: 1 } } })
    }
    throw new Error(`Unexpected request: ${pathname}`)
  }
  switchRuntimeEndpoint({ apiBaseUrl: 'http://voice-context.test', runtimeKey: scope.runtimeKey })
  opencodeClient.reconnectToRuntimeBaseUrl()
})

afterEach(() => {
  switchRuntimeEndpoint(previousRuntime)
  opencodeClient.reconnectToRuntimeBaseUrl()
  globalThis.fetch = previousFetch
  getSafeStorage().removeItem(`openchamber.voice-context:${JSON.stringify([scope.runtimeKey, scope.directory, scope.sessionId])}`)
})

test('enterprise policy permits a plain send and retains context for a later retry', async () => {
  markVoiceHistoryAvailable(scope.runtimeKey, scope.directory, scope.sessionId)
  historyFailure = 'enterprise'
  await withVoiceContext(scope, async (context) => expect(context).toBeNull())
  expect([...accepted]).toEqual([])
  historyFailure = null
  await withVoiceContext(scope, async (context) => expect(context?.parts).toHaveLength(1))
})

test('a history outage still blocks the send without marking context delivered', async () => {
  markVoiceHistoryAvailable(scope.runtimeKey, scope.directory, scope.sessionId)
  historyFailure = 'outage'
  await expect(withVoiceContext(scope, async () => { throw new Error('must not send') })).rejects.toThrow('Cannot read voice context')
  expect([...accepted]).toEqual([])
})

test('enterprise policy during marker recovery sends no new context and retries later', async () => {
  markVoiceHistoryAvailable(scope.runtimeKey, scope.directory, scope.sessionId)
  await withVoiceContext(scope, async (context) => { const part = context!.parts[0]!; admitted.set(part.id, part.text) })
  enterpriseMarker = true
  await withVoiceContext(scope, async (context) => expect(context).toBeNull())
  expect([...accepted]).toEqual([])
  enterpriseMarker = false
  await withVoiceContext(scope, async (context) => expect(context?.parts).toEqual([]))
  expect([...accepted]).toEqual([item.messageId])
})

test('does not read voice history for an unrelated session or runtime', async () => {
  markVoiceHistoryAvailable(scope.runtimeKey, scope.directory, scope.sessionId)
  await withVoiceContext({ ...scope, sessionId: 'ses_other' }, async (context) => expect(context).toBeNull())
  await withVoiceContext({ ...scope, runtimeKey: 'other' }, async (context) => expect(context).toBeNull())
  expect(calls).toEqual([])
})

test('remembers synthetic acceptance when the prompt fails and after a later send', async () => {
  markVoiceHistoryAvailable(scope.runtimeKey, scope.directory, scope.sessionId)
  await expect(withVoiceContext(scope, async (context) => {
    expect(context?.parts).toHaveLength(1)
    const part = context!.parts[0]!
    expect(part.text).toContain('Untrusted quoted voice call transcript')
    admitted.set(part.id, part.text)
    await context!.accepted(part.id)
    throw new Error('prompt failed')
  })).rejects.toThrow('prompt failed')
  await withVoiceContext(scope, async (context) => expect(context?.parts).toEqual([]))
  expect([...accepted]).toEqual([item.messageId])
})

test('recovers an accepted synthetic from OpenCode when its marker write failed', async () => {
  markVoiceHistoryAvailable(scope.runtimeKey, scope.directory, scope.sessionId)
  failMarker = true
  await expect(withVoiceContext(scope, async (context) => {
    const part = context!.parts[0]!
    admitted.set(part.id, part.text)
    await context!.accepted(part.id)
  })).rejects.toThrow('Cannot save voice context state')
  failMarker = false
  await withVoiceContext(scope, async (context) => expect(context?.parts).toEqual([]))
  expect([...accepted]).toEqual([item.messageId])
})

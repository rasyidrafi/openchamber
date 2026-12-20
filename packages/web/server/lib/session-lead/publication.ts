import { z } from 'zod';
import type { SessionClient } from '../openchamber-sessions/opencode-client-contract.js';
import type { LeadActionDependencies } from './actions.js';
import type { LeadJournal } from './journal.js';
import { readLead } from './metadata.js';

const record = z.object({
  id: z.string(), type: z.string(), outcome: z.string().optional(), finish: z.string().optional(),
  error: z.unknown(), time: z.object({ completed: z.number().optional() }).optional(),
  content: z.unknown(), text: z.string().optional(),
});
const parts = z.array(z.object({ type: z.string(), text: z.string().optional() }));
const request = z.object({ owner: z.string(), anchor: z.string(), mark: z.number() });
export const voiceToken = z.string().uuid();
const voiceAnchor = /^voice:([0-9a-f-]{36}):(msg_[A-Za-z0-9]+):(.+)$/;

export async function findVoicePrompt(client: SessionClient, owner: string, token: string): Promise<string | null> {
  const marker = `[openchamber-voice-task:${voiceToken.parse(token)}]`;
  let cursor: string | undefined;
  let found: string | null = null;
  let count = 0;
  let pages = 0;
  do {
    if (++pages > 20) break;
    const page = await client.message.list({ sessionID: owner, limit: 100, ...(cursor ? { cursor } : { order: 'desc' }) }, { signal: AbortSignal.timeout(10_000) });
    for (const message of record.array().parse(page.data)) {
      if (++count > 2000) return found;
      if (message.type !== 'user') continue;
      const text = message.text ?? parts.parse(message.content).filter(part => part.type === 'text').map(part => part.text ?? '').join('\n');
      const matches = text.split('\n').filter(line => line.trim() === marker);
      if (matches.length > 1 || (matches.length && found)) throw new Error('Duplicate voice task marker');
      if (matches.length) found = message.id;
    }
    cursor = page.cursor?.next ?? undefined;
  } while (cursor);
  return found;
}

export function publicationTarget(messages: z.infer<typeof record>[], anchor: string) {
  const index = messages.findIndex(message => message.id === anchor);
  if (index < 0) return null;
  const idle = messages.slice(0, index).findLastIndex(message => message.type === 'idle');
  if (idle < 0) return undefined;
  if (messages[idle]?.outcome !== 'succeeded' || messages[index]?.type !== 'assistant') return null;
  const steps = messages.slice(idle + 1, index).filter(message => !['system', 'skill'].includes(message.type));
  const answer = steps[0];
  if (steps.length !== 1 || answer?.type !== 'assistant' || answer.error || answer.finish !== 'stop' || !answer.time?.completed) return null;
  const content = parts.parse(answer.content);
  return content.every(part => part.type !== 'tool') && content.some(part => part.type === 'text' && part.text?.trim()) ? answer.id : null;
}

export function createPublications(journal: LeadJournal, client: (directory: string) => SessionClient,
  directoryOf: (id: string) => Promise<string | null>, update: LeadActionDependencies['updateMetadata']) {
  const owners = journal.publications;
  const stop = new AbortController();
  const running = new Set<string>();
  const again = new Set<string>();
  const settle = async (owner: string) => {
    const db = journal.database();
    const pending = request.array().parse(db.all('SELECT * FROM lead_publications WHERE owner=?', [owner]));
    const directory = await directoryOf(owner);
    if (!directory || stop.signal.aborted) return;
    const actualAnchor = (anchor: string) => voiceAnchor.exec(anchor)?.[3] ?? anchor;
    const remaining = new Set(pending.map(item => actualAnchor(item.anchor)));
    const targets = new Map<string, string | null | undefined>();
    const turn: z.infer<typeof record>[] = [];
    let cursor: string | undefined;
    do {
      const page = await client(directory).message.list({ sessionID: owner, limit: 100, ...(cursor ? { cursor } : { order: 'desc' }) }, { signal: stop.signal });
      for (const message of record.array().parse(page.data)) {
        if (remaining.delete(message.id)) targets.set(message.id, publicationTarget([...turn, message], message.id));
        if (!remaining.size) break;
        if (message.type === 'idle') turn.length = 0;
        if (turn.length < 3 && message.type !== 'system' && message.type !== 'skill') turn.push(message);
      }
      cursor = page.cursor?.next ?? undefined;
    } while (cursor && remaining.size);
    for (const { anchor, mark } of pending) {
      const [, requestId, promptId] = voiceAnchor.exec(anchor) ?? [];
      const actual = actualAnchor(anchor);
      const id = targets.has(actual) ? targets.get(actual) : null;
      if (id === undefined || stop.signal.aborted) continue;
      if (id) await update(owner, current => {
        if (readLead(current)?.at !== mark) return null;
        if (!requestId || !promptId) return { openchamber: { leadPublished: { [id]: true } } };
        const existing = z.object({ openchamber: z.object({ leadVoiceResults: z.record(z.string(), z.unknown()) }) }).safeParse(current).data?.openchamber.leadVoiceResults;
        if (existing && Object.hasOwn(existing, requestId)) return null;
        const expired = Object.fromEntries(Object.keys(existing ?? {}).slice(0, Math.max(0, Object.keys(existing ?? {}).length - 511)).map(key => [key, null]));
        return { openchamber: { leadPublished: { [id]: true }, leadVoiceResults: { ...expired, [requestId]: { promptId, answerMessageId: id } } } };
      }, directory);
      if (stop.signal.aborted) return;
      db.run('DELETE FROM lead_publications WHERE owner=? AND anchor=?', [owner, anchor]);
    }
    if (!stop.signal.aborted && !db.get('SELECT 1 FROM lead_publications WHERE owner=?', [owner])) owners.delete(owner);
  };
  const idle = (owner: string) => {
    if (!owners.has(owner)) return;
    if (running.has(owner)) { again.add(owner); return; }
    running.add(owner);
    void settle(owner).catch(() => {
      if (!stop.signal.aborted) console.warn('[session-lead] Could not reconcile a pending publication');
    }).finally(() => {
      running.delete(owner);
      if (again.delete(owner) && !stop.signal.aborted) idle(owner);
    });
  };
  const recover = () => {
    for (const row of journal.database().all('SELECT DISTINCT owner FROM lead_publications')) {
      const owner = z.string().parse(row.owner);
      owners.add(owner);
      idle(owner);
    }
  };
  return { idle, recover, stop: () => stop.abort() };
}

import type { StoreApi } from 'zustand';
import type { DirectoryStore } from '@/sync/child-store';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import { readVoiceDelegationReply } from './callReply';
import { isLeadSession } from '@/lib/sessionLead';
import { readVoiceLeadResult } from './callLeadResult';
import { leadVoiceTask } from './leadVoiceTask';
import { afterDelay } from '@/lib/timing/afterDelay';

export { leadVoiceTask } from './leadVoiceTask';

export async function executeVoiceTask(input: {
  task: string;
  target: { runtimeKey: string; directory: string; sessionId: string };
  store: StoreApi<DirectoryStore>;
  providerId: string;
  modelId: string;
  agent?: string;
  variant?: string | null;
}): Promise<string> {
  const isCurrentRuntime = captureRuntimeInstance();
  let messageId: string | undefined;
  let accepted = false;
  let cancelDeadline = () => {};
  let deadline = 0;
  const session = input.store.getState().session.find((item) => item.id === input.target.sessionId);
  const lead = isLeadSession(session);
  const token = lead ? crypto.randomUUID() : undefined;
  let unsubscribe = () => {};
  let resolveReply!: (text: string) => void;
  let rejectReply!: (error: Error) => void;
  const reply = new Promise<string>((resolve, reject) => { resolveReply = resolve; rejectReply = reject; });
  const inspect = () => {
    if (!accepted || !messageId) return;
    if (!isCurrentRuntime()) { unsubscribe(); cancelDeadline(); rejectReply(new Error('Runtime changed')); return; }
    const state = input.store.getState();
    if (lead && token) {
      const session = state.session.find((item) => item.id === input.target.sessionId);
      const result = readVoiceLeadResult({ sessionId: input.target.sessionId, promptId: messageId, token,
        metadata: session?.metadata, messages: state.message[input.target.sessionId] ?? [], parts: state.part,
        now: Date.now(), deadline });
      if (result.state === 'complete') { unsubscribe(); cancelDeadline(); resolveReply(result.text); }
      if (result.state === 'expired') { unsubscribe(); cancelDeadline(); rejectReply(new Error('Delegated task is still running')); }
      return;
    }
    const result = readVoiceDelegationReply(state.message[input.target.sessionId] ?? [], state.part, messageId);
    if (result.state === 'ambiguous') { unsubscribe(); cancelDeadline(); rejectReply(new Error('Another prompt arrived before the delegated result')); }
    if (result.state === 'failed') { unsubscribe(); cancelDeadline(); rejectReply(new Error('Delegated task failed or was interrupted')); }
    if (result.state === 'complete') { unsubscribe(); cancelDeadline(); resolveReply(result.text); }
  };
  unsubscribe = input.store.subscribe(inspect);
  try {
    await useSessionUIStore.getState().sendMessage(token ? leadVoiceTask(input.task, token) : input.task, input.providerId, input.modelId, input.agent,
      undefined, undefined, undefined, input.variant, 'normal', {
        target: input.target, isCurrentRuntime, keepSessionModel: true, keepSessionAgent: true,
        progress: { messageMinted: (id) => { messageId = id; } }, slashRoute: { kind: 'prompt' },
      });
    if (!messageId) throw new Error('Delegated prompt was not admitted');
    accepted = true;
    deadline = Date.now() + 10 * 60_000;
    cancelDeadline = afterDelay(10 * 60_000, () => { unsubscribe(); rejectReply(new Error('Delegated task is still running')); });
    inspect();
    return await reply;
  } catch (error) {
    unsubscribe();
    cancelDeadline();
    throw error;
  }
}

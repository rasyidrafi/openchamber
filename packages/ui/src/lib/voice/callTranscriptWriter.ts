import { getRuntimeKey } from '@/lib/runtime-switch';
import { markVoiceHistoryAvailable } from '@/sync/voice-context';
import { saveVoiceCallHistory } from './callGateway';
import { publishVoiceHistory } from './callHistory';
import { createVoiceCallTranscript } from './callTranscript';

export async function executeAfterTranscript<T>(writer: { drain(): Promise<void> }, execute: () => Promise<T>, canExecute: () => boolean = () => true): Promise<T> {
  await writer.drain();
  if (!canExecute()) throw new Error('Voice call ended before delegation');
  return execute();
}

export function createVoiceTranscriptWriter(target: {
  runtimeKey: string;
  directory: string;
  sessionId: string;
  callId: string;
  onError(): void;
}) {
  let writes = Promise.resolve();
  const receive = createVoiceCallTranscript(target.callId, (item, final) => {
    if (getRuntimeKey() !== target.runtimeKey) return;
    publishVoiceHistory({ ...target, item });
    if (!final || !item.text.trim()) return;
    writes = writes.then(async () => {
      if (getRuntimeKey() !== target.runtimeKey) throw new Error('Runtime changed before the voice transcript was saved');
      await saveVoiceCallHistory(target.sessionId, target.directory, [item]);
      if (getRuntimeKey() === target.runtimeKey) markVoiceHistoryAvailable(target.runtimeKey, target.directory, target.sessionId);
    });
    void writes.catch(target.onError);
  });
  return { receive, drain: () => writes };
}

import { z } from 'zod';
import type { VoiceCallEvent } from './call';

const completedResponse = z.object({ status: z.literal('completed'), output: z.array(z.unknown()) });
const functionCall = z.object({
  type: z.literal('function_call'), name: z.literal('delegate_task'), call_id: z.string().min(1), arguments: z.unknown(),
});
const argumentText = z.string();
const taskArgument = z.strictObject({ task: z.string().refine(task => Boolean(task.trim())) });

function readTask(args: z.output<typeof functionCall>): string | undefined {
  const text = argumentText.safeParse(args.arguments);
  if (!text.success) return undefined;
  try {
    return taskArgument.safeParse(JSON.parse(text.data)).data?.task;
  } catch {
    return undefined;
  }
}

export function createVoiceCallDelegation(options: {
  execute(task: string, callId: string): Promise<string>;
  send(event: VoiceCallEvent): Promise<void>;
  onError(): void;
}): (event: VoiceCallEvent) => Promise<void> {
  const seen = new Set<string>();
  const completed: Array<{ callId: string; output: string }> = [];
  let speaking = false;
  let responding = false;
  let flushing = false;
  let needsResponse = false;
  const flush = async () => {
    if (flushing || speaking || responding || (completed.length === 0 && !needsResponse)) return;
    flushing = true;
    try {
      while (!speaking && !responding && completed.length) {
        const item = completed.shift();
        if (!item) break;
        await options.send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: item.callId, output: item.output } });
        needsResponse = true;
      }
      if (!speaking && !responding && needsResponse) {
        needsResponse = false;
        responding = true;
        await options.send({ type: 'response.create' });
      }
    } finally {
      flushing = false;
      if (!speaking && !responding && (completed.length || needsResponse)) void flush().catch(options.onError);
    }
  };
  return async (event) => {
    if (event.type === 'input_audio_buffer.speech_started') speaking = true;
    if (event.type === 'input_audio_buffer.speech_stopped') speaking = false;
    if (event.type === 'response.created') responding = true;
    if (event.type === 'response.done') responding = false;
    const flushing = flush().catch(options.onError);
    if (event.type !== 'response.done') return flushing;
    const response = completedResponse.safeParse(event.response);
    if (!response.success) return flushing;
    const executions = response.data.output.flatMap(item => {
      const call = functionCall.safeParse(item);
      if (!call.success || seen.has(call.data.call_id)) return [];
      const callId = call.data.call_id;
      seen.add(callId);
      const task = readTask(call.data);
      return [(async () => {
        let output: string;
        try {
          output = task === undefined ? 'Invalid delegate_task arguments.' : await options.execute(task, callId);
        } catch (error) {
          output = error instanceof Error ? `Delegation result unavailable: ${error.message}` : 'Delegation result unavailable.';
        }
        completed.push({ callId, output });
        await flush();
      })().catch(options.onError)];
    });
    await Promise.all([flushing, ...executions]);
  };
}

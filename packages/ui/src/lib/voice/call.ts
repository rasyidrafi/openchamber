import { z } from 'zod';
import { afterDelay } from '@/lib/timing/afterDelay';

export const voiceCallTransportSchema = z.enum(['sideband', 'datachannel']);
export const voiceCallEventSchema = z.looseObject({});
export type VoiceCallTransport = z.infer<typeof voiceCallTransportSchema>;
export type VoiceCallEvent = z.infer<typeof voiceCallEventSchema>;

export interface VoiceCallGateway {
  start(sdp: string, instructions: string): Promise<{ callId: string; sdp: string; transport: VoiceCallTransport }>;
  end(callId: string): Promise<void>;
  readEvents(callId: string, cursor: number, signal: AbortSignal): Promise<{ events: VoiceCallEvent[]; cursor: number }>;
  sendEvents(callId: string, events: VoiceCallEvent[]): Promise<void>;
}

export interface VoiceCall {
  callId: string;
  close(): Promise<void>;
  mute(muted: boolean): void;
  send(event: VoiceCallEvent): Promise<void>;
}

export async function startVoiceCall(options: {
  transport: VoiceCallTransport;
  instructions: string;
  audio: Pick<HTMLAudioElement, 'srcObject' | 'play'>;
  gateway: VoiceCallGateway;
  onEvent(event: VoiceCallEvent): void;
  onError(): void;
  signal?: AbortSignal;
}): Promise<VoiceCall> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  if (options.signal?.aborted) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error('Voice call cancelled');
  }
  let peer: RTCPeerConnection | undefined;
  let channel: RTCDataChannel | undefined;
  let callId: string | undefined;
  let closed = false;
  const abort = new AbortController();
  let sendQueue = Promise.resolve();
  const close = async () => {
    if (closed) return;
    closed = true;
    options.signal?.removeEventListener('abort', cancel);
    abort.abort();
    channel?.close();
    peer?.close();
    stream.getTracks().forEach((track) => track.stop());
    options.audio.srcObject = null;
    if (callId) await options.gateway.end(callId);
  };
  const cancel = () => { void close().catch(options.onError); };
  options.signal?.addEventListener('abort', cancel, { once: true });
  const fail = () => {
    if (closed) return;
    options.onError();
    void close().catch(options.onError);
  };
  try {
    peer = new RTCPeerConnection();
    for (const track of stream.getAudioTracks()) peer.addTrack(track, stream);
    if (options.transport === 'datachannel') {
      channel = peer.createDataChannel('oai-events');
      channel.onmessage = ({ data }) => {
        const text = z.string().safeParse(data);
        if (!text.success) return;
        try {
          const event = voiceCallEventSchema.safeParse(JSON.parse(text.data));
          if (event.success) options.onEvent(event.data);
        } catch {
          fail();
        }
      };
    }
    peer.ontrack = ({ track }) => {
      options.audio.srcObject = new MediaStream([track]);
      void options.audio.play().catch(fail);
    };
    await peer.setLocalDescription(await peer.createOffer());
    const connection = peer;
    if (connection.iceGatheringState !== 'complete') {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => { cleanup(); reject(new Error('Voice call cancelled')); };
        const cleanup = () => { cancelDeadline(); options.signal?.removeEventListener('abort', onAbort); connection.removeEventListener('icegatheringstatechange', changed); };
        const cancelDeadline = afterDelay(15_000, () => { cleanup(); reject(new Error('Voice call connection timed out')); });
        const changed = () => {
          if (connection.iceGatheringState !== 'complete') return;
          cleanup();
          resolve();
        };
        connection.addEventListener('icegatheringstatechange', changed);
        options.signal?.addEventListener('abort', onAbort, { once: true });
        if (options.signal?.aborted) onAbort();
      });
    }
    const sdp = peer.localDescription?.sdp;
    if (!sdp) throw new Error('Missing voice call offer');
    const answer = await options.gateway.start(sdp, options.instructions);
    if (closed) {
      await options.gateway.end(answer.callId);
      throw new Error('Voice call cancelled');
    }
    callId = answer.callId;
    if (answer.transport !== options.transport) throw new Error('Voice call transport changed during setup');
    await peer.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
    peer.onconnectionstatechange = () => {
      if (peer?.connectionState === 'failed' || peer?.connectionState === 'closed') fail();
    };
    if (options.transport === 'sideband') {
      const activeCallId = callId;
      void (async () => {
        let cursor = 0;
        while (!abort.signal.aborted) {
          const result = await options.gateway.readEvents(activeCallId, cursor, abort.signal);
          if (abort.signal.aborted) return;
          cursor = result.cursor;
          result.events.forEach(options.onEvent);
        }
      })().catch(() => { if (!abort.signal.aborted) fail(); });
    }
    return {
      callId,
      close,
      mute(muted) { stream.getAudioTracks().forEach((track) => { track.enabled = !muted; }); },
      send(event) {
        if (closed) return Promise.reject(new Error('Voice call is closed'));
        if (channel) {
          if (channel.readyState !== 'open') return Promise.reject(new Error('Voice call event channel is not open'));
          channel.send(JSON.stringify(event));
          return Promise.resolve();
        }
        sendQueue = sendQueue.then(() => options.gateway.sendEvents(answer.callId, [event]));
        return sendQueue;
      },
    };
  } catch (error) {
    await close().catch(options.onError);
    throw error;
  }
}

import { afterEach, expect, test } from 'bun:test';
import { startVoiceCall, type VoiceCallGateway } from './call';

const originals = {
  navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
  peer: Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection'),
};
const makeAudio = () => ({ srcObject: null, play: async () => {} });
afterEach(() => {
  if (originals.navigator) Object.defineProperty(globalThis, 'navigator', originals.navigator);
  if (originals.peer) Object.defineProperty(globalThis, 'RTCPeerConnection', originals.peer);
  else Reflect.deleteProperty(globalThis, 'RTCPeerConnection');
});

test('creates the event channel before the offer and releases audio on hangup', async () => {
  const actions: string[] = [];
  const track = { enabled: true, stop: () => { actions.push('stop'); } };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const channel = { readyState: 'open', close: () => { actions.push('channel.close'); }, send: () => {} };
  class Peer {
    iceGatheringState = 'complete';
    localDescription = { sdp: 'offer' };
    ontrack = null;
    onconnectionstatechange = null;
    addTrack() {}
    createDataChannel(name: string) { actions.push(name); return channel; }
    async createOffer() { actions.push('offer'); return {}; }
    async setLocalDescription() {}
    async setRemoteDescription() {}
    close() { actions.push('peer.close'); }
  }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => stream } } });
  Object.defineProperty(globalThis, 'RTCPeerConnection', { configurable: true, value: Peer });
  const gateway: VoiceCallGateway = {
    start: async () => ({ callId: 'call', sdp: 'answer', transport: 'datachannel' }),
    end: async () => { actions.push('hangup'); },
    readEvents: async () => ({ events: [], cursor: 0 }),
    sendEvents: async () => {},
  };
  const audio = makeAudio();
  const call = await startVoiceCall({ transport: 'datachannel', instructions: '', audio, gateway, onEvent: () => {}, onError: () => {} });
  expect(actions.slice(0, 2)).toEqual(['oai-events', 'offer']);
  call.mute(true);
  expect(track.enabled).toBe(false);
  await call.close();
  await call.close();
  expect(actions.slice(2)).toEqual(['channel.close', 'peer.close', 'stop', 'hangup']);
});

test('ends a provider call when setup fails after the answer', async () => {
  let stopped = false;
  let ended = false;
  const track = { stop: () => { stopped = true; } };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  class Peer {
    iceGatheringState = 'complete';
    localDescription = { sdp: 'offer' };
    addTrack() {}
    async createOffer() { return {}; }
    async setLocalDescription() {}
    async setRemoteDescription() { throw new Error('bad answer'); }
    close() {}
  }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => stream } } });
  Object.defineProperty(globalThis, 'RTCPeerConnection', { configurable: true, value: Peer });
  const gateway: VoiceCallGateway = {
    start: async () => ({ callId: 'call', sdp: 'bad', transport: 'sideband' }),
    end: async () => { ended = true; },
    readEvents: async () => ({ events: [], cursor: 0 }),
    sendEvents: async () => {},
  };
  await expect(startVoiceCall({ transport: 'sideband', instructions: '', audio: makeAudio(), gateway, onEvent: () => {}, onError: () => {} })).rejects.toThrow('bad answer');
  expect(stopped).toBe(true);
  expect(ended).toBe(true);
});

test('hangup during setup releases the mic and closes a late provider call', async () => {
  let stopped = false;
  let ended = false;
  let finish!: (answer: { callId: string; sdp: string; transport: 'sideband' }) => void;
  const answer = new Promise<{ callId: string; sdp: string; transport: 'sideband' }>((resolve) => { finish = resolve; });
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const track = { stop: () => { stopped = true; } };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  class Peer {
    iceGatheringState = 'complete';
    localDescription = { sdp: 'offer' };
    addTrack() {}
    async createOffer() { return {}; }
    async setLocalDescription() {}
    close() {}
  }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => stream } } });
  Object.defineProperty(globalThis, 'RTCPeerConnection', { configurable: true, value: Peer });
  const gateway: VoiceCallGateway = {
    start: () => { markStarted(); return answer; },
    end: async () => { ended = true; },
    readEvents: async () => ({ events: [], cursor: 0 }),
    sendEvents: async () => {},
  };
  const controller = new AbortController();
  const pending = startVoiceCall({ transport: 'sideband', instructions: '', audio: makeAudio(), gateway, signal: controller.signal, onEvent: () => {}, onError: () => {} });
  await started;
  controller.abort();
  expect(stopped).toBe(true);
  finish({ callId: 'late', sdp: 'answer', transport: 'sideband' });
  await expect(pending).rejects.toThrow('cancelled');
  expect(ended).toBe(true);
});

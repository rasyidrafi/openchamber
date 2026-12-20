import { create } from 'zustand';
import { stopActiveReading } from './activeReading';

const useCalls = create<{ calls: Map<symbol, string> }>(() => ({ calls: new Map() }));
let epoch = 0;

export const useVoiceCallActive = (key: string): boolean => useCalls((state) => {
    for (const callKey of state.calls.values()) if (callKey === key) return true;
    return false;
});

export const voiceCallActivityEpoch = (): number => epoch;

export function beginVoiceCallActivity(key: string): () => void {
    const token = Symbol(key);
    epoch++;
    stopActiveReading();
    useCalls.setState(({ calls }) => ({ calls: new Map(calls).set(token, key) }));
    return () => {
        const calls = useCalls.getState().calls;
        if (!calls.has(token)) return;
        const next = new Map(calls);
        next.delete(token);
        useCalls.setState({ calls: next });
    };
}

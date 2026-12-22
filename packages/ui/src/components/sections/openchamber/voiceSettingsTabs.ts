import { create } from 'zustand';
import { useNodesStore } from '@/lib/locations/nodes-store';

type VoiceTab = 'voice' | 'recognition' | 'speech' | 'call';
export const useVoiceTab = create<{ tab: VoiceTab; setTab: (tab: VoiceTab) => void }>(set => ({
    tab: 'voice',
    setTab: tab => set({ tab }),
}));

export function useVoiceDetail(active: boolean) {
    const paired = useNodesStore(state => state.nodes.size > 0);
    return useVoiceTab(({ tab }) => paired || !active || tab === 'voice' ? null
        : tab === 'call' ? 'settings.voice.call.title'
        : tab === 'recognition' ? 'settings.voice.page.section.speechRecognition' : 'settings.voice.page.assistant');
}

export function voiceTabForTarget(id: string): VoiceTab | null {
    if (!id.startsWith('voice.')) return null;
    if (id.startsWith('voice.stt-') || id === 'voice.speech-recognition' || id === 'voice.opencode-transcription-model') return 'recognition';
    if (id.startsWith('voice.tts-') || id === 'voice.opencode-speech-model') return 'speech';
    return 'voice';
}

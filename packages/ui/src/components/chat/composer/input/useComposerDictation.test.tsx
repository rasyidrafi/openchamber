import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { installHookTestDom } from '@/components/session/sidebar/test-utils/testDom';
import { readChatDraft, type ChatDraftIdentity } from '@/lib/chatDraftPersistence';
import { I18nProvider, useI18n } from '@/lib/i18n';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { getDeferredSafeStorage } from '@/stores/utils/safeStorage';
import type { ComposerEditorHandle } from '../editor/ComposerEditor';
import { createComposerText } from '../state/composerText';
import { useComposerDraft } from '../state/useComposerDraft';
import { followMovedNewSessionDraft, type DictationOrigin } from '../state/useDictationOrigin';
import { useComposerDictation } from './useComposerDictation';

const inA: ChatDraftIdentity = { runtimeKey: 'runtime-a', directory: '/repo/a', sessionId: 'draft:work-7' };
const inB: ChatDraftIdentity = { ...inA, directory: '/repo/b' };
const newSessionDraft = { ...useSessionUIStore.getState().newSessionDraft, draftId: 7, open: true };

const composerText = createComposerText('');
const sent: Array<string | undefined> = [];
let released = 0;
let dictation: ReturnType<typeof useComposerDictation>;
let dom: ReturnType<typeof installHookTestDom>;
let root: Root;

const setMessage = (text: string) => { composerText.set(text); };
type SubmitOptions = { presetText?: string; delivery?: 'steer' };
const handleSubmitRef = { current: async (options?: SubmitOptions) => { sent.push(options?.presetText); sentOptions.push(options); } };
const sentOptions: Array<SubmitOptions | undefined> = [];
let queued = 0;
let editorText = '';
let queuedText = '';
const handleQueueMessageRef = { current: async () => { queued += 1; queuedText = editorText; } };
const composerRef: React.RefObject<ComposerEditorHandle | null> = { current: {
    getValue: () => editorText,
    getSettledValue: () => editorText,
    replaceRange: (from: number, to: number, text: string) => { editorText = editorText.slice(0, from) + text + editorText.slice(to); },
    waitForPendingInput: async () => 'none' as const,
    focus: () => {},
} as ComposerEditorHandle };
const dictationOriginRef = React.createRef<DictationOrigin>();
const dictationState = {
    dictationOriginRef,
    dictationSendInFlightRef: { current: false },
    dictationSendEndRef: { current: () => { released += 1; } },
};

function Probe({ identity, phase = 'idle', followUpBehavior = 'queue', sessionId = null }: {
    identity: ChatDraftIdentity;
    phase?: 'idle' | 'busy';
    followUpBehavior?: 'queue' | 'steer';
    sessionId?: string | null;
}) {
    const confirmedMentionsRef = React.useRef(new Set<string>());
    const { restoreDraft } = useComposerDraft({
        text: composerText, setMessage, confirmedMentionsRef, identity,
        initialDraft: { text: '', identity: inA },
        newSessionDraftId: newSessionDraft.draftId,
        onNewSessionDraftMoved: (moved) => followMovedNewSessionDraft(dictationOriginRef, moved),
    });
    dictation = useComposerDictation({
        draftText: { composerText, setMessage },
        i18n: useI18n(),
        dictationState,
        editorState: { composerRef },
        draftHistory: { restoreDraft },
        sendHandlers: { handleSubmitRef, handleQueueMessageRef },
        sessionScope: {
            chatDraftIdentity: identity, currentSessionId: sessionId, isBtwActive: false, inputMode: 'normal',
            newSessionDraft, newSessionDraftOpen: true,
        },
        sessionLifecycle: { currentSessionPhase: phase, autoReviewRunning: false },
        queueState: { followUpBehavior },
        sendAvailability: { isPageWaiting: false },
    });
    return null;
}

const render = (identity: ChatDraftIdentity, props?: { phase?: 'idle' | 'busy'; followUpBehavior?: 'queue' | 'steer'; sessionId?: string | null }) =>
    act(() => { root.render(<I18nProvider><Probe identity={identity} {...props} /></I18nProvider>); });

beforeEach(() => {
    getDeferredSafeStorage().removeItem('openchamber.chatDrafts.v2');
    dom = installHookTestDom();
    root = createRoot(dom.container);
    composerText.set('');
    sent.length = 0;
    sentOptions.length = 0;
    queued = 0;
    queuedText = '';
    editorText = 'typed';
    released = 0;
    render(inA);
    composerText.set('typed');
});

afterEach(() => {
    act(() => { root.unmount(); });
    dom.restore();
});

describe('insert and send for a moved new-session draft', () => {
    test('a move after confirming keeps the transcript in the draft without sending', () => {
        dictation.markDictationStart();
        dictation.markDictationSendConfirmed();
        render(inB);
        act(() => { dictation.handleDictationInsertAndSend('dictated'); });

        expect(sent).toEqual([]);
        expect(composerText.get()).toBe('typed dictated ');
        expect(released).toBe(1);
        act(() => { root.render(null); });
        expect(readChatDraft(inB).text).toBe('typed dictated ');
        expect(readChatDraft(inA).text).toBe('');
    });

    test('a move away and back after confirming still keeps the transcript unsent', () => {
        dictation.markDictationStart();
        dictation.markDictationSendConfirmed();
        render(inB);
        render(inA);
        act(() => { dictation.handleDictationInsertAndSend('dictated'); });

        expect(sent).toEqual([]);
        expect(composerText.get()).toBe('typed dictated ');
        expect(released).toBe(1);
    });

    test('a move before confirming sends to the new project', async () => {
        dictation.markDictationStart();
        render(inB);
        dictation.markDictationSendConfirmed();
        await act(async () => { dictation.handleDictationInsertAndSend('dictated'); });

        expect(sent).toEqual(['typed dictated ']);
        expect(released).toBe(1);
    });

    test('an earlier confirmation does not hold a later dictation', async () => {
        dictation.markDictationStart();
        dictation.markDictationSendConfirmed();
        render(inB);
        act(() => { dictation.handleDictationInsertAndSend('first'); });
        dictation.markDictationStart();
        dictation.markDictationSendConfirmed();
        await act(async () => { dictation.handleDictationInsertAndSend('second'); });

        expect(sent).toEqual(['typed first second ']);
    });

    test('idle sends without delivery even when follow-ups queue', async () => {
        await act(async () => { dictation.handleDictationInsertAndSend('dictated'); });

        expect(queued).toBe(0);
        expect(sentOptions).toEqual([{ presetText: 'typed dictated ' }]);
    });

    test('running with queue behavior queues the transcript', async () => {
        render(inA, { phase: 'busy', followUpBehavior: 'queue', sessionId: 'ses_1' });
        await act(async () => { dictation.handleDictationInsertAndSend('dictated'); });

        expect(queued).toBe(1);
        expect(queuedText).toBe('typed dictated ');
        expect(sent).toEqual([]);
        expect(composerText.get()).toBe('typed dictated ');
    });

    test('running with steer behavior steers the transcript', async () => {
        render(inA, { phase: 'busy', followUpBehavior: 'steer', sessionId: 'ses_1' });
        await act(async () => { dictation.handleDictationInsertAndSend('dictated'); });

        expect(queued).toBe(0);
        expect(sentOptions).toEqual([{ presetText: 'typed dictated ', delivery: 'steer' }]);
    });

    test('ctrl+enter flips queue to steer and steer to queue while running', async () => {
        render(inA, { phase: 'busy', followUpBehavior: 'queue', sessionId: 'ses_1' });
        await act(async () => { dictation.handleDictationInsertAndSend('dictated', true); });

        expect(queued).toBe(0);
        expect(sentOptions).toEqual([{ presetText: 'typed dictated ', delivery: 'steer' }]);

        sent.length = 0;
        sentOptions.length = 0;
        render(inA, { phase: 'busy', followUpBehavior: 'steer', sessionId: 'ses_1' });
        await act(async () => { dictation.handleDictationInsertAndSend('more', true); });

        expect(queued).toBe(1);
        expect(sent).toEqual([]);
    });
});

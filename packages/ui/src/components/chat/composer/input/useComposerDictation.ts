import type { useI18n } from '@/lib/i18n';
import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerSessionLifecycle } from './useComposerSessionLifecycle';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerDraftText } from './useComposerDraftText';
import type { useComposerDraftHistory } from './useComposerDraftHistory';
import type { useComposerDictationState } from './useComposerDictationState';
import type { useComposerQueueState } from './useComposerQueueState';
import type { useComposerSendAvailability } from './useComposerSendAvailability';
import type { ComposerSendHandlers } from './composerSendHandlers';
import React from 'react';
import { toast } from '@/components/ui';
import { appendInlineText } from '../../composer/text';
import { followUpQueuesWhenModifierHeld } from '../followUpModifier';
import { useDictationOrigin } from '../../composer/state/useDictationOrigin';
import { useOwnSlotHasComposerRecording } from '@/lib/dictation/composerRecording';

type Dependencies = {
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'setMessage' | 'composerText'>;
    i18n: Pick<ReturnType<typeof useI18n>, 't'>;
    dictationState: Pick<ReturnType<typeof useComposerDictationState>, 'dictationOriginRef' | 'dictationSendEndRef' | 'dictationSendInFlightRef'>;
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerRef'>;
    draftHistory: Pick<ReturnType<typeof useComposerDraftHistory>, 'restoreDraft'>;
    sendHandlers: Pick<ComposerSendHandlers, 'handleSubmitRef' | 'handleQueueMessageRef'>;
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'chatDraftIdentity' | 'currentSessionId' | 'isBtwActive' | 'inputMode' | 'newSessionDraft' | 'newSessionDraftOpen'>;
    sessionLifecycle: Pick<ReturnType<typeof useComposerSessionLifecycle>, 'currentSessionPhase' | 'autoReviewRunning'>;
    queueState: Pick<ReturnType<typeof useComposerQueueState>, 'followUpBehavior'>;
    sendAvailability: Pick<ReturnType<typeof useComposerSendAvailability>, 'isPageWaiting'>;
};

export function useComposerDictation({
    draftText, i18n, dictationState, editorState, draftHistory, sendHandlers, sessionScope,
    sessionLifecycle, queueState, sendAvailability,
}: Dependencies) {
    const { setMessage, composerText } = draftText;
    const { t } = i18n;
    const { dictationOriginRef, dictationSendEndRef, dictationSendInFlightRef } = dictationState;
    const { composerRef } = editorState;
    const { restoreDraft } = draftHistory;
    const { handleSubmitRef, handleQueueMessageRef } = sendHandlers;
    const { chatDraftIdentity, currentSessionId, isBtwActive, inputMode, newSessionDraft, newSessionDraftOpen } = sessionScope;
    const { currentSessionPhase, autoReviewRunning } = sessionLifecycle;
    const { followUpBehavior } = queueState;
    const { isPageWaiting } = sendAvailability;

    const recordingActive = useOwnSlotHasComposerRecording();
    const { markDictationStart, markDictationSendConfirmed, keepTranscriptForOrigin, hasSendTargetMoved } = useDictationOrigin({
        originRef: dictationOriginRef,
        newSessionDraftId: newSessionDraftOpen && !currentSessionId && !isBtwActive ? newSessionDraft.draftId : null,
        identity: chatDraftIdentity,
        restoreDraft,
        onKeptForOrigin: () => {
            toast.info(t('chat.chatInput.toast.dictationKeptForOriginalSession'));
        },
    });

    const insertTranscript = React.useCallback((text: string) => {
        dictationSendEndRef.current?.();
        setMessage(appendInlineText(composerText.get(), text));
        setTimeout(() => {
            composerRef.current?.focus();
        }, 0);
    }, [composerText, setMessage, dictationSendEndRef, composerRef]);

    const handleDictationInsert = React.useCallback((text: string) => {
        if (keepTranscriptForOrigin(text)) return;
        insertTranscript(text);
    }, [insertTranscript, keepTranscriptForOrigin]);

    const handleDictationInsertAndSend = React.useCallback((text: string, modifierHeld = false) => {
        const targetMoved = hasSendTargetMoved();
        if (keepTranscriptForOrigin(text)) return;
        if (targetMoved) {
            insertTranscript(text);
            return;
        }
        const next = appendInlineText(composerText.get(), text);
        setMessage(next);
        dictationSendInFlightRef.current = true;
        const canQueue = !isBtwActive && !isPageWaiting && inputMode === 'normal' && currentSessionId && (currentSessionPhase !== 'idle' || autoReviewRunning);
        const queuesFollowUp = followUpBehavior === 'queue';
        const queuesNow = modifierHeld ? followUpQueuesWhenModifierHeld(queuesFollowUp) : queuesFollowUp;
        if (canQueue && queuesNow) {
            // The queue action reads the editor, which syncs from composerText on the
            // next commit. Wait for that value so it queues the transcript, not an empty draft.
            void (async () => {
                try {
                    for (let attempt = 0; attempt < 3; attempt += 1) {
                        if (composerRef.current?.getSettledValue() === next) break;
                        await composerRef.current?.waitForPendingInput();
                        await new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); });
                    }
                    await handleQueueMessageRef.current();
                } finally {
                    dictationSendEndRef.current?.();
                }
            })();
            return;
        }
        void handleSubmitRef.current(canQueue ? { presetText: next, delivery: 'steer' } : { presetText: next }).finally(() => {
            dictationSendEndRef.current?.();
        });
    }, [keepTranscriptForOrigin, hasSendTargetMoved, insertTranscript, setMessage, composerText, composerRef, handleSubmitRef, handleQueueMessageRef, isBtwActive, isPageWaiting, inputMode, currentSessionId, currentSessionPhase, autoReviewRunning, followUpBehavior, dictationSendEndRef, dictationSendInFlightRef]);

    return {
        handleDictationInsert, handleDictationInsertAndSend, markDictationStart, markDictationSendConfirmed, recordingActive,
    };
}

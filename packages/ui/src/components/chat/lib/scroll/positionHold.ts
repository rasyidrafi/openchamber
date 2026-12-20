import { onEachFrame } from '@/lib/timing/onEachFrame';
import { markMessageFocusShown } from '@/lib/router/messageFocus';
import { ANCHOR_HOLD_MAX_FRAMES, ANCHOR_HOLD_STABLE_FRAMES, highlightLinkedMessage, type PositionTarget, type ViewportAnchorAlignment } from './messageViewportAnchor';

const INPUT_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

export const holdPosition = ({ node, target, first, align, isCurrent, releaseReveal, onInput, onLost, onFinish }: {
    node: HTMLElement;
    target: PositionTarget;
    first: ViewportAnchorAlignment;
    align: () => ViewportAnchorAlignment;
    isCurrent: () => boolean;
    releaseReveal: (() => void) | null;
    onInput: () => void;
    onLost: () => void;
    onFinish: () => void;
}) => {
    const { messageId } = target.anchor;
    const alignedFrames = target.kind === 'unread' ? 1 : 2;
    let frames = 0;
    let stable = first === 'aligned' ? 1 : 0;
    let readyStable = 0;
    let settled = false;
    let finished = false;
    const settle = () => {
        if (settled) return;
        settled = true;
        releaseReveal?.();
        if (target.kind !== 'link') return;
        highlightLinkedMessage(node, messageId);
        markMessageFocusShown(target.request);
    };
    const finish = () => {
        if (finished) return;
        finished = true;
        cancelFrames();
        for (const name of INPUT_EVENTS) node.removeEventListener(name, input);
        onFinish();
    };
    const input = () => {
        onInput();
        finish();
    };
    for (const name of INPUT_EVENTS) node.addEventListener(name, input, { passive: true });
    const step = () => {
        if (!isCurrent()) {
            finish();
            return false;
        }
        const result = align();
        frames += 1;
        stable = result === 'aligned' ? stable + 1 : 0;
        if (stable >= alignedFrames) settle();
        const loading = node.querySelector(`[data-message-id="${CSS.escape(messageId)}"] [data-chat-quote-pending]`) !== null;
        readyStable = result === 'aligned' && !loading ? readyStable + 1 : 0;
        const expired = frames >= ANCHOR_HOLD_MAX_FRAMES;
        if (expired || readyStable >= ANCHOR_HOLD_STABLE_FRAMES || (result === 'missing' && target.kind !== 'link')) {
            if (result !== 'missing') settle();
            finish();
            if (!settled) onLost();
            return false;
        }
        return !finished;
    };
    if (first === 'aligned') settle();
    const cancelFrames = onEachFrame(step);
    return { cancel: finish };
};

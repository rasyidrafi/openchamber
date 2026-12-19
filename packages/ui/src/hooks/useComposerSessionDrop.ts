import React from 'react';
import { isVSCodeRuntime } from '@/lib/desktop';
import { buildSessionLink } from '@/lib/sessionLinks';
import { onNextFrame } from '@/lib/timing/onNextFrame';
import {
    SESSION_DROP_EVENT,
    SESSION_DROP_OVER_ATTRIBUTE,
    parseDroppedSession,
    type SessionDropRef,
} from '@/lib/sessionDrop';
import { appendInlineText, withSessionLinkTrailingSpace } from '../components/chat/composer/text';
import type { ComposerText } from '../components/chat/composer/state/composerText';
import type { ComposerEditorHandle } from '../components/chat/composer/editor/ComposerEditor';

export const useComposerSessionDrop = (
    formRef: React.RefObject<HTMLFormElement | null>,
    setIsSessionDragOver: React.Dispatch<React.SetStateAction<boolean>>,
    isSessionDragOver: boolean,
    canAcceptDropRef: React.RefObject<boolean>,
    editorRef: React.RefObject<ComposerEditorHandle | null>,
    composerText: ComposerText,
    setMessage: (value: string) => void,
): void => {
    React.useEffect(() => {
        const form = formRef.current;
        if (!form) return;
        const syncOver = () => {
            const over = canAcceptDropRef.current && !isVSCodeRuntime()
                && form.hasAttribute(SESSION_DROP_OVER_ATTRIBUTE);
            setIsSessionDragOver((current) => (current === over ? current : over));
        };
        syncOver();
        const observer = new MutationObserver(syncOver);
        observer.observe(form, { attributes: true, attributeFilter: [SESSION_DROP_OVER_ATTRIBUTE] });
        const onSessionDrop = (event: Event) => {
            setIsSessionDragOver(false);
            if (!canAcceptDropRef.current || isVSCodeRuntime()) return;
            // SAFETY: dropSessionAtPoint dispatches this event with a SessionDropRef[] detail.
            const ref = parseDroppedSession((event as CustomEvent<SessionDropRef[]>).detail);
            if (!ref) return;
            const link = buildSessionLink(ref.sessionId);
            const editor = editorRef.current;
            if (!editor) {
                setMessage(appendInlineText(composerText.get(), link));
                return;
            }
            editor.focus();
            const current = composerText.get();
            const { start, end } = editor.getSelection();
            const before = current.slice(0, start);
            const after = current.slice(end);
            const insert = withSessionLinkTrailingSpace(`${before.length > 0 && !/\s$/.test(before) ? ' ' : ''}${link}${after.length > 0 && !/^\s/.test(after) ? ' ' : ''}`, after, []);
            const caret = start + insert.length;
            editor.replaceRange(start, end, insert, caret);
            onNextFrame(() => {
                if (editorRef.current !== editor || editor.isFocused()) return;
                try {
                    editor.focus({ preventScroll: true });
                } catch {
                    editor.focus();
                }
                editor.setSelection(caret, caret);
            });
        };
        form.addEventListener(SESSION_DROP_EVENT, onSessionDrop);
        return () => {
            observer.disconnect();
            form.removeEventListener(SESSION_DROP_EVENT, onSessionDrop);
            setIsSessionDragOver(false);
        };
    }, [formRef, setIsSessionDragOver, canAcceptDropRef, editorRef, composerText, setMessage]);

    React.useEffect(() => {
        if (!isSessionDragOver) return;
        const clear = () => setIsSessionDragOver(false);
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') clear();
        };
        window.addEventListener('pointerup', clear, true);
        window.addEventListener('pointercancel', clear, true);
        window.addEventListener('keydown', onKeyDown, true);
        return () => {
            window.removeEventListener('pointerup', clear, true);
            window.removeEventListener('pointercancel', clear, true);
            window.removeEventListener('keydown', onKeyDown, true);
        };
    }, [isSessionDragOver, setIsSessionDragOver]);
};

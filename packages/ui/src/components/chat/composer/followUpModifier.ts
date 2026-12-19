import React from 'react';

let modifierHeld = false;
const listeners = new Set<() => void>();

const setModifierHeld = (value: boolean): void => {
    if (modifierHeld === value) return;
    modifierHeld = value;
    for (const listener of listeners) listener();
};

const isModifierOnly = (event: Pick<KeyboardEvent, 'key'>): boolean => event.key === 'Control' || event.key === 'Meta';

const hasDocumentFocus = (): boolean => document.hasFocus() && document.visibilityState !== 'hidden';

const getSnapshot = (): boolean => {
    if (!hasDocumentFocus()) return false;
    return modifierHeld;
};

const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    const onKeyDown = (event: KeyboardEvent) => {
        if (isModifierOnly(event)) setModifierHeld(event.ctrlKey || event.metaKey);
    };
    const onKeyUp = (event: KeyboardEvent) => {
        if (isModifierOnly(event)) setModifierHeld(event.ctrlKey || event.metaKey);
    };
    const onBlur = () => setModifierHeld(false);
    const onVisibility = () => {
        if (document.hidden) setModifierHeld(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
        listeners.delete(listener);
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', onBlur);
        document.removeEventListener('visibilitychange', onVisibility);
    };
};

export function useSendModifierHeld(): boolean {
    return React.useSyncExternalStore(subscribe, getSnapshot, () => false);
}

export function followUpQueuesWhenModifierHeld(queuesFollowUp: boolean): boolean {
    return !queuesFollowUp;
}

export function modifierHeldFromEvent(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey'>): boolean {
    return event.ctrlKey || event.metaKey;
}

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import {
    parseDroppedSession,
    parseSessionDragData,
    pointFromActivatorEvent,
    type SessionDragData,
} from './sessionDrop';

const sessionData: SessionDragData = { type: 'session', sessionId: 'ses_a' };

describe('parseSessionDragData', () => {
    test('reads an active session payload', () => {
        expect(parseSessionDragData(sessionData)).toEqual({ sessionId: 'ses_a' });
    });

    test('an archived session cannot be dropped', () => {
        expect(parseSessionDragData({ ...sessionData, archivedBucket: true })).toBeNull();
    });

    test('a row pinned to its place still drops its link', () => {
        expect(parseSessionDragData({ ...sessionData, dragPinnedToPlace: true })).toEqual({ sessionId: 'ses_a' });
    });

    test('rejects other drag kinds and malformed payloads', () => {
        expect(parseSessionDragData(null)).toBeNull();
        expect(parseSessionDragData(undefined)).toBeNull();
        expect(parseSessionDragData({ ...sessionData, sessionId: '' })).toBeNull();
        // SAFETY: a project payload must not parse as a session drag.
        expect(parseSessionDragData({ ...sessionData, type: 'project' as SessionDragData['type'] })).toBeNull();
    });
});

describe('parseDroppedSession', () => {
    test('takes the first well-formed reference', () => {
        expect(parseDroppedSession([{ sessionId: 'ses_a' }, { sessionId: 'ses_b' }]))
            .toEqual({ sessionId: 'ses_a' });
        expect(parseDroppedSession([{ sessionId: '' }, { sessionId: 'ses_b' }])).toEqual({ sessionId: 'ses_b' });
    });

    test('rejects a detail that carries no usable reference', () => {
        expect(parseDroppedSession([])).toBeNull();
    });
});

describe('pointFromActivatorEvent', () => {
    let restore: () => Promise<void>;

    beforeEach(async () => {
        const dom = new Window({ url: 'http://localhost' });
        const originals = new Map<string, PropertyDescriptor | undefined>();
        for (const [name, value] of Object.entries({
            document: dom.document,
            MouseEvent: dom.MouseEvent, TouchEvent: dom.TouchEvent, Touch: dom.Touch,
        })) {
            originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
            Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
        }
        restore = async () => {
            for (const [name, descriptor] of originals) {
                if (descriptor) Object.defineProperty(globalThis, name, descriptor);
                else Reflect.deleteProperty(globalThis, name);
            }
            await dom.happyDOM.close();
        };
    });

    afterEach(async () => {
        await restore();
    });

    test('adds the drag delta to the mouse position', () => {
        expect(pointFromActivatorEvent(new MouseEvent('mousedown', { clientX: 10, clientY: 20 }), { x: 5, y: -3 })).toEqual({ x: 15, y: 17 });
        expect(pointFromActivatorEvent(new MouseEvent('mousedown', { clientX: 10, clientY: 20 }))).toEqual({ x: 10, y: 20 });
    });

    test('a touch activator reads its first touch point', () => {
        const touch = new Touch({ identifier: 1, target: document.body, clientX: 10, clientY: 20 });
        const started = new TouchEvent('touchstart', { touches: [touch] });
        const ended = new TouchEvent('touchend', { touches: [], changedTouches: [touch] });
        expect(pointFromActivatorEvent(started, { x: 5, y: -3 })).toEqual({ x: 15, y: 17 });
        expect(pointFromActivatorEvent(ended)).toEqual({ x: 10, y: 20 });
    });

    test('a keyboard drag has no pointer and reads as no point', () => {
        expect(pointFromActivatorEvent(null)).toBeNull();
    });
});

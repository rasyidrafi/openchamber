import { z } from 'zod';

export const SESSION_DROP_EVENT = 'openchamber-session-drop';
export const SESSION_DROP_TARGET_ATTRIBUTE = 'data-session-drop-target';
export const SESSION_DROP_OVER_ATTRIBUTE = 'data-session-drop-over';

const sessionRefSchema = z.object({ sessionId: z.string().min(1) });

export type SessionDropRef = { readonly sessionId: string };

type SessionDropPoint = { readonly x: number; readonly y: number };

export type SessionDragData = {
    readonly type: 'session';
    readonly sessionId: string;
    readonly archivedBucket?: boolean;
    readonly noComposerDrop?: boolean;
    readonly dragPinnedToPlace?: boolean;
};

const sessionDragDataSchema = z.object({
    type: z.literal('session'),
    sessionId: z.string().min(1),
    archivedBucket: z.boolean().optional(),
    noComposerDrop: z.boolean().optional(),
    dragPinnedToPlace: z.boolean().optional(),
});

export const parseSessionDragData = (data: SessionDragData | null | undefined): SessionDropRef | null => {
    if (!data) return null;
    const parsed = sessionDragDataSchema.safeParse(data);
    return parsed.success && parsed.data.archivedBucket !== true
        ? { sessionId: parsed.data.sessionId }
        : null;
};

export const parseDroppedSession = (detail: SessionDropRef[]): SessionDropRef | null => {
    for (const entry of detail) {
        const parsed = sessionRefSchema.safeParse(entry);
        if (parsed.success) return parsed.data;
    }
    return null;
};

const pointOf = (value: { readonly clientX: number; readonly clientY: number } | null | undefined): SessionDropPoint | null => (
    value ? { x: value.clientX, y: value.clientY } : null
);

export const pointFromActivatorEvent = (
    event: MouseEvent | TouchEvent | null,
    delta?: { readonly x: number; readonly y: number } | null,
): SessionDropPoint | null => {
    if (!event) return null;
    const touchPoint = 'touches' in event ? pointOf(event.touches[0] ?? event.changedTouches[0]) : null;
    const point = touchPoint ?? ('clientX' in event ? pointOf(event) : null);
    return point === null ? null : { x: point.x + (delta?.x ?? 0), y: point.y + (delta?.y ?? 0) };
};

const dropTargetAt = (point: SessionDropPoint): HTMLElement | null => (
    globalThis.document?.elementFromPoint?.(point.x, point.y)
        ?.closest<HTMLElement>(`[${SESSION_DROP_TARGET_ATTRIBUTE}]`) ?? null
);

export const dropSessionAtPoint = (point: SessionDropPoint, ref: SessionDropRef): boolean => {
    const target = dropTargetAt(point);
    if (!target) return false;
    target.dispatchEvent(new CustomEvent(SESSION_DROP_EVENT, { detail: [ref] }));
    return true;
};

let lastOutsidePoint: SessionDropPoint | null = null;

export const isSessionDragInList = (): boolean => lastOutsidePoint === null;

export const recordSessionDragPoint = (point: SessionDropPoint | null): void => {
    lastOutsidePoint = point;
};

export const takeSessionDragPoint = (): SessionDropPoint | null => {
    const point = lastOutsidePoint;
    lastOutsidePoint = null;
    return point;
};

let overTarget: HTMLElement | null = null;

export const markSessionDropTarget = (point: SessionDropPoint): void => {
    const target = dropTargetAt(point);
    if (target === overTarget) return;
    overTarget?.removeAttribute(SESSION_DROP_OVER_ATTRIBUTE);
    target?.setAttribute(SESSION_DROP_OVER_ATTRIBUTE, 'true');
    overTarget = target;
};

export const clearSessionDropMark = (): void => {
    overTarget?.removeAttribute(SESSION_DROP_OVER_ATTRIBUTE);
    overTarget = null;
};

import { describe, expect, test } from 'bun:test';
import type { Active, ClientRect } from '@dnd-kit/core';
import { deliverDraggedSessionDrop, keepRowInList, ROW_DRAG_AUTO_SCROLL } from './rowDrag';
import { takeSessionDragPoint, type SessionDragData } from '@/lib/sessionDrop';

const rect = (top: number, height = 28): ClientRect => ({ top, bottom: top + height, left: 0, right: 240, width: 240, height });

const move = (y: number, x = 30) => keepRowInList({
  transform: { x, y, scaleX: 1, scaleY: 1 },
  active: { id: 'row', data: { current: {} }, rect: { current: { initial: rect(300), translated: null } } } satisfies Active,
  activatorEvent: null,
  activeNodeRect: null,
  containerNodeRect: null,
  draggingNodeRect: null,
  over: null,
  overlayNodeRect: null,
  scrollableAncestors: [],
  scrollableAncestorRects: [rect(100, 600)],
  windowRect: null,
});

describe('keepRowInList', () => {
  test('a lifted row moves straight up and down', () => {
    expect(move(50)).toMatchObject({ x: 0, y: 50 });
  });

  test('no further than the list, measured from where it was picked up', () => {
    expect(move(-500).y).toBe(-200);
    expect(move(500).y).toBe(372);
  });
});

const sessionMove = (data: SessionDragData, clientX: number, clientY = 300, transformY = 0) => keepRowInList({
  transform: { x: 0, y: transformY, scaleX: 1, scaleY: 1 },
  active: {
    id: 'row',
    data: { current: data },
    rect: { current: { initial: rect(300), translated: null } },
  } satisfies Active,
  // SAFETY: fake activator event carrying only the coordinates pointFromActivatorEvent reads.
  activatorEvent: Object.assign(new Event('mousedown'), { clientX, clientY }) as MouseEvent,
  activeNodeRect: null,
  containerNodeRect: null,
  draggingNodeRect: null,
  over: null,
  overlayNodeRect: null,
  scrollableAncestors: [],
  scrollableAncestorRects: [rect(100, 600)],
  windowRect: null,
});

const sessionData: SessionDragData = { type: 'session', sessionId: 'ses_a' };

describe('keepRowInList session drop', () => {
  test('inside the list the title tracks the pointer', () => {
    expect(sessionMove(sessionData, 120, 300, 40)).toMatchObject({ x: 120, y: 40 });
    expect(takeSessionDragPoint()).toBeNull();
  });

  test('outside the list the title follows the pointer and records the release point', () => {
    const result = sessionMove(sessionData, 300, 300, 40);
    expect(result).toMatchObject({ x: 300, y: 40 });
    expect(takeSessionDragPoint()).toEqual({ x: 300, y: 340 });
  });

  test('a no-composer-drop row stays clamped even outside', () => {
    const result = sessionMove({ ...sessionData, noComposerDrop: true }, 300, 300, 40);
    expect(result.y).toBe(40);
    expect(takeSessionDragPoint()).toBeNull();
  });

  test('an archived row stays clamped even outside', () => {
    const result = sessionMove({ ...sessionData, archivedBucket: true }, 300, 300, 40);
    expect(result.y).toBe(40);
    expect(takeSessionDragPoint()).toBeNull();
  });

  test('dragging to the composer stops edge scrolling and returning cancels the drop', () => {
    const data = { ...sessionData, dragPinnedToPlace: true };
    expect(sessionMove(data, 300, 300, 395)).toMatchObject({ x: 300, y: 395 });
    expect(ROW_DRAG_AUTO_SCROLL.canScroll()).toBe(false);
    sessionMove(data, 120);
    expect(ROW_DRAG_AUTO_SCROLL.canScroll()).toBe(true);
    expect(takeSessionDragPoint()).toBeNull();
  });

  test('delivering with no recorded outside point does nothing', () => {
    expect(deliverDraggedSessionDrop({ data: { current: sessionData } })).toBe(false);
  });
});

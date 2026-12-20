import type React from 'react';
import {
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type AutoScrollOptions,
  type MouseSensorOptions,
  type Modifier,
  type TouchSensorOptions,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import {
  clearSessionDropMark,
  dropSessionAtPoint,
  isSessionDragInList,
  markSessionDropTarget,
  pointFromActivatorEvent,
  recordSessionDragPoint,
  parseSessionDragData,
  takeSessionDragPoint,
  type SessionDragData,
} from '@/lib/sessionDrop';
import { fillStuckZoneHeaders } from './projects/zoneHeaderHosts';

const ROW_CONTROLS = 'button, a[href], input, textarea, select, [role="switch"], [role="checkbox"], [role="menuitem"], [contenteditable="true"], [contenteditable="plaintext-only"], [data-row-no-drag]';

const pressLiftsRow = (event: React.SyntheticEvent): boolean => {
  if (!(event.target instanceof Element)) return true;
  const control = event.target.closest(ROW_CONTROLS);
  return control === null
    || control.hasAttribute('data-row-drag')
    || control === event.currentTarget
    || (event.currentTarget instanceof Element && control.contains(event.currentTarget));
};

class RowMouseSensor extends MouseSensor {
  static activators = [{
    eventName: 'onMouseDown' as const,
    handler: (event: React.MouseEvent, { onActivation }: MouseSensorOptions): boolean => {
      if (event.nativeEvent.button !== 0 || !pressLiftsRow(event)) return false;
      onActivation?.({ event: event.nativeEvent });
      return true;
    },
  }];
}

class RowTouchSensor extends TouchSensor {
  static activators = [{
    eventName: 'onTouchStart' as const,
    handler: (event: React.TouchEvent, { onActivation }: TouchSensorOptions): boolean => {
      if (event.nativeEvent.touches.length > 1 || !pressLiftsRow(event)) return false;
      onActivation?.({ event: event.nativeEvent });
      return true;
    },
  }];
}

export const useRowDragSensors = ({ keyboard = false }: { keyboard?: boolean } = {}) => {
  const mouse = useSensor(RowMouseSensor, { activationConstraint: { distance: 4 } });
  const touch = useSensor(RowTouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } });
  const keys = useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates });
  return useSensors(mouse, touch, keyboard ? keys : null);
};

export const keepRowInList: Modifier = ({ transform, active, activeNodeRect, overlayNodeRect, activatorEvent, scrollableAncestorRects }) => {
  const list = scrollableAncestorRects[0];
  const picked = active?.rect.current.initial;
  if (!picked || !list) return { ...transform, x: 0 };
  // SAFETY: sidebar drag payloads are created by this sidebar's own rows.
  const data = active?.data.current as SessionDragData | undefined;
  const ref = parseSessionDragData(data);
  // SAFETY: the row sensors activate from mouse and touch events only.
  const point = ref && !data?.noComposerDrop ? pointFromActivatorEvent(activatorEvent as MouseEvent | TouchEvent | null, transform) : null;
  const outside = point !== null && (point.x < list.left || point.x > list.right);
  if (outside && point) {
    recordSessionDragPoint(point);
    markSessionDropTarget(point);
  } else {
    recordSessionDragPoint(null);
    clearSessionDropMark();
  }
  if (point) {
    const row = activeNodeRect ?? picked;
    const previewBottom = Math.max(point.y, (overlayNodeRect?.height ?? 0) + 8);
    return { ...transform, x: point.x - row.left, y: previewBottom - row.top };
  }
  if (data?.dragPinnedToPlace && ref) return { ...transform, x: 0, y: 0 };
  const y = Math.min(Math.max(transform.y, list.top - picked.top), list.bottom - picked.bottom);
  return { ...transform, x: 0, y };
};

export const cancelDraggedSessionDrop = (): void => {
  takeSessionDragPoint();
  clearSessionDropMark();
};

export const deliverDraggedSessionDrop = (active: { data: { current?: object } } | null): boolean => {
  // SAFETY: sidebar drag payloads are created by this sidebar's own rows.
  const data = active?.data.current as SessionDragData | undefined;
  const ref = parseSessionDragData(data);
  const point = takeSessionDragPoint();
  clearSessionDropMark();
  if (!ref || data?.noComposerDrop === true || !point) return false;
  return dropSessionAtPoint(point, ref);
};

export const ROW_DRAG_AUTO_SCROLL = { threshold: { x: 0, y: 0.08 }, acceleration: 8, canScroll: isSessionDragInList } satisfies AutoScrollOptions;

export const ROW_SORT_TRANSITION = { duration: 160, easing: 'cubic-bezier(0.25, 1, 0.5, 1)' };

export const copyDragSource = (data: { element?: () => HTMLElement | null } | undefined): Element | null => {
  const source = data?.element?.();
  const copy = source?.cloneNode(true);
  if (!source || !(copy instanceof Element)) return null;
  fillStuckZoneHeaders(source, copy);
  for (const element of [copy, ...copy.querySelectorAll('[id]')]) element.removeAttribute('id');
  return copy;
};

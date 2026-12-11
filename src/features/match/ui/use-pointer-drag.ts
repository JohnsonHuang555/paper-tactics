'use client';
/**
 * Desktop drag (mouse only, Phase 3B §13; lifecycle Phase 3B.1 F02). Touch never drags: on
 * phones the hand scrolls and cards / units are tapped.
 *
 * Each drag is a DragTracker session bound to its pointer id and to the view identity at drag
 * start. It is cancelled — ghost removed, global listeners removed, `onCancel` called, never
 * `onDrop` — on Escape, pointercancel, window blur / hidden tab, unmount, and as soon as the
 * shown view changes (new view version, stream, viewer: turn end, timeout, reset, hand-over).
 * The click that follows a drag gesture is swallowed so one gesture never acts twice.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Position } from '../../../game/domain/position';
import { DragTracker } from './model/drag-session';
import { beginOperation, type OperationOrigin, type ViewIdentity } from './model/intent';

export interface DragState<T> {
  readonly item: T;
  readonly x: number;
  readonly y: number;
  readonly hot: Position | null;
}

export function cellAt(x: number, y: number): Position | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-cell]');
  if (el == null) return null;
  const cx = Number(el.dataset['x']);
  const cy = Number(el.dataset['y']);
  return Number.isInteger(cx) && Number.isInteger(cy) ? { x: cx, y: cy } : null;
}

export interface DragHandlers<T> {
  /** The drag became visible (threshold crossed): e.g. select the card. */
  readonly onStart: (item: T, origin: OperationOrigin) => void;
  /** Released over `cell` (null = outside the board) with the ORIGIN of the drag. */
  readonly onDrop: (item: T, cell: Position | null, origin: OperationOrigin) => void;
  /** Cancelled: restore the previous state (nothing is consumed). */
  readonly onCancel: (item: T) => void;
}

export function usePointerDrag<T>(
  identity: ViewIdentity,
  nextId: () => string,
  handlers: DragHandlers<T>,
) {
  const [drag, setDrag] = useState<DragState<T> | null>(null);
  const h = useRef(handlers);
  const id = useRef(identity);
  const tracker = useRef(new DragTracker<T>());
  const swallow = useRef(false);
  const detach = useRef<(() => void) | null>(null);
  useEffect(() => {
    h.current = handlers;
    id.current = identity;
  });

  const swallowNextClick = () => {
    swallow.current = true;
    window.setTimeout(() => {
      swallow.current = false;
    }, 0);
  };

  const cancel = useCallback(() => {
    detach.current?.();
    const r = tracker.current.cancel();
    setDrag(null);
    if (r.kind === 'CANCELLED') {
      swallowNextClick();
      h.current.onCancel(r.item);
    }
  }, []);

  // the shown view moved on → a drag of the old view is cancelled at once
  useEffect(() => {
    if (tracker.current.isStale(identity)) cancel();
  }, [identity.eventStream, identity.viewer, identity.viewVersion, identity, cancel]);

  // unmount: listeners and session never outlive the component
  useEffect(
    () => () => {
      detach.current?.();
      tracker.current.cancel();
    },
    [],
  );

  const begin = useCallback(
    (item: T, ev: React.PointerEvent) => {
      if (ev.pointerType !== 'mouse' || ev.button !== 0) return;
      const origin = beginOperation(id.current, nextId);
      if (!tracker.current.begin(ev.pointerId, item, origin, ev.clientX, ev.clientY)) return;
      const move = (e: PointerEvent) => {
        const r = tracker.current.move(e.pointerId, e.clientX, e.clientY);
        if (r === 'IGNORED' || r === 'PENDING') return;
        if (r === 'STARTED') h.current.onStart(item, origin);
        setDrag({ item, x: e.clientX, y: e.clientY, hot: cellAt(e.clientX, e.clientY) });
      };
      const up = (e: PointerEvent) => {
        const r = tracker.current.end(e.pointerId, id.current);
        if (r.kind === 'IGNORED') return;
        detach.current?.();
        setDrag(null);
        if (r.kind === 'CLICK') return;
        swallowNextClick();
        if (r.kind === 'DROP') h.current.onDrop(r.item, cellAt(e.clientX, e.clientY), r.origin);
        else h.current.onCancel(r.item);
      };
      const pointerCancel = (e: PointerEvent) => {
        if (tracker.current.session?.pointerId === e.pointerId) cancel();
      };
      const key = (e: KeyboardEvent) => {
        if (e.key === 'Escape') cancel();
      };
      const blur = () => {
        cancel();
      };
      const hidden = () => {
        if (document.visibilityState === 'hidden') cancel();
      };
      detach.current?.();
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', pointerCancel);
      window.addEventListener('keydown', key);
      window.addEventListener('blur', blur);
      document.addEventListener('visibilitychange', hidden);
      detach.current = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', pointerCancel);
        window.removeEventListener('keydown', key);
        window.removeEventListener('blur', blur);
        document.removeEventListener('visibilitychange', hidden);
        detach.current = null;
      };
    },
    [nextId, cancel],
  );

  /** True right after a drag ended: the synthetic click of that gesture must be ignored. */
  const clickSwallowed = useCallback(() => swallow.current, []);
  return { drag, begin, cancel, clickSwallowed };
}

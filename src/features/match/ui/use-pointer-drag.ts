'use client';
/**
 * Desktop drag (mouse only, Phase 3B §13). Touch never drags: on phones the hand scrolls and
 * cards / units are tapped. A drag that ends outside a legal cell is reported with cell = null
 * (the caller restores the previous state: an illegal drop consumes nothing). The click that
 * follows a drag is swallowed so one gesture never acts twice.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Position } from '../../../game/domain/position';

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

export function usePointerDrag<T>(handlers: {
  readonly onStart: (item: T) => void;
  readonly onDrop: (item: T, cell: Position | null) => void;
}) {
  const [drag, setDrag] = useState<DragState<T> | null>(null);
  const h = useRef(handlers);
  useEffect(() => {
    h.current = handlers;
  });
  const swallow = useRef(false);
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);

  const begin = useCallback((item: T, ev: React.PointerEvent) => {
    if (ev.pointerType !== 'mouse' || ev.button !== 0) return;
    const sx = ev.clientX;
    const sy = ev.clientY;
    let started = false;
    const move = (e: PointerEvent) => {
      if (!started) {
        if (Math.hypot(e.clientX - sx, e.clientY - sy) < 6) return;
        started = true;
        h.current.onStart(item);
      }
      setDrag({ item, x: e.clientX, y: e.clientY, hot: cellAt(e.clientX, e.clientY) });
    };
    const end = (e: PointerEvent, cancelled: boolean) => {
      cleanup.current?.();
      if (!started) return;
      swallow.current = true;
      window.setTimeout(() => {
        swallow.current = false;
      }, 0);
      setDrag(null);
      h.current.onDrop(item, cancelled ? null : cellAt(e.clientX, e.clientY));
    };
    const up = (e: PointerEvent) => {
      end(e, false);
    };
    const cancel = (e: PointerEvent) => {
      end(e, true);
    };
    cleanup.current?.();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    cleanup.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      cleanup.current = null;
    };
  }, []);

  /** True right after a drag ended: the synthetic click of that gesture must be ignored. */
  const clickSwallowed = useCallback(() => swallow.current, []);
  return { drag, begin, clickSwallowed };
}

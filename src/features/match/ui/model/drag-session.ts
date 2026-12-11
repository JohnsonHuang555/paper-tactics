/**
 * Phase 3B.1 F02 — an explicit drag session: the dragged item, the pointer that owns it, the
 * operation origin (view identity at drag start) and its phase. The React hook only feeds DOM
 * events into this state machine; every rule about WHEN a drag may still drop lives here:
 *  - only the pointer that started the session moves / ends it (other pointers are ignored);
 *  - a second pointer cannot start another session while one exists;
 *  - a drop is delivered only once, only after the movement threshold, and only while the
 *    origin still matches the shown view (stream, viewer, view version); otherwise it cancels;
 *  - cancel (Escape, pointercancel, blur, unmount, view change, timeout, reset) never drops.
 */
import { intentIsCurrent, type OperationOrigin, type ViewIdentity } from './intent';

export type DragPhase = 'PENDING' | 'DRAGGING';

export interface DragSession<T> {
  readonly phase: DragPhase;
  readonly pointerId: number;
  readonly item: T;
  readonly origin: OperationOrigin;
  readonly x: number;
  readonly y: number;
  readonly startX: number;
  readonly startY: number;
}

export type DragEnd<T> =
  | { readonly kind: 'DROP'; readonly item: T; readonly origin: OperationOrigin }
  | { readonly kind: 'CANCELLED'; readonly item: T }
  | { readonly kind: 'CLICK' }
  | { readonly kind: 'IGNORED' };

export class DragTracker<T> {
  private s: DragSession<T> | null = null;

  constructor(private readonly threshold = 6) {}

  get session(): DragSession<T> | null {
    return this.s;
  }

  /** Start tracking a pointer (not yet a drag). Refused while another session exists. */
  begin(pointerId: number, item: T, origin: OperationOrigin, x: number, y: number): boolean {
    if (this.s !== null) return false;
    this.s = { phase: 'PENDING', pointerId, item, origin, x, y, startX: x, startY: y };
    return true;
  }

  /** 'STARTED' exactly once when the threshold is crossed; other pointers are 'IGNORED'. */
  move(pointerId: number, x: number, y: number): 'IGNORED' | 'PENDING' | 'STARTED' | 'MOVED' {
    const s = this.s;
    if (s === null || s.pointerId !== pointerId) return 'IGNORED';
    if (s.phase === 'PENDING') {
      if (Math.hypot(x - s.startX, y - s.startY) < this.threshold) return 'PENDING';
      this.s = { ...s, phase: 'DRAGGING', x, y };
      return 'STARTED';
    }
    this.s = { ...s, x, y };
    return 'MOVED';
  }

  /** Pointer released: DROP only for a real drag whose origin is still current. */
  end(pointerId: number, current: ViewIdentity): DragEnd<T> {
    const s = this.s;
    if (s === null || s.pointerId !== pointerId) return { kind: 'IGNORED' };
    this.s = null;
    if (s.phase === 'PENDING') return { kind: 'CLICK' };
    if (!this.originCurrent(s.origin, current)) return { kind: 'CANCELLED', item: s.item };
    return { kind: 'DROP', item: s.item, origin: s.origin };
  }

  /** Cancel whatever is in progress (never drops). Returns the item if a drag was visible. */
  cancel(): DragEnd<T> {
    const s = this.s;
    this.s = null;
    if (s === null) return { kind: 'IGNORED' };
    return s.phase === 'DRAGGING' ? { kind: 'CANCELLED', item: s.item } : { kind: 'CLICK' };
  }

  /** The shown view moved on (turn / timeout / reset / viewer switch): the session is stale. */
  isStale(current: ViewIdentity): boolean {
    return this.s !== null && !this.originCurrent(this.s.origin, current);
  }

  private originCurrent(o: OperationOrigin, current: ViewIdentity): boolean {
    return intentIsCurrent({ ...o, stream: o.eventStream, action: null }, current);
  }
}

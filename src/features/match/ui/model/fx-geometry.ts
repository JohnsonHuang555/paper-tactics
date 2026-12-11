/**
 * Phase 3C F10 — animation coordinates that survive layout shift, scroll, resize, rotation and
 * hand scrolling:
 *  - board effects are positioned in BOARD-RELATIVE percentages (cell col / row of the
 *    viewer's orientation), so they move with the board whatever happens around it;
 *  - the only viewport-space effect (a card flying from the hand to the board) reads both
 *    rectangles at the moment it starts (`flyVector`) — no coordinate is cached.
 */
import type { Position } from '../../../../game/domain/position';
import type { ViewerKey } from '../../runtime/runtime-types';
import type { ScreenRect } from '../../store/presentation-store';
import { toScreen, type BoardSize } from './board-coords';

export const BOARD: BoardSize = { width: 7, height: 7 };

/** Top-left of a cell in % of the board (for absolutely positioned effect elements). */
export function cellPercent(p: Position, viewer: ViewerKey, size: BoardSize = BOARD) {
  const s = toScreen(p, viewer, size);
  return { left: (100 * s.col) / size.width, top: (100 * s.row) / size.height };
}

/** Screen delta between two cells in CELLS (for translate(… × 100%) on a cell-sized element). */
export function cellDelta(a: Position, b: Position, viewer: ViewerKey, size: BoardSize = BOARD) {
  const sa = toScreen(a, viewer, size);
  const sb = toScreen(b, viewer, size);
  return { dx: sb.col - sa.col, dy: sb.row - sa.row };
}

/** Angle (deg, 0 = right, clockwise) of the screen vector a → b, e.g. for an arrow. */
export function angleDeg(a: Position, b: Position, viewer: ViewerKey): number {
  const d = cellDelta(a, b, viewer);
  return (Math.atan2(d.dy, d.dx) * 180) / Math.PI;
}

/** Card flight from the hand rect to a target rect, both read NOW (viewport px). */
export function flyVector(from: ScreenRect, to: ScreenRect) {
  const fx = from.left + from.width / 2;
  const fy = from.top + from.height / 2;
  const tx = to.left + to.width / 2;
  const ty = to.top + to.height / 2;
  return { startX: fx, startY: fy, dx: tx - fx, dy: ty - fy };
}

/** A DOMRect-like value → plain ScreenRect (copy; never keep a live reference). */
export const toScreenRect = (r: {
  left: number;
  top: number;
  width: number;
  height: number;
}): ScreenRect => ({
  left: r.left,
  top: r.top,
  width: r.width,
  height: r.height,
});

export interface ViewportState {
  readonly w: number;
  readonly h: number;
  readonly sx: number;
  readonly sy: number;
}

/**
 * Phase 3C.1 F06: is a hand rect captured under `saved` still meaningful in `now`? A resize,
 * rotation or scroll beyond `tolerance` px since the capture means the start point moved: the
 * flight is skipped (the stamp and the combat effects stay — they are board-relative).
 */
export function flightStillValid(
  saved: ViewportState | null,
  now: ViewportState,
  tolerance = 24,
): boolean {
  if (saved === null) return true;
  return (
    saved.w === now.w &&
    saved.h === now.h &&
    Math.abs(saved.sx - now.sx) <= tolerance &&
    Math.abs(saved.sy - now.sy) <= tolerance
  );
}

/** A WAAPI keyframe (structural, so this module needs no DOM typings). */
export type FxKeyframe = Record<string, string | number>;

/**
 * Phase 3D F09: keyframes of a melee / charge lunge. The animation runs with linear timing and
 * per-segment easing, so the peak (the hit) is exactly at `impact` (fraction of the duration) —
 * the moment the DAMAGE step starts — whatever easing the segments use.
 */
export function lungeKeyframes(
  dx: number,
  dy: number,
  reach: number,
  impact: number,
  charge: boolean,
): FxKeyframe[] {
  const out = charge ? 'cubic-bezier(.55,0,.6,1)' : 'cubic-bezier(.3,.9,.4,1.15)';
  return [
    { transform: 'translate(0, 0)', offset: 0, easing: out },
    {
      transform: `translate(${String(dx * reach * 100)}%, ${String(dy * reach * 100)}%)`,
      offset: impact,
      easing: 'ease-out',
    },
    { transform: 'translate(0, 0)', offset: 1 },
  ];
}

/** Arrow: flies in (ease-in) and arrives exactly at `impact`, then fades on the target. */
export function arrowKeyframes(dx: number, dy: number, impact: number): FxKeyframe[] {
  const at = `translate(${String(dx * 100)}%, ${String(dy * 100)}%)`;
  return [
    { transform: 'translate(0, 0)', opacity: 1, offset: 0, easing: 'ease-in' },
    { transform: at, opacity: 1, offset: impact },
    { transform: at, opacity: 0, offset: 1 },
  ];
}

/** The slash CSS keyframes are centred at 45 % of the effect; shift them onto the impact. */
export const SLASH_CENTER = 0.45;
export function slashDelayMs(impact: number, ms: number): number {
  return Math.max(0, Math.round((impact - SLASH_CENTER) * ms));
}

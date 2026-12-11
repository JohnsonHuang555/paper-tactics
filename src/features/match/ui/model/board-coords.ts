/**
 * Board orientation (Phase 3B §8): the viewer's own army is always at the BOTTOM of the screen.
 * Engine world coordinates (x right, y from seat 0's home row 0 to seat 1's home row H-1) are
 * never changed; the UI maps them to screen cells (col left→right, row top→bottom).
 *
 *   seat 0 / spectator: col = x,         row = H-1-y   (seat 0 home row at the bottom)
 *   seat 1:             col = W-1-x,     row = y       (a 180° rotation: seat 1 home at bottom)
 */
import type { Position } from '../../../../game/domain/position';
import type { ViewerKey } from '../../runtime/runtime-types';

export interface BoardSize {
  readonly width: number;
  readonly height: number;
}
export interface ScreenCell {
  readonly col: number;
  readonly row: number;
}

/** True when the viewer sees the board rotated by 180° (seat 1). */
export const isRotated = (viewer: ViewerKey): boolean => viewer === 1;

export function toScreen(p: Position, viewer: ViewerKey, size: BoardSize): ScreenCell {
  return isRotated(viewer)
    ? { col: size.width - 1 - p.x, row: p.y }
    : { col: p.x, row: size.height - 1 - p.y };
}

export function toWorld(c: ScreenCell, viewer: ViewerKey, size: BoardSize): Position {
  return isRotated(viewer)
    ? { x: size.width - 1 - c.col, y: c.row }
    : { x: c.col, y: size.height - 1 - c.row };
}

/** Screen cells in reading order (row by row), each with its world position. */
export function screenCells(
  viewer: ViewerKey,
  size: BoardSize,
): readonly { readonly screen: ScreenCell; readonly world: Position }[] {
  const out: { screen: ScreenCell; world: Position }[] = [];
  for (let row = 0; row < size.height; row += 1)
    for (let col = 0; col < size.width; col += 1) {
      const screen = { col, row };
      out.push({ screen, world: toWorld(screen, viewer, size) });
    }
  return out;
}

/** File letters / rank numbers as the viewer reads them (labels follow world coordinates). */
export function axisLabels(
  viewer: ViewerKey,
  size: BoardSize,
): { readonly files: readonly string[]; readonly ranks: readonly string[] } {
  const files: string[] = [];
  const ranks: string[] = [];
  for (let col = 0; col < size.width; col += 1)
    files.push(String.fromCharCode(65 + toWorld({ col, row: 0 }, viewer, size).x));
  for (let row = 0; row < size.height; row += 1)
    ranks.push(String(toWorld({ col: 0, row }, viewer, size).y + 1));
  return { files, ranks };
}

export const samePos = (a: Position, b: Position): boolean => a.x === b.x && a.y === b.y;
export const posKey = (p: Position): string => `${p.x},${p.y}`;

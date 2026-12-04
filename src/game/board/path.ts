import type { Position } from '../domain/position';

/**
 * Cells entered when travelling in a straight line from `from` to `to`
 * (excluding `from`, including `to`). Straight = same row, same column, or an
 * exact diagonal. Returns null for non-straight pairs or identical positions.
 * Pure geometry: does not look at the board.
 */
export function getStraightLinePath(from: Position, to: Position): Position[] | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return null;
  if (dx !== 0 && dy !== 0 && Math.abs(dx) !== Math.abs(dy)) return null;
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const path: Position[] = [];
  for (let i = 1; i <= steps; i += 1) path.push({ x: from.x + sx * i, y: from.y + sy * i });
  return path;
}

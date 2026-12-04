import type { Position } from '../domain/position';
import { comparePositions } from '../domain/position';

export interface BoardSize {
  readonly width: number;
  readonly height: number;
}

type Vector = readonly [number, number];

/** Fixed direction order → stable query results (then sorted by y, x anyway). */
export const ORTHOGONAL_DIRECTIONS: readonly Vector[] = Object.freeze([
  [0, 1],
  [-1, 0],
  [1, 0],
  [0, -1],
] as const);

export const DIAGONAL_DIRECTIONS: readonly Vector[] = Object.freeze([
  [-1, 1],
  [1, 1],
  [-1, -1],
  [1, -1],
] as const);

export const EIGHT_DIRECTIONS: readonly Vector[] = Object.freeze([
  ...ORTHOGONAL_DIRECTIONS,
  ...DIAGONAL_DIRECTIONS,
]);

/** Structurally a Position with finite integer coordinates (no NaN/Infinity/fractions). */
export function isWellFormedPosition(value: unknown): value is Position {
  if (value === null || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return Number.isInteger(v['x']) && Number.isInteger(v['y']);
}

export function isInsideBoard(p: Position, board: BoardSize): boolean {
  return (
    Number.isInteger(p.x) &&
    Number.isInteger(p.y) &&
    p.x >= 0 &&
    p.y >= 0 &&
    p.x < board.width &&
    p.y < board.height
  );
}

export function isSamePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y;
}

function neighbors(p: Position, board: BoardSize, dirs: readonly Vector[]): Position[] {
  const out: Position[] = [];
  for (const [dx, dy] of dirs) {
    const n = { x: p.x + dx, y: p.y + dy };
    if (isInsideBoard(n, board)) out.push(n);
  }
  return out.sort(comparePositions);
}

export function getOrthogonalNeighbors(p: Position, board: BoardSize): Position[] {
  return neighbors(p, board, ORTHOGONAL_DIRECTIONS);
}

export function getDiagonalNeighbors(p: Position, board: BoardSize): Position[] {
  return neighbors(p, board, DIAGONAL_DIRECTIONS);
}

export function getEightDirectionNeighbors(p: Position, board: BoardSize): Position[] {
  return neighbors(p, board, EIGHT_DIRECTIONS);
}

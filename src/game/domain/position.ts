/** World coordinate. x and y are integers in [0, board size). Never rotated per player. */
export interface Position {
  readonly x: number;
  readonly y: number;
}

/** Stable ordering used by every list-returning query: y ascending, then x ascending. */
export function comparePositions(a: Position, b: Position): number {
  return a.y - b.y || a.x - b.x;
}

export function positionKey(p: Position): string {
  return `${p.x},${p.y}`;
}

import type { CoreRules } from '../config/core-rules';
import type { Ruleset } from '../config/ruleset';
import type { Position } from '../domain/position';
import type { Seat } from '../domain/unit';

/**
 * Player-relative deployment coordinates (GAME_RULES §8.3).
 *   rx = world x (left / right are NOT mirrored; same as the Python reference)
 *   ry = 0 → back row (= king row), ry = 1 → front row
 * Seat 0: back y = 0, front y = 1. Seat 1: back y = 6, front y = 5 (y → 6 − y).
 */
export const BACK = 0;
export const FRONT = 1;

export interface RelativeCell {
  readonly rx: number;
  readonly ry: 0 | 1;
}

export function backRowY(rules: Pick<CoreRules, 'deployment'>, seat: Seat): number {
  return rules.deployment.kingRow[seat];
}

export function frontRowY(rules: Ruleset, seat: Seat): number {
  const rows = rules.deployment.rows[seat];
  const back = backRowY(rules, seat);
  return rows.find((y) => y !== back) ?? back;
}

export function toWorld(rules: Ruleset, seat: Seat, c: RelativeCell): Position {
  return { x: c.rx, y: c.ry === BACK ? backRowY(rules, seat) : frontRowY(rules, seat) };
}

/** null when the cell is not in the seat's deployment rows. */
export function toRelative(rules: Ruleset, seat: Seat, p: Position): RelativeCell | null {
  if (p.y === backRowY(rules, seat)) return { rx: p.x, ry: BACK };
  if (p.y === frontRowY(rules, seat)) return { rx: p.x, ry: FRONT };
  return null;
}

export const centerX = (rules: Ruleset): number => (rules.board.width - 1) / 2;

/** All deployment cells of a seat in the Python reference order: back row x↑, then front row x↑. */
export function deploymentCells(rules: Ruleset, seat: Seat): Position[] {
  const out: Position[] = [];
  for (const ry of [BACK, FRONT] as const) {
    for (let rx = 0; rx < rules.board.width; rx += 1) out.push(toWorld(rules, seat, { rx, ry }));
  }
  return out;
}

export function isDeploymentCell(
  rules: Pick<CoreRules, 'board' | 'deployment'>,
  seat: Seat,
  p: Position,
): boolean {
  return (
    Number.isInteger(p.x) &&
    Number.isInteger(p.y) &&
    p.x >= 0 &&
    p.x < rules.board.width &&
    rules.deployment.rows[seat].includes(p.y)
  );
}

/** Lexicographic comparison of numeric sort keys (total order when the last key is x). */
export function compareKeys(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

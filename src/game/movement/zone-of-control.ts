import { getOrthogonalNeighbors, isSamePosition } from '../board/coordinates';
import type { CoreRules } from '../config/core-rules';
import type { GameState } from '../domain/game-state';
import { comparePositions, positionKey, type Position } from '../domain/position';
import { otherSeat, type Seat } from '../domain/unit';

/**
 * Cells controlled by LIVING infantry of `controller` (their orthogonal
 * neighbours). Overlaps are merged; dead units are absent from `state.units`,
 * so a killed infantry's zone disappears immediately.
 */
export function getZoneOfControlCells(
  state: Pick<GameState, 'units'>,
  rules: Pick<CoreRules, 'board'>,
  controller: Seat,
): Position[] {
  const seen = new Map<string, Position>();
  for (const u of state.units) {
    if (u.owner !== controller || u.type !== 'INFANTRY') continue;
    for (const n of getOrthogonalNeighbors(u.position, rules.board)) seen.set(positionKey(n), n);
  }
  return [...seen.values()].sort(comparePositions);
}

/** Is `p` inside the zone of control of the mover's ENEMY? (Own infantry never blocks.) */
export function isInEnemyZoneOfControl(
  state: Pick<GameState, 'units'>,
  rules: Pick<CoreRules, 'board'>,
  p: Position,
  moverSeat: Seat,
): boolean {
  return getZoneOfControlCells(state, rules, otherSeat(moverSeat)).some((c) =>
    isSamePosition(c, p),
  );
}

/**
 * Index into `path` (cells entered, start excluded) of the first enemy ZoC
 * cell, or -1. The starting cell is intentionally ignored: a unit may always
 * leave a ZoC cell.
 */
export function getFirstZoneOfControlStop(
  state: Pick<GameState, 'units'>,
  rules: Pick<CoreRules, 'board'>,
  path: readonly Position[],
  moverSeat: Seat,
): number {
  const zoc = getZoneOfControlCells(state, rules, otherSeat(moverSeat));
  return path.findIndex((p) => zoc.some((c) => isSamePosition(c, p)));
}

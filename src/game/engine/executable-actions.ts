import { getLegalAttackTargets } from '../combat/attack';
import type { Ruleset } from '../config/ruleset';
import type { GameState } from '../domain/game-state';
import { comparePositions, type Position } from '../domain/position';
import type { Seat, Unit } from '../domain/unit';
import { planMovement } from '../movement/legal-moves';
import { checkActionContext, checkUnitEligibility } from './eligibility';

/**
 * Executable queries: what `seat` could submit RIGHT NOW.
 *
 * Contract (tested exhaustively):
 *  - Soundness: every result, turned into the matching BASIC action, passes `validateAction`.
 *  - Completeness: every BASIC action that passes `validateAction` appears in the result.
 *  - Invalid state / ineligible context or unit → `[]` (details via validateGameState / validateAction).
 * Cost: one full GameState validation per call, then cheap per-cell / per-target checks.
 */
export function getExecutableMoves(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  unitId: string,
): Position[] {
  if (checkActionContext(state, rules, seat) !== null) return [];
  return executableMovesInContext(state, rules, seat, unitId);
}

/**
 * INTERNAL (trusted query host): `getExecutableMoves` after the context was
 * already validated once for this state and seat. Not exported publicly.
 */
export function executableMovesInContext(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  unitId: string,
): Position[] {
  const eligible = checkUnitEligibility(state, rules, seat, unitId, 'MOVE');
  if (!eligible.ok) return [];
  const profile = rules.units[eligible.unit.type].movement.basic;
  const out: Position[] = [];
  for (let y = 0; y < rules.board.height; y += 1) {
    for (let x = 0; x < rules.board.width; x += 1) {
      if (planMovement(state, rules, eligible.unit, { x, y }, profile).ok) out.push({ x, y });
    }
  }
  return out.sort(comparePositions);
}

export function getExecutableAttackTargets(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  unitId: string,
): Unit[] {
  if (checkActionContext(state, rules, seat) !== null) return [];
  return executableAttackTargetsInContext(state, rules, seat, unitId);
}

/** INTERNAL (trusted query host): `getExecutableAttackTargets` after a validated context. */
export function executableAttackTargetsInContext(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  unitId: string,
): Unit[] {
  const eligible = checkUnitEligibility(state, rules, seat, unitId, 'ATTACK');
  if (!eligible.ok) return [];
  // getLegalAttackTargets = enemy units (never self / friendly) inside the attack profile.
  return getLegalAttackTargets(state, rules, eligible.unit.id);
}

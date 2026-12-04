import { getUnitById } from '../board/occupancy';
import type { Ruleset } from '../config/ruleset';
import { gameError, type GameError } from '../domain/error';
import type { GameState, TurnPhase } from '../domain/game-state';
import type { Seat, Unit } from '../domain/unit';
import { validateGameState } from './state-validation';

/**
 * Shared action-eligibility rules used by BOTH `validateAction` and the
 * executable queries, so the two can never drift apart. Internal module.
 *
 * Steps (same order and codes as validateAction):
 *   context: INVALID_STATE → STATE_VERSION_OVERFLOW → GAME_FINISHED → INVALID_PHASE
 *            → INVALID_TURN_PHASE → NOT_YOUR_TURN
 *   unit:    UNIT_NOT_FOUND → UNIT_NOT_OWNED → INSUFFICIENT_AP → ALREADY_MOVED | ALREADY_ATTACKED
 */
export type ActionKind = 'MOVE' | 'ATTACK';

/** Common prefix for every state-changing input: valid state and a version that can still grow. */
export function checkStateIntegrity(state: GameState, rules: Ruleset): GameError | null {
  if (validateGameState(state, rules).length > 0) {
    return gameError('INVALID_STATE', 'game state violates invariants');
  }
  if (state.stateVersion >= Number.MAX_SAFE_INTEGER) {
    return gameError('STATE_VERSION_OVERFLOW', 'stateVersion cannot be incremented safely');
  }
  return null;
}

/** Runs the full GameState validation exactly once. `turnPhase`: the phase the action requires. */
export function checkActionContext(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  turnPhase: TurnPhase = 'ACTION',
): GameError | null {
  const integrity = checkStateIntegrity(state, rules);
  if (integrity !== null) return integrity;
  return checkTurnContext(state, seat, turnPhase);
}

/**
 * The cheap part of `checkActionContext` (finished / phase / turn phase /
 * active seat), WITHOUT the full GameState validation. INTERNAL: only for
 * trusted query hosts that already validated this exact state once
 * (Phase 1C.1 agent context). Never a public entry point.
 */
export function checkTurnContext(
  state: GameState,
  seat: Seat,
  turnPhase: TurnPhase = 'ACTION',
): GameError | null {
  if (state.result !== null || state.phase === 'FINISHED') {
    return gameError('GAME_FINISHED', 'the game is over');
  }
  if (state.phase !== 'BATTLE') {
    return gameError('INVALID_PHASE', `actions are not allowed in ${state.phase}`);
  }
  if (state.turn.phase !== turnPhase) {
    return gameError('INVALID_TURN_PHASE', `actions are not allowed in ${state.turn.phase}`);
  }
  if (seat !== state.turn.activeSeat)
    return gameError('NOT_YOUR_TURN', `seat ${seat} is not active`);
  return null;
}

export function actionPointCost(rules: Ruleset, kind: ActionKind): number {
  return kind === 'MOVE' ? rules.turn.basicMoveCost : rules.turn.basicAttackCost;
}

/** Assumes `checkActionContext` already passed for this state and seat. */
export function checkUnitEligibility(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  unitId: string,
  kind: ActionKind,
): { readonly ok: true; readonly unit: Unit } | { readonly ok: false; readonly error: GameError } {
  const unit = getUnitById(state, unitId);
  if (unit === undefined)
    return { ok: false, error: gameError('UNIT_NOT_FOUND', `no unit ${unitId}`) };
  if (unit.owner !== seat) {
    return {
      ok: false,
      error: gameError('UNIT_NOT_OWNED', `${unit.id} belongs to the other seat`),
    };
  }
  if (state.turn.actionPoints < actionPointCost(rules, kind)) {
    return { ok: false, error: gameError('INSUFFICIENT_AP', 'not enough AP') };
  }
  if (kind === 'MOVE' && state.turn.movedUnitIds.includes(unit.id)) {
    return { ok: false, error: gameError('ALREADY_MOVED', `${unit.id} already moved`) };
  }
  if (kind === 'ATTACK' && state.turn.attackedUnitIds.includes(unit.id)) {
    return { ok: false, error: gameError('ALREADY_ATTACKED', `${unit.id} already attacked`) };
  }
  return { ok: true, unit };
}

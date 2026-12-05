import { isInsideBoard, isWellFormedPosition } from '../board/coordinates';
import type { Ruleset } from '../config/ruleset';
import type { BasicAttackAction, BasicMoveAction } from '../domain/action';
import { gameError } from '../domain/error';
import type { GameState } from '../domain/game-state';
import { atomicAttack, atomicMove, type AtomicResult } from './atomic';
import { actionPointCost, checkActionContext, checkUnitEligibility } from './eligibility';

/**
 * BASIC_MOVE / BASIC_ATTACK: pay the basic AP cost, then run the shared atomic
 * effect. Event order: AP_SPENT → UNIT_MOVED | UNIT_ATTACKED DAMAGE_RESOLVED [UNIT_REMOVED].
 * Validation order: context → UNIT_NOT_FOUND → UNIT_NOT_OWNED → INSUFFICIENT_AP
 * → ALREADY_MOVED | ALREADY_ATTACKED → target / position → path / range.
 */
export function resolveBasicAction(
  state: GameState,
  rules: Ruleset,
  action: BasicMoveAction | BasicAttackAction,
): AtomicResult {
  const ctx = checkActionContext(state, rules, action.seat);
  if (ctx !== null) return { ok: false, error: ctx };
  return resolveBasicActionInContext(state, rules, action);
}

/**
 * Everything after the context check. INTERNAL: only call when
 * `checkActionContext(state, rules, action.seat)` (or a validated state +
 * `checkTurnContext`) already passed for this state. Not exported publicly;
 * used by the AI search sandbox on synthetic states (Phase 1D.1).
 */
export function resolveBasicActionInContext(
  state: GameState,
  rules: Ruleset,
  action: BasicMoveAction | BasicAttackAction,
): AtomicResult {
  const kind = action.type === 'BASIC_MOVE' ? 'MOVE' : 'ATTACK';
  const eligible = checkUnitEligibility(state, rules, action.seat, action.unitId, kind);
  if (!eligible.ok) return { ok: false, error: eligible.error };
  const unit = eligible.unit;
  const ap = actionPointCost(rules, kind);
  const paid: GameState = {
    ...state,
    turn: {
      ...state.turn,
      actionPoints: state.turn.actionPoints - ap,
      hadPlayerActionThisTurn: true,
    },
  };
  let r: AtomicResult;
  if (action.type === 'BASIC_MOVE') {
    if (
      !isWellFormedPosition(action.destination) ||
      !isInsideBoard(action.destination, rules.board)
    ) {
      return {
        ok: false,
        error: gameError('INVALID_POSITION', 'destination is not a cell on the board'),
      };
    }
    r = atomicMove(
      paid,
      rules,
      action.seat,
      unit.id,
      action.destination,
      rules.units[unit.type].movement.basic,
    );
  } else {
    r = atomicAttack(paid, rules, action.seat, unit.id, action.targetId, 0);
  }
  if (!r.ok) return r;
  return {
    ok: true,
    state: r.state,
    events: [
      { type: 'AP_SPENT', seat: action.seat, amount: ap, remaining: paid.turn.actionPoints },
      ...r.events,
    ],
  };
}

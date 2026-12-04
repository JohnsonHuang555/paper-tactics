import { isInsideBoard, isWellFormedPosition } from '../board/coordinates';
import { getUnitById } from '../board/occupancy';
import { getAttackProfile, isTargetInAttackRange } from '../combat/attack';
import { computeDamage, type DamageResult } from '../combat/damage';
import type { Ruleset } from '../config/ruleset';
import type { GameAction } from '../domain/action';
import { gameError, type GameError } from '../domain/error';
import type { GameState } from '../domain/game-state';
import type { Position } from '../domain/position';
import type { Unit } from '../domain/unit';
import { planMovement } from '../movement/legal-moves';
import { validateGameState } from './state-validation';

export type ActionPlan =
  | {
      readonly kind: 'MOVE';
      readonly action: GameAction & { readonly type: 'BASIC_MOVE' };
      readonly unit: Unit;
      readonly path: readonly Position[];
      readonly stoppedByZoneOfControl: boolean;
      readonly apCost: number;
    }
  | {
      readonly kind: 'ATTACK';
      readonly action: GameAction & { readonly type: 'BASIC_ATTACK' };
      readonly attacker: Unit;
      readonly target: Unit;
      readonly damage: DamageResult;
      readonly apCost: number;
    };

export type ValidationResult =
  | { readonly ok: true; readonly plan: ActionPlan }
  | { readonly ok: false; readonly error: GameError };

const MOVE_KEYS = ['destination', 'seat', 'type', 'unitId'];
const ATTACK_KEYS = ['seat', 'targetId', 'type', 'unitId'];

function hasExactKeys(o: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(o).sort();
  return own.length === keys.length && own.every((k, i) => k === keys[i]);
}

/**
 * Strict parser for untrusted input. Any extra field (damage, cardBonus,
 * movementProfile, maxDistance, hp, …) makes the action MALFORMED: clients
 * cannot inject bonuses or special movement modes.
 */
export function parseAction(input: unknown): GameAction | GameError {
  const bad = (m: string) => gameError('MALFORMED_ACTION', m);
  if (input === null || typeof input !== 'object' || Array.isArray(input))
    return bad('action must be an object');
  const o = input as Record<string, unknown>;
  if (o['seat'] !== 0 && o['seat'] !== 1) return bad('seat must be 0 or 1');
  if (typeof o['unitId'] !== 'string' || o['unitId'].length === 0)
    return bad('unitId must be a string');
  if (o['type'] === 'BASIC_MOVE') {
    if (!hasExactKeys(o, MOVE_KEYS))
      return bad('BASIC_MOVE accepts only type, seat, unitId, destination');
    const d = o['destination'];
    if (
      d === null ||
      typeof d !== 'object' ||
      !hasExactKeys(d as Record<string, unknown>, ['x', 'y'])
    ) {
      return bad('destination must be {x, y}');
    }
    const { x, y } = d as Record<string, unknown>;
    if (typeof x !== 'number' || typeof y !== 'number')
      return bad('destination coordinates must be numbers');
    return { type: 'BASIC_MOVE', seat: o['seat'], unitId: o['unitId'], destination: { x, y } };
  }
  if (o['type'] === 'BASIC_ATTACK') {
    if (!hasExactKeys(o, ATTACK_KEYS))
      return bad('BASIC_ATTACK accepts only type, seat, unitId, targetId');
    if (typeof o['targetId'] !== 'string' || o['targetId'].length === 0)
      return bad('targetId must be a string');
    return { type: 'BASIC_ATTACK', seat: o['seat'], unitId: o['unitId'], targetId: o['targetId'] };
  }
  return bad('unsupported action type');
}

const fail = (code: GameError['code'], message: string): ValidationResult => ({
  ok: false,
  error: gameError(code, message),
});

/**
 * Validation order (stable, tested):
 *  0. MALFORMED_ACTION, INVALID_STATE
 *  1. GAME_FINISHED   2. INVALID_PHASE   3. INVALID_TURN_PHASE   4. NOT_YOUR_TURN
 *  5. UNIT_NOT_FOUND  6. UNIT_NOT_OWNED  7. INSUFFICIENT_AP  8. ALREADY_MOVED / ALREADY_ATTACKED
 *  9. target:  INVALID_POSITION | INVALID_TARGET, TARGET_NOT_FOUND, FRIENDLY_TARGET
 * 10. path / range: ILLEGAL_DESTINATION, PATH_BLOCKED, ZOC_VIOLATION, DESTINATION_OCCUPIED | TARGET_OUT_OF_RANGE
 * (A finished game reports GAME_FINISHED rather than the generic INVALID_PHASE.)
 */
export function validateAction(state: GameState, rules: Ruleset, input: unknown): ValidationResult {
  const parsed = parseAction(input);
  if ('code' in parsed) return { ok: false, error: parsed };
  const action = parsed;
  if (validateGameState(state, rules).length > 0)
    return fail('INVALID_STATE', 'game state violates invariants');

  if (state.result !== null || state.phase === 'FINISHED')
    return fail('GAME_FINISHED', 'the game is over');
  if (state.phase !== 'BATTLE')
    return fail('INVALID_PHASE', `actions are not allowed in ${state.phase}`);
  if (state.turn.phase !== 'ACTION')
    return fail('INVALID_TURN_PHASE', `actions are not allowed in ${state.turn.phase}`);
  if (action.seat !== state.turn.activeSeat)
    return fail('NOT_YOUR_TURN', `seat ${action.seat} is not active`);

  const unit = getUnitById(state, action.unitId);
  if (unit === undefined) return fail('UNIT_NOT_FOUND', `no unit ${action.unitId}`);
  if (unit.owner !== action.seat)
    return fail('UNIT_NOT_OWNED', `${unit.id} belongs to the other seat`);

  if (action.type === 'BASIC_MOVE') {
    const apCost = rules.turn.basicMoveCost;
    if (state.turn.actionPoints < apCost) return fail('INSUFFICIENT_AP', 'not enough AP');
    if (state.turn.movedUnitIds.includes(unit.id))
      return fail('ALREADY_MOVED', `${unit.id} already moved`);
    if (
      !isWellFormedPosition(action.destination) ||
      !isInsideBoard(action.destination, rules.board)
    ) {
      return fail('INVALID_POSITION', 'destination is not a cell on the board');
    }
    const planned = planMovement(
      state,
      rules,
      unit,
      action.destination,
      rules.units[unit.type].movement.basic,
    );
    if (!planned.ok) return { ok: false, error: planned.error };
    return {
      ok: true,
      plan: {
        kind: 'MOVE',
        action,
        unit,
        path: planned.path,
        stoppedByZoneOfControl: planned.stoppedByZoneOfControl,
        apCost,
      },
    };
  }

  const apCost = rules.turn.basicAttackCost;
  if (state.turn.actionPoints < apCost) return fail('INSUFFICIENT_AP', 'not enough AP');
  if (state.turn.attackedUnitIds.includes(unit.id))
    return fail('ALREADY_ATTACKED', `${unit.id} already attacked`);
  if (action.targetId === unit.id) return fail('INVALID_TARGET', 'a unit cannot attack itself');
  const target = getUnitById(state, action.targetId);
  if (target === undefined) return fail('TARGET_NOT_FOUND', `no unit ${action.targetId}`);
  if (target.owner === unit.owner) return fail('FRIENDLY_TARGET', 'cannot attack a friendly unit');
  if (!isTargetInAttackRange(getAttackProfile(rules, unit.type), unit.position, target.position)) {
    return fail('TARGET_OUT_OF_RANGE', `${target.id} is out of ${unit.id}'s range`);
  }
  return {
    ok: true,
    plan: {
      kind: 'ATTACK',
      action,
      attacker: unit,
      target,
      damage: computeDamage(rules, unit, target, 0),
      apCost,
    },
  };
}

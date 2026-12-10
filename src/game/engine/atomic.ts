import { getUnitById } from '../board/occupancy';
import { getAttackProfile, isTargetInAttackRange } from '../combat/attack';
import { computeDamage, resolveDamage } from '../combat/damage';
import { grantShield } from '../combat/shield';
import type { MovementProfile, Ruleset } from '../config/ruleset';
import { gameError, type GameError } from '../domain/error';
import type { GameEvent } from '../domain/event';
import type { GameState } from '../domain/game-state';
import type { Position } from '../domain/position';
import type { Seat, Unit } from '../domain/unit';
import { planMovement } from '../movement/legal-moves';
import { settleLoneKing } from './lone-king';
import { resolveVictory } from './victory-resolver';

/**
 * TRUSTED atomic effects (internal; never exported from the public index).
 * Used by BASIC_MOVE / BASIC_ATTACK and by every card effect, so all of them
 * share one implementation of movement, attack, damage, shield, per-unit
 * action limits, HP progress, unit removal and victory.
 *
 * They do NOT spend AP: the public action (basic command or PLAY_CARD) pays
 * AP once. Each returns a new state + the events it produced, or an error
 * (the caller then discards the whole working state = rollback).
 * After a step that ends the game, `state.result` is set and the caller must
 * stop resolving further steps.
 */
export type AtomicResult =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly error: GameError };

const fail = (code: GameError['code'], message: string): AtomicResult => ({
  ok: false,
  error: gameError(code, message),
});
const addId = (list: readonly string[], id: string): string[] => [...list, id].sort();

/**
 * Victory check after an atomic step (GAME_FINISHED is appended by the action driver, last).
 * KING_KILLED / BASE_CAPTURED first; then the experimental lone-king rule (no-op under
 * v1.2-baseline): ARMY_ELIMINATED or the start of a countdown.
 */
export function settleVictory(state: GameState, actingSeat: Seat, rules: Ruleset): GameState {
  if (state.result !== null) return state;
  const result = resolveVictory(state, actingSeat);
  if (result !== null) return { ...state, phase: 'FINISHED', result };
  return settleLoneKing(state, rules, actingSeat);
}

function ownUnit(state: GameState, seat: Seat, unitId: string): Unit | GameError {
  const unit = getUnitById(state, unitId);
  if (unit === undefined) return gameError('UNIT_NOT_FOUND', `no unit ${unitId}`);
  if (unit.owner !== seat)
    return gameError('UNIT_NOT_OWNED', `${unit.id} belongs to the other seat`);
  return unit;
}
const isError = (v: Unit | GameError): v is GameError => 'code' in v;

export function atomicMove(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  unitId: string,
  destination: Position,
  profile: MovementProfile,
): AtomicResult {
  const unit = ownUnit(state, seat, unitId);
  if (isError(unit)) return { ok: false, error: unit };
  if (state.turn.movedUnitIds.includes(unit.id))
    return fail('ALREADY_MOVED', `${unit.id} already moved`);
  const planned = planMovement(state, rules, unit, destination, profile);
  if (!planned.ok) return { ok: false, error: planned.error };
  const to = planned.path[planned.path.length - 1] ?? unit.position;
  const next: GameState = {
    ...state,
    units: state.units.map((u) => (u.id === unit.id ? { ...u, position: { ...to } } : u)),
    turn: { ...state.turn, movedUnitIds: addId(state.turn.movedUnitIds, unit.id) },
  };
  const events: GameEvent[] = [
    {
      type: 'UNIT_MOVED',
      unitId: unit.id,
      seat,
      from: { ...unit.position },
      to: { ...to },
      path: planned.path.map((p) => ({ ...p })),
      stoppedByZoneOfControl: planned.stoppedByZoneOfControl,
    },
  ];
  return { ok: true, state: settleVictory(next, seat, rules), events };
}

export function atomicAttack(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  attackerId: string,
  targetId: string,
  cardBonus: number,
): AtomicResult {
  const attacker = ownUnit(state, seat, attackerId);
  if (isError(attacker)) return { ok: false, error: attacker };
  if (state.turn.attackedUnitIds.includes(attacker.id)) {
    return fail('ALREADY_ATTACKED', `${attacker.id} already attacked`);
  }
  if (targetId === attacker.id) return fail('INVALID_TARGET', 'a unit cannot attack itself');
  const target = getUnitById(state, targetId);
  if (target === undefined) return fail('TARGET_NOT_FOUND', `no unit ${targetId}`);
  if (target.owner === attacker.owner)
    return fail('FRIENDLY_TARGET', 'cannot attack a friendly unit');
  if (
    !isTargetInAttackRange(
      getAttackProfile(rules, attacker.type),
      attacker.position,
      target.position,
    )
  ) {
    return fail('TARGET_OUT_OF_RANGE', `${target.id} is out of ${attacker.id}'s range`);
  }
  const damage = computeDamage(rules, attacker, target, cardBonus);
  const updated = resolveDamage(target, damage);
  let turn = {
    ...state.turn,
    attackedUnitIds: addId(state.turn.attackedUnitIds, attacker.id),
    hadProgressThisTurn: state.turn.hadProgressThisTurn || damage.hpLoss >= 1,
  };
  const events: GameEvent[] = [
    { type: 'UNIT_ATTACKED', seat, attackerId: attacker.id, targetId: target.id },
    { type: 'DAMAGE_RESOLVED', attackerId: attacker.id, targetId: target.id, ...damage },
  ];
  let units: readonly Unit[];
  if (updated === null) {
    units = state.units.filter((u) => u.id !== target.id);
    turn = {
      ...turn,
      movedUnitIds: turn.movedUnitIds.filter((id) => id !== target.id),
      attackedUnitIds: turn.attackedUnitIds.filter((id) => id !== target.id),
    };
    events.push({
      type: 'UNIT_REMOVED',
      unitId: target.id,
      owner: target.owner,
      unitType: target.type,
      position: { ...target.position },
      reason: 'KILLED',
    });
  } else {
    units = state.units.map((u) => (u.id === target.id ? updated : u));
  }
  return { ok: true, state: settleVictory({ ...state, units, turn }, seat, rules), events };
}

export function atomicShield(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  unitId: string,
  value: number,
): AtomicResult {
  const unit = ownUnit(state, seat, unitId);
  if (isError(unit)) return { ok: false, error: unit };
  const shielded = grantShield(rules, unit, value);
  return {
    ok: true,
    state: { ...state, units: state.units.map((u) => (u.id === unit.id ? shielded : u)) },
    events: [
      {
        type: 'SHIELD_GRANTED',
        unitId: unit.id,
        previousShield: unit.shield,
        shield: shielded.shield,
      },
    ],
  };
}

import { getUnitById } from '../board/occupancy';
import { isInsideBoard, isWellFormedPosition } from '../board/coordinates';
import type { Ruleset } from '../config/ruleset';
import type {
  AttackStep,
  CardParams,
  ChargeParams,
  MoveStep,
  PincerParams,
  PlayCardAction,
  TargetedAttackParams,
  UnitMoveParams,
  UnitParams,
} from '../domain/action';
import { gameError, type GameError } from '../domain/error';
import type { GameEvent } from '../domain/event';
import type { GameState } from '../domain/game-state';
import type { Position } from '../domain/position';
import type { Seat, Unit, UnitType } from '../domain/unit';
import { atomicAttack, atomicMove, atomicShield, type AtomicResult } from '../engine/atomic';
import { checkActionContext } from '../engine/eligibility';
import { isGameError, resolveMovementProfile, type MoveMode } from '../movement/movement-profile';
import { cardActionPoints, getCardEffect, type CardEffect } from './card-registry';
import { validateCardOwnership } from './deck-manager';

/**
 * PLAY_CARD as ONE atomic transaction.
 *
 * Validation and execution are the same code path: the effect is resolved on
 * an isolated working copy in the declared order (each atomic step sees the
 * board produced by the previous one). Any illegal step → the whole card is
 * rejected and the working copy is dropped: no card, AP, RNG, move/attack
 * usage or version is consumed, and no events are emitted.
 * A step that wins the game stops resolution immediately; the card and AP
 * stay consumed (legal early termination ≠ failure).
 *
 * Order checked: context (INVALID_STATE … NOT_YOUR_TURN) → CARD_NOT_IN_HAND →
 * INVALID_CARD_MODE → INVALID_CARD_PARAMS → INSUFFICIENT_AP → effect steps.
 */
export type CardResolution =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly error: GameError };

const err = (code: GameError['code'], message: string): CardResolution => ({
  ok: false,
  error: gameError(code, message),
});

// ---------------------------------------------------------------- strict parameter parsing
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const exactKeys = (o: Obj, keys: readonly string[]) => {
  const own = Object.keys(o).sort();
  const want = [...keys].sort();
  return own.length === want.length && own.every((k, i) => k === want[i]);
};
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const asPosition = (v: unknown): Position | null =>
  isObj(v) && exactKeys(v, ['x', 'y']) && typeof v['x'] === 'number' && typeof v['y'] === 'number'
    ? { x: v['x'], y: v['y'] }
    : null;

function parseMoveStep(v: unknown): MoveStep | null {
  if (!isObj(v) || !exactKeys(v, ['unitId', 'destination']) || !isId(v['unitId'])) return null;
  const destination = asPosition(v['destination']);
  return destination === null ? null : { unitId: v['unitId'], destination };
}
function parseAttackStep(v: unknown): AttackStep | null {
  if (!isObj(v) || !exactKeys(v, ['attackerId', 'targetId'])) return null;
  return isId(v['attackerId']) && isId(v['targetId'])
    ? { attackerId: v['attackerId'], targetId: v['targetId'] }
    : null;
}
function parseList<T>(v: unknown, max: number, item: (x: unknown) => T | null): T[] | null {
  if (!Array.isArray(v) || v.length < 1 || v.length > max) return null;
  const out = v.map(item);
  return out.some((x) => x === null) ? null : (out as T[]);
}

/** Parse `params` against the schema of the effect. Unknown keys → null. */
export function parseCardParams(effect: CardEffect, params: unknown): CardParams | null {
  if (!isObj(params)) return null;
  switch (effect.kind) {
    case 'BONUS_ATTACK':
      return parseAttackStep(params) satisfies TargetedAttackParams | null;
    case 'PINCER': {
      if (!exactKeys(params, ['attackerIds', 'targetId']) || !isId(params['targetId'])) return null;
      const ids = params['attackerIds'];
      if (!Array.isArray(ids) || ids.length !== 2) return null;
      const pair: readonly unknown[] = ids;
      const a = pair[0];
      const b = pair[1];
      if (!isId(a) || !isId(b)) return null;
      return { attackerIds: [a, b], targetId: params['targetId'] } satisfies PincerParams;
    }
    case 'NORMAL_MOVE':
    case 'TYPED_MOVE':
      return parseMoveStep(params) satisfies UnitMoveParams | null;
    case 'MULTI_MOVE': {
      if (!exactKeys(params, ['moves'])) return null;
      const moves = parseList(params['moves'], effect.maxUnits, parseMoveStep);
      return moves === null ? null : { moves };
    }
    case 'VOLLEY': {
      if (!exactKeys(params, ['attacks'])) return null;
      const attacks = parseList(params['attacks'], effect.maxUnits, parseAttackStep);
      return attacks === null ? null : { attacks };
    }
    case 'CHARGE': {
      if (!exactKeys(params, ['unitId', 'destination', 'targetId']) || !isId(params['unitId']))
        return null;
      const destination = asPosition(params['destination']);
      const t = params['targetId'];
      if (destination === null || !(t === null || isId(t))) return null;
      return { unitId: params['unitId'], destination, targetId: t } satisfies ChargeParams;
    }
    case 'SHIELD':
      return exactKeys(params, ['unitId']) && isId(params['unitId'])
        ? ({ unitId: params['unitId'] } satisfies UnitParams)
        : null;
    default: {
      const unreachable: never = effect;
      return unreachable;
    }
  }
}

// ---------------------------------------------------------------- effect resolution
interface Working {
  state: GameState;
  readonly events: GameEvent[];
}

function step(w: Working, r: AtomicResult): GameError | null {
  if (!r.ok) return r.error;
  w.state = r.state;
  w.events.push(...r.events);
  return null;
}
const finished = (w: Working) => w.state.result !== null;

/** Unit exists, belongs to `seat` and (optionally) has the required type. */
function requireUnit(
  state: GameState,
  seat: Seat,
  unitId: string,
  type: UnitType | null,
): Unit | GameError {
  const u = getUnitById(state, unitId);
  if (u === undefined) return gameError('UNIT_NOT_FOUND', `no unit ${unitId}`);
  if (u.owner !== seat) return gameError('UNIT_NOT_OWNED', `${u.id} belongs to the other seat`);
  if (type !== null && u.type !== type)
    return gameError('INVALID_CARD_TARGET', `${u.id} is not ${type}`);
  return u;
}
const isUnitError = (v: Unit | GameError): v is GameError => 'code' in v;

function profileFor(rules: Ruleset, unit: Unit, mode: MoveMode) {
  return resolveMovementProfile(rules, unit.type, mode);
}

function moveStep(
  w: Working,
  rules: Ruleset,
  seat: Seat,
  s: MoveStep,
  type: UnitType | null,
  mode: MoveMode,
): GameError | null {
  const u = requireUnit(w.state, seat, s.unitId, type);
  if (isUnitError(u)) return u;
  const profile = profileFor(rules, u, mode);
  if (isGameError(profile)) return profile;
  if (!isWellFormedPosition(s.destination) || !isInsideBoard(s.destination, rules.board)) {
    return gameError('INVALID_POSITION', 'destination is not a cell on the board');
  }
  return step(w, atomicMove(w.state, rules, seat, u.id, s.destination, profile));
}

/**
 * Attacks declared together (PINCER, ARROW_VOLLEY) are all checked against the
 * board at declaration time, then resolved in order. A later attack whose target
 * was already removed is cancelled and its attacker's attack is NOT consumed.
 */
function declaredAttacks(
  w: Working,
  rules: Ruleset,
  seat: Seat,
  attacks: readonly AttackStep[],
  type: UnitType | null,
): GameError | null {
  if (new Set(attacks.map((a) => a.attackerId)).size !== attacks.length) {
    return gameError('DUPLICATE_UNIT', 'each attacker may be declared once');
  }
  for (const a of attacks) {
    const u = requireUnit(w.state, seat, a.attackerId, type);
    if (isUnitError(u)) return u;
    const probe = atomicAttack(w.state, rules, seat, a.attackerId, a.targetId, 0);
    if (!probe.ok) return probe.error;
  }
  for (const a of attacks) {
    if (finished(w)) return null;
    if (getUnitById(w.state, a.targetId) === undefined) continue; // cancelled
    const e = step(w, atomicAttack(w.state, rules, seat, a.attackerId, a.targetId, 0));
    if (e !== null) return e;
  }
  return null;
}

function resolveEffect(
  w: Working,
  rules: Ruleset,
  seat: Seat,
  effect: CardEffect,
  params: CardParams,
): GameError | null {
  switch (effect.kind) {
    case 'BONUS_ATTACK': {
      const p = params as TargetedAttackParams;
      const u = requireUnit(w.state, seat, p.attackerId, null);
      if (isUnitError(u)) return u;
      return step(w, atomicAttack(w.state, rules, seat, p.attackerId, p.targetId, effect.bonus));
    }
    case 'PINCER': {
      const p = params as PincerParams;
      return declaredAttacks(
        w,
        rules,
        seat,
        p.attackerIds.map((attackerId) => ({ attackerId, targetId: p.targetId })),
        null,
      );
    }
    case 'NORMAL_MOVE':
      return moveStep(w, rules, seat, params as UnitMoveParams, null, 'NORMAL');
    case 'TYPED_MOVE':
      return moveStep(w, rules, seat, params as UnitMoveParams, effect.unitType, effect.moveMode);
    case 'MULTI_MOVE': {
      const { moves } = params as { moves: readonly MoveStep[] };
      if (new Set(moves.map((m) => m.unitId)).size !== moves.length) {
        return gameError('DUPLICATE_UNIT', 'each unit may be declared once');
      }
      // Declaration check: every declared unit is an own unit of the required type and every
      // destination is a board cell, even if an earlier step ends the game first.
      for (const m of moves) {
        const u = requireUnit(w.state, seat, m.unitId, effect.unitType);
        if (isUnitError(u)) return u;
        if (!isWellFormedPosition(m.destination) || !isInsideBoard(m.destination, rules.board)) {
          return gameError('INVALID_POSITION', 'destination is not a cell on the board');
        }
      }
      for (const m of moves) {
        if (finished(w)) return null;
        const e = moveStep(w, rules, seat, m, effect.unitType, effect.moveMode);
        if (e !== null) return e;
      }
      return null;
    }
    case 'VOLLEY':
      return declaredAttacks(
        w,
        rules,
        seat,
        (params as { attacks: readonly AttackStep[] }).attacks,
        effect.unitType,
      );
    case 'CHARGE': {
      const p = params as ChargeParams;
      const u = requireUnit(w.state, seat, p.unitId, effect.unitType);
      if (isUnitError(u)) return u;
      if (w.state.turn.movedUnitIds.includes(u.id))
        return gameError('ALREADY_MOVED', `${u.id} already moved`);
      if (w.state.turn.attackedUnitIds.includes(u.id))
        return gameError('ALREADY_ATTACKED', `${u.id} already attacked`);
      const e = moveStep(w, rules, seat, p, effect.unitType, 'NORMAL');
      if (e !== null) return e;
      if (finished(w)) {
        // Captured the base: no attack. A declared target would never be resolved, so it must be null.
        return p.targetId === null
          ? null
          : gameError(
              'INVALID_CARD_PARAMS',
              'targetId must be null when the charge captures the base',
            );
      }
      if (p.targetId === null)
        return gameError('CHARGE_TARGET_REQUIRED', 'a charge that does not capture needs a target');
      return step(w, atomicAttack(w.state, rules, seat, u.id, p.targetId, 0));
    }
    case 'SHIELD': {
      const p = params as UnitParams;
      const u = requireUnit(w.state, seat, p.unitId, effect.unitType);
      if (isUnitError(u)) return u;
      return step(w, atomicShield(w.state, rules, seat, u.id, rules.shields[effect.source]));
    }
    default: {
      const unreachable: never = effect;
      return unreachable;
    }
  }
}

/** Validate + resolve a PLAY_CARD action. Pure: the input state is never modified. */
export function resolvePlayCard(
  state: GameState,
  rules: Ruleset,
  action: PlayCardAction,
): CardResolution {
  const ctx = checkActionContext(state, rules, action.seat);
  if (ctx !== null) return { ok: false, error: ctx };
  return resolvePlayCardInContext(state, rules, action);
}

/**
 * Everything after the context check. INTERNAL: only call when
 * `checkActionContext(state, rules, action.seat)` already passed for this state
 * (used by the legal-card queries to avoid re-validating the state per candidate).
 */
export function resolvePlayCardInContext(
  state: GameState,
  rules: Ruleset,
  action: PlayCardAction,
): CardResolution {
  const seat = action.seat;
  const player = state.players[seat];
  const card = validateCardOwnership(player, action.cardInstanceId);
  if (card === undefined)
    return err('CARD_NOT_IN_HAND', `${action.cardInstanceId} is not in seat ${seat}'s hand`);
  const effect = getCardEffect(card.definitionId, action.mode);
  if (effect === null) {
    return err('INVALID_CARD_MODE', `${card.definitionId} has no ${action.mode} PLAY_CARD mode`);
  }
  const params = parseCardParams(effect, action.params);
  if (params === null)
    return err('INVALID_CARD_PARAMS', `invalid params for ${card.definitionId} ${action.mode}`);
  const ap = cardActionPoints(rules, card.definitionId);
  if (state.turn.actionPoints < ap)
    return err('INSUFFICIENT_AP', `${card.definitionId} costs ${ap} AP`);

  // Pay first (card → discard pile, AP spent), then resolve on the working copy.
  const paid: GameState = {
    ...state,
    players: state.players.map((p, s) =>
      s === seat
        ? {
            ...p,
            hand: p.hand.filter((c) => c.id !== card.id),
            discardPile: [...p.discardPile, card],
          }
        : p,
    ) as unknown as GameState['players'],
    turn: {
      ...state.turn,
      actionPoints: state.turn.actionPoints - ap,
      hadPlayerActionThisTurn: true,
    },
  };
  const w: Working = {
    state: paid,
    events: [
      { type: 'CARD_PLAYED', seat, card: { ...card }, mode: action.mode },
      { type: 'AP_SPENT', seat, amount: ap, remaining: paid.turn.actionPoints },
    ],
  };
  const e = resolveEffect(w, rules, seat, effect, params);
  if (e !== null) return { ok: false, error: e };
  return { ok: true, state: w.state, events: w.events };
}

import { manhattanDistance } from '../../board/distance';
import { isSamePosition } from '../../board/coordinates';
import { isTargetInAttackRange } from '../../combat/attack';
import { computeDamage } from '../../combat/damage';
import type { MovementProfile } from '../../config/ruleset';
import { isLoneKing } from '../../engine/lone-king';
import { planMovement } from '../../movement/legal-moves';
import type { GameResult } from '../../domain/game-state';
import type { Position } from '../../domain/position';
import { otherSeat, type Seat, type Unit, type UnitType } from '../../domain/unit';
import type { RulesetV2 } from '../config/ruleset-v2';
import { errV2, type GameErrorV2 } from '../domain/error';
import type { GameEventV2 } from '../domain/event';
import type { GameStateV2 } from '../domain/state';
import { frozen, foggy, addUnitStatus, clearStatusesOfUnit, useAttackStatuses } from './status';

/**
 * V2 atomic effects. Unlike V1 `engine/atomic.ts` they never record per-unit move / attack usage
 * (no per-turn limit in V2) and never touch AP (a card pays once). Each returns the next state
 * plus its events, or an error; the caller (a transaction on an isolated copy) discards the copy
 * on any error.
 */
export type AtomicV2 =
  | { readonly ok: true; readonly state: GameStateV2; readonly events: GameEventV2[] }
  | { readonly ok: false; readonly error: GameErrorV2 };

const fail = (code: GameErrorV2['code'], message: string): AtomicV2 => ({
  ok: false,
  error: errV2(code, message),
});

export const unitById = (s: Pick<GameStateV2, 'units'>, id: string): Unit | undefined =>
  s.units.find((u) => u.id === id);

export function ownUnit(s: GameStateV2, seat: Seat, id: string): Unit | GameErrorV2 {
  const u = unitById(s, id);
  if (u === undefined) return errV2('UNIT_NOT_FOUND', `no unit ${id}`);
  if (u.owner !== seat) return errV2('UNIT_NOT_OWNED', `unit ${id} is not yours`);
  return u;
}
export const isErr = (v: unknown): v is GameErrorV2 =>
  typeof v === 'object' && v !== null && 'code' in v && 'message' in v;

export const aliveTypes = (s: Pick<GameStateV2, 'units'>, seat: Seat): Set<UnitType> =>
  new Set(s.units.filter((u) => u.owner === seat).map((u) => u.type));

function finish(s: GameStateV2, result: GameResult): GameStateV2 {
  return { ...s, phase: 'FINISHED', result };
}

/** Lone-king countdown (v1.3 formula, OD-21): records deadlines after a unit was removed. */
export function settleLoneKing(
  s: GameStateV2,
  rules: RulesetV2,
  events: GameEventV2[],
): GameStateV2 {
  if (s.result !== null || rules.loneKing.mode !== 'COUNTDOWN') return s;
  const turns = rules.loneKing.ownTurns;
  let deadline = s.loneKing.deadline;
  for (const seat of [0, 1] as const) {
    if (deadline[seat] !== null || s.loneKing.exempt[seat] || !isLoneKing(s.units, seat)) continue;
    const next = s.turn.activeSeat === seat ? s.turn.turnNumber + 2 : s.turn.turnNumber + 1;
    const d = next + 2 * (turns - 1);
    deadline = seat === 0 ? [d, deadline[1]] : [deadline[0], d];
    events.push({ type: 'LONE_KING_COUNTDOWN', seat, deadline: d });
  }
  return deadline === s.loneKing.deadline ? s : { ...s, loneKing: { ...s.loneKing, deadline } };
}

/**
 * THE movement-legality gate of V2 (V2-C.2 F03): `moveV2` and the legal enumeration
 * (`reachableCells`) both call it, so FROST is
 * checked here and applies to every move effect, query and preview. `swapV2` is the only
 * other effect that relocates units. A source-scan test pins this.
 */
export function planMoveV2(
  s: Pick<GameStateV2, 'units' | 'turn' | 'statuses'>,
  rules: RulesetV2,
  unit: Unit,
  destination: Position,
  profile: MovementProfile,
): ReturnType<typeof planMovement> | { ok: false; error: GameErrorV2 } {
  if (frozen(s, unit)) return { ok: false, error: errV2('UNIT_FROZEN', 'FROST prevents movement') };
  return planMovement(s, rules, unit, destination, profile);
}

/** MOVE: one unit, one path (`profile` chosen by the card). Enemy base → BASE_CAPTURED. */
export function moveV2(
  s: GameStateV2,
  rules: RulesetV2,
  seat: Seat,
  unitId: string,
  destination: Position,
  profile: MovementProfile,
): AtomicV2 {
  const unit = ownUnit(s, seat, unitId);
  if (isErr(unit)) return { ok: false, error: unit };
  const plan = planMoveV2(s, rules, unit, destination, profile);
  if (!plan.ok) return { ok: false, error: plan.error };
  const moved: Unit = { ...unit, position: { x: destination.x, y: destination.y } };
  let next: GameStateV2 = { ...s, units: s.units.map((u) => (u.id === unitId ? moved : u)) };
  const events: GameEventV2[] = [
    {
      type: 'UNIT_MOVED',
      unitId,
      from: unit.position,
      to: moved.position,
      path: plan.path,
      stoppedByZoneOfControl: plan.stoppedByZoneOfControl,
    },
  ];
  if (isSamePosition(moved.position, s.bases[otherSeat(seat)])) {
    next = finish(next, { kind: 'WIN', winner: seat, reason: 'BASE_CAPTURED' });
  }
  return { ok: true, state: next, events };
}

/**
 * Is `target` (possibly a removed unit at its last position) in `attacker`'s standard range?
 * THE attack-range gate of V2 (V2-C.2 F03): attacks, ghost-target validation, SWEEP and the legal
 * enumeration all call it, so FOG applies to all archer range checks.
 */
export function inStandardRange(
  s: GameStateV2,
  rules: RulesetV2,
  attacker: Unit,
  targetPos: Position,
): boolean {
  if (
    attacker.type === 'ARCHER' &&
    foggy(s, attacker.owner) &&
    manhattanDistance(attacker.position, targetPos) > 2
  )
    return false;
  return isTargetInAttackRange(rules.units[attacker.type].attack, attacker.position, targetPos);
}

/**
 * ATTACK: one standard attack with an engine-authorized card bonus.
 * `ignoreShield` (PRECISE_SHOT, OD-12 approved): the shield absorbs nothing and KEEPS its value;
 * HP loss = min(HP, base + counter + bonus).
 * Statuses (V2-C.2): after every legality check the attacker's VALOR (if any) adds its bonus and
 * is used up — here and only here, so every attack card gets it exactly once per VALOR and a
 * rejected / B-cancelled attack never uses it. A removed target takes its statuses with it.
 */
export function attackV2(
  s: GameStateV2,
  rules: RulesetV2,
  seat: Seat,
  attackerId: string,
  targetId: string,
  cardBonus: number,
  ignoreShield = false,
): AtomicV2 {
  const attacker = ownUnit(s, seat, attackerId);
  if (isErr(attacker)) return { ok: false, error: attacker };
  const target = unitById(s, targetId);
  if (target === undefined) return fail('TARGET_NOT_FOUND', `no unit ${targetId}`);
  if (target.owner === seat) return fail('FRIENDLY_TARGET', 'cannot attack your own unit');
  if (!inStandardRange(s, rules, attacker, target.position)) {
    return fail('TARGET_OUT_OF_RANGE', `${targetId} is out of ${attackerId}'s range`);
  }
  const used = useAttackStatuses(s, rules, attacker);
  const hit = computeDamage(
    rules,
    attacker,
    ignoreShield ? { ...target, shield: 0 } : target,
    cardBonus + used.bonus,
  );
  const d = ignoreShield ? { ...hit, remainingShield: target.shield } : hit;
  const events: GameEventV2[] = [
    {
      type: 'UNIT_ATTACKED',
      attackerId,
      targetId,
      rawDamage: d.rawDamage,
      absorbedDamage: d.absorbedDamage,
      hpLoss: d.hpLoss,
      remainingHp: d.remainingHp,
      remainingShield: d.remainingShield,
      killed: d.killed,
    },
  ];
  if (used.bonus > 0) {
    events.push({ type: 'VALOR_CONSUMED', unitId: attackerId, targetId, bonus: used.bonus });
  }
  const units = d.killed
    ? s.units.filter((u) => u.id !== targetId)
    : s.units.map((u) =>
        u.id === targetId ? { ...u, hp: d.remainingHp, shield: d.remainingShield } : u,
      );
  const base = d.killed ? clearStatusesOfUnit(used.state, targetId) : used.state;
  let next: GameStateV2 = {
    ...base,
    units,
    turn: d.hpLoss > 0 ? { ...s.turn, hadProgressThisTurn: true } : s.turn,
  };
  if (d.killed && target.type === 'KING') {
    next = finish(next, { kind: 'WIN', winner: seat, reason: 'KING_KILLED' });
  } else if (d.killed) {
    next = settleLoneKing(next, rules, events);
  }
  return { ok: true, state: next, events };
}

/** SHIELD: non-stacking `max(shield, value)` on an own living unit. */
export function shieldV2(s: GameStateV2, unit: Unit, value: number): AtomicV2 {
  const shield = Math.max(unit.shield, value);
  return {
    ok: true,
    state: { ...s, units: s.units.map((u) => (u.id === unit.id ? { ...u, shield } : u)) },
    events: [{ type: 'SHIELD_GAINED', unitId: unit.id, shield }],
  };
}

/**
 * HEAL (RESCUE, OD-14 approved): a living own unit below max HP regains up to `amount`, capped at
 * its max HP; the king is allowed. Not HP loss → never counts as no-progress progress.
 */
export function healV2(s: GameStateV2, rules: RulesetV2, unit: Unit, amount: number): AtomicV2 {
  const max = rules.units[unit.type].hp;
  if (unit.hp >= max) return fail('TARGET_AT_FULL_HP', `${unit.id} is already at full HP`);
  const hp = Math.min(max, unit.hp + amount);
  return {
    ok: true,
    state: { ...s, units: s.units.map((u) => (u.id === unit.id ? { ...u, hp } : u)) },
    events: [{ type: 'UNIT_HEALED', unitId: unit.id, amount: hp - unit.hp, hp }],
  };
}

/** STATUS VALOR (OD-15 approved): non-stacking; a unit that already has VALOR is rejected. */
export function valorV2(s: GameStateV2, seat: Seat, unit: Unit): AtomicV2 {
  const next = addUnitStatus(s, {
    kind: 'VALOR',
    unitId: unit.id,
    seat,
    grantedOnTurn: s.turn.turnNumber,
  });
  if (next === null) return fail('STATUS_ALREADY_ACTIVE', `${unit.id} already has VALOR`);
  return { ok: true, state: next, events: [{ type: 'VALOR_GAINED', unitId: unit.id }] };
}

/**
 * SWAP (SWAP_POSITIONS, OD-18 approved): two DIFFERENT own units, orthogonally adjacent, exchange
 * cells in ONE atomic effect — no intermediate board, no overlap. Any own unit (the king too),
 * no movement-direction limit; each unit counts as one adjacent move (a cavalry stops there).
 * The fixed bases never move. Unified victory check: a unit arriving on the enemy base wins
 * (unreachable in practice: both cells are own-occupied).
 */
export function swapV2(s: GameStateV2, seat: Seat, firstId: string, secondId: string): AtomicV2 {
  if (firstId === secondId)
    return fail('DUPLICATE_UNIT', 'SWAP_POSITIONS needs two different units');
  const a = ownUnit(s, seat, firstId);
  if (isErr(a)) return { ok: false, error: a };
  const b = ownUnit(s, seat, secondId);
  if (isErr(b)) return { ok: false, error: b };
  if (frozen(s, a) || frozen(s, b)) return fail('UNIT_FROZEN', 'FROST prevents swapping');
  if (Math.abs(a.position.x - b.position.x) + Math.abs(a.position.y - b.position.y) !== 1) {
    return fail('NOT_ADJACENT', 'SWAP_POSITIONS needs two orthogonally adjacent units');
  }
  const pa = { x: a.position.x, y: a.position.y };
  const pb = { x: b.position.x, y: b.position.y };
  let next: GameStateV2 = {
    ...s,
    units: s.units.map((u) =>
      u.id === a.id ? { ...u, position: pb } : u.id === b.id ? { ...u, position: pa } : u,
    ),
  };
  const enemyBase = s.bases[otherSeat(seat)];
  if (isSamePosition(pa, enemyBase) || isSamePosition(pb, enemyBase)) {
    next = finish(next, { kind: 'WIN', winner: seat, reason: 'BASE_CAPTURED' });
  }
  return {
    ok: true,
    state: next,
    events: [{ type: 'UNITS_SWAPPED', unitIds: [a.id, b.id], positions: [pb, pa] }],
  };
}

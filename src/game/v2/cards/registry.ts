import { manhattanDistance } from '../../board/distance';
import type { MovementProfile } from '../../config/ruleset';
import type { Seat, Unit, UnitType } from '../../domain/unit';
import { isImplementedCardIdV2, type CardIdV2, type ImplementedCardIdV2 } from '../config/card-ids';
import type { RulesetV2 } from '../config/ruleset-v2';
import { drawBatchV2 } from '../deck/draw';
import { fixedDamageV2, fogV2, frostV2 } from '../engine/disasters';
import { scoutV2 } from '../engine/scout';
import { errV2, type GameErrorV2 } from '../domain/error';
import type { CardInstanceV2, GameStateV2 } from '../domain/state';
import {
  aliveTypes,
  attackV2,
  inStandardRange,
  isErr,
  moveV2,
  ownUnit,
  healV2,
  shieldV2,
  swapV2,
  valorV2,
  unitById,
} from '../engine/atomic';
import type {
  AttackThenMoveParams,
  DiscardsParams,
  DoubleAttackParams,
  DoubleMoveParams,
  MoveThenAttackParams,
  MultiAttackParams,
  MultiMoveParams,
} from '../domain/action';
import {
  parseArea,
  parseLine,
  parseMultiUnit,
  parseAttackThenMove,
  parseDiscards,
  parseDoubleAttack,
  parseDoubleMove,
  parseMoveThenAttack,
  parseMultiAttack,
  parseMultiMove,
  parseNoParams,
  parsePincer,
  parseSwap,
  parseUnitAttack,
  parseUnitMove,
  parseUnitTarget,
} from './params';
import { resolveSequence, type SeqStepV2, type SequenceSpecV2 } from './sequence';
import { cancelAttack, step, type CardWorkV2, type StepOutcomeV2 } from './work';

export type { CardWorkV2, StepOutcomeV2, StepRecordV2 } from './work';

/** Hidden-information preview data of a drawing card (CARD_CATALOG_V2 §2.12 B). */
export interface DrawPreviewSpec {
  readonly drawCount: (rules: RulesetV2, params: unknown) => number;
  readonly discardCount?: (params: unknown) => number;
}

/**
 * An IMPLEMENTED card definition (36 cards after V2-C.3c). `run` parses its own
 * parameter schema and resolves on the working copy; it returns an error (whole card rejected)
 * or null.
 */
export interface CardDefinitionV2 {
  readonly id: ImplementedCardIdV2;
  readonly schema:
    | 'UNIT_MOVE'
    | 'UNIT_ATTACK'
    | 'PINCER'
    | 'MOVE_THEN_ATTACK'
    | 'UNIT'
    | 'NONE'
    | 'MULTI_MOVE'
    | 'DOUBLE_MOVE'
    | 'MULTI_ATTACK'
    | 'SWAP'
    | 'SWEEP'
    | 'ATTACK_THEN_MOVE'
    | 'DOUBLE_ATTACK'
    | 'TARGET'
    | 'AREA'
    | 'LINE'
    | 'MULTI_UNIT'
    | 'DISCARDS';
  readonly preview: 'DETERMINISTIC' | 'HIDDEN';
  readonly draw?: DrawPreviewSpec;
  readonly precheck?: (
    hand: readonly CardInstanceV2[],
    sourceId: string,
    params: unknown,
  ) => GameErrorV2 | null;
  /** Unit types that may perform the card (enumeration prefilter; the resolver still checks). */
  readonly actorTypes?: readonly UnitType[];
  /** Movement profile of the card's move step (UNIT_MOVE / MOVE_THEN_ATTACK). */
  readonly moveProfile?: (rules: RulesetV2, unit: Unit) => MovementProfile;
  /** Sequence cards (MULTI_MOVE / DOUBLE_MOVE / MULTI_ATTACK): the shared step rules. */
  readonly sequence?: SequenceSpecV2;
  /** Strict type-level parse only (checked before AP, CARD_CATALOG_V2 §2.4 step 3). */
  readonly accepts: (rawParams: unknown) => boolean;
  readonly run: (
    w: CardWorkV2,
    rules: RulesetV2,
    seat: Seat,
    rawParams: unknown,
  ) => GameErrorV2 | null;
}

const badParams = (): GameErrorV2 =>
  errV2('INVALID_CARD_PARAMS', 'parameters do not match the card');

interface DefineExtras {
  readonly draw?: DrawPreviewSpec;
  readonly precheck?: NonNullable<CardDefinitionV2['precheck']>;
  readonly actorTypes?: readonly UnitType[];
  readonly moveProfile?: (rules: RulesetV2, unit: Unit) => MovementProfile;
  readonly sequence?: SequenceSpecV2;
}

function define<P>(
  id: ImplementedCardIdV2,
  schema: CardDefinitionV2['schema'],
  preview: CardDefinitionV2['preview'],
  parse: (v: unknown) => P | null,
  resolve: (w: CardWorkV2, rules: RulesetV2, seat: Seat, p: P) => GameErrorV2 | null,
  extras: DefineExtras = {},
): CardDefinitionV2 {
  return Object.freeze({
    id,
    schema,
    preview,
    ...extras,
    accepts: (raw: unknown) => parse(raw) !== null,
    run: (w: CardWorkV2, rules: RulesetV2, seat: Seat, raw: unknown) => {
      const p = parse(raw);
      return p === null ? badParams() : resolve(w, rules, seat, p);
    },
  });
}

/** A single-step effect: error or null. */
const only = (o: GameErrorV2 | StepOutcomeV2): GameErrorV2 | null => (isErr(o) ? o : null);

function standardMove(
  w: CardWorkV2,
  rules: RulesetV2,
  seat: Seat,
  unitId: string,
  destination: { x: number; y: number },
): GameErrorV2 | StepOutcomeV2 {
  const unit = ownUnit(w.state, seat, unitId);
  if (isErr(unit)) return unit;
  return step(
    w,
    'MOVE',
    moveV2(w.state, rules, seat, unitId, destination, rules.units[unit.type].standardMove),
  );
}

function drawCards(
  w: CardWorkV2,
  rules: RulesetV2,
  seat: Seat,
  n: number,
  preIsolated: readonly CardInstanceV2[] = [],
): null {
  const p = w.state.players[seat];
  const r = drawBatchV2(p, seat, n, aliveTypes(w.state, seat), rules.hand.limit, preIsolated);
  const players: GameStateV2['players'] =
    seat === 0 ? [r.player, w.state.players[1]] : [w.state.players[0], r.player];
  w.state = { ...w.state, players };
  w.events.push(...r.events);
  w.steps.push({ effect: 'DRAW', outcome: 'EXECUTED' });
  return null;
}

/** A safe, hand-only check shared by execution, legal queries and preview. */
function regroupSelection(
  hand: readonly CardInstanceV2[],
  params: DiscardsParams,
): CardInstanceV2[] | GameErrorV2 {
  const selected: CardInstanceV2[] = [];
  for (const id of params.cardInstanceIds) {
    const card = hand.find((c) => c.id === id);
    if (card === undefined) return errV2('CARD_NOT_IN_HAND', 'discard card is not in your hand');
    selected.push(card);
  }
  return selected;
}

function precheckRegroup(
  hand: readonly CardInstanceV2[],
  sourceId: string,
  raw: unknown,
): GameErrorV2 | null {
  const params = parseDiscards(raw);
  if (params === null || params.cardInstanceIds.includes(sourceId)) return badParams();
  const selected = regroupSelection(hand, params);
  return Array.isArray(selected) ? null : selected;
}

const regroupCount = (raw: unknown): number => parseDiscards(raw)?.cardInstanceIds.length ?? 0;

const HEAVY_TYPES: readonly UnitType[] = ['KING', 'INFANTRY', 'CAVALRY'];
const NON_KING: readonly UnitType[] = ['INFANTRY', 'ARCHER', 'CAVALRY'];

const STANDARD_MOVE: DefineExtras = {
  moveProfile: (rules, unit) => rules.units[unit.type].standardMove,
};

/** Move (card profile), then a standard attack from the destination (FIRST_STRIKE, CHARGE). */
function moveThenAttack(
  w: CardWorkV2,
  rules: RulesetV2,
  seat: Seat,
  p: MoveThenAttackParams,
  profile: MovementProfile,
  card: string,
): GameErrorV2 | null {
  const moved = step(w, 'MOVE', moveV2(w.state, rules, seat, p.unitId, p.destination, profile));
  if (isErr(moved)) return moved;
  if (moved === 'VICTORY') {
    return p.targetId === null
      ? null
      : errV2('TRAILING_AFTER_VICTORY', 'the move already captures the base');
  }
  if (p.targetId === null) {
    return errV2('INCOMPLETE_DECLARATION', `${card} needs an attack target`);
  }
  return only(step(w, 'ATTACK', attackV2(w.state, rules, seat, p.unitId, p.targetId, 0)));
}

/** An own unit of one of `types` (or the error). */
function actorOfType(
  w: CardWorkV2,
  seat: Seat,
  id: string,
  types: readonly UnitType[],
  card: string,
): Unit | GameErrorV2 {
  const unit = ownUnit(w.state, seat, id);
  if (isErr(unit)) return unit;
  return types.includes(unit.type)
    ? unit
    : errV2('WRONG_UNIT_TYPE', `${card} cannot be performed by ${unit.type}`);
}

/**
 * SWEEP targets (OD-11 approved): every orthogonally adjacent enemy AT DECLARATION, in the
 * attacker's perspective order front → right → back → left. Perspective = the board orientation
 * of Phase 3B §8 (each viewer sees the own army at the bottom; seat 1 = 180° rotation):
 *   seat 0: front +y, right +x, back −y, left −x · seat 1: front −y, right −x, back +y, left +x.
 */
export function sweepTargetsV2(s: GameStateV2, seat: Seat, unit: Unit): Unit[] {
  const f = seat === 0 ? 1 : -1;
  const dirs = [
    { dx: 0, dy: f },
    { dx: f, dy: 0 },
    { dx: 0, dy: -f },
    { dx: -f, dy: 0 },
  ];
  const out: Unit[] = [];
  for (const d of dirs) {
    const x = unit.position.x + d.dx;
    const y = unit.position.y + d.dy;
    const t = s.units.find((u) => u.owner !== seat && u.position.x === x && u.position.y === y);
    if (t !== undefined) out.push(t);
  }
  return out;
}

const moveSteps = (p: unknown): SeqStepV2[] =>
  (p as MultiMoveParams).moves.map((m) => ({
    kind: 'MOVE',
    unitId: m.unitId,
    destination: m.destination,
  }));
const movesParams = (steps: readonly SeqStepV2[]): MultiMoveParams => ({
  moves: steps.map((st) => {
    if (st.kind !== 'MOVE') throw new TypeError('MOVE step expected');
    return { unitId: st.unitId, destination: st.destination };
  }),
});
const attackSteps = (p: unknown): SeqStepV2[] =>
  (p as MultiAttackParams).attacks.map((a) => ({
    kind: 'ATTACK',
    attackerId: a.attackerId,
    targetId: a.targetId,
  }));
const attacksParams = (steps: readonly SeqStepV2[]): MultiAttackParams => ({
  attacks: steps.map((st) => {
    if (st.kind !== 'ATTACK') throw new TypeError('ATTACK step expected');
    return { attackerId: st.attackerId, targetId: st.targetId };
  }),
});

const multiMove = (
  max: number,
  moveProfile: NonNullable<SequenceSpecV2['moveProfile']>,
  actorTypes?: readonly UnitType[],
): SequenceSpecV2 => ({
  kinds: Array.from({ length: max }, () => 'MOVE' as const),
  minSteps: 1,
  maxSteps: max,
  unit: 'DISTINCT',
  ...(actorTypes === undefined ? {} : { actorTypes }),
  moveProfile,
  toSteps: moveSteps,
  toParams: movesParams,
});
const multiAttack = (max: number, actorTypes?: readonly UnitType[]): SequenceSpecV2 => ({
  kinds: Array.from({ length: max }, () => 'ATTACK' as const),
  minSteps: 1,
  maxSteps: max,
  unit: 'DISTINCT',
  ...(actorTypes === undefined ? {} : { actorTypes }),
  toSteps: attackSteps,
  toParams: attacksParams,
});
const standardProfile: NonNullable<SequenceSpecV2['moveProfile']> = (rules, unit) =>
  rules.units[unit.type].standardMove;

const SEQ_MARCH = multiMove(2, standardProfile, ['INFANTRY']);
const SEQ_REPOSITION = multiMove(2, (rules) => rules.cardMoves.reposition, ['ARCHER']);
const SEQ_FULL_ADVANCE = multiMove(3, standardProfile);
const SEQ_FORCED_MARCH: SequenceSpecV2 = {
  kinds: ['MOVE', 'MOVE'],
  minSteps: 2,
  maxSteps: 2,
  unit: 'SAME',
  moveProfile: standardProfile,
  toSteps: (p) => {
    const d = p as DoubleMoveParams;
    return d.path.map((destination) => ({ kind: 'MOVE', unitId: d.unitId, destination }));
  },
  toParams: (steps) => {
    const [a, b] = steps;
    if (a?.kind !== 'MOVE' || (b !== undefined && b.kind !== 'MOVE')) {
      throw new TypeError('FORCED_MARCH has 1..2 MOVE steps');
    }
    return {
      unitId: a.unitId,
      path: b === undefined ? [a.destination] : [a.destination, b.destination],
    };
  },
};
// V2-C.2: same-unit mixed / repeated steps (the 2nd step's unit is the 1st step's unit)
const SEQ_HIT_AND_RUN: SequenceSpecV2 = {
  kinds: ['ATTACK', 'MOVE'],
  minSteps: 2,
  maxSteps: 2,
  unit: 'SAME',
  moveProfile: standardProfile,
  toSteps: (p) => {
    const d = p as AttackThenMoveParams;
    const hit: SeqStepV2 = { kind: 'ATTACK', attackerId: d.unitId, targetId: d.targetId };
    return d.destination === null
      ? [hit]
      : [hit, { kind: 'MOVE', unitId: d.unitId, destination: d.destination }];
  },
  toParams: (steps) => {
    const [a, m] = steps;
    if (a?.kind !== 'ATTACK' || (m !== undefined && m.kind !== 'MOVE')) {
      throw new TypeError('HIT_AND_RUN is ATTACK [+ MOVE]');
    }
    return {
      unitId: a.attackerId,
      targetId: a.targetId,
      destination: m === undefined ? null : m.destination,
    };
  },
};
const SEQ_CHAIN_ATTACK: SequenceSpecV2 = {
  kinds: ['ATTACK', 'ATTACK'],
  minSteps: 2,
  maxSteps: 2,
  unit: 'SAME',
  toSteps: (p) => {
    const d = p as DoubleAttackParams;
    return d.targetIds.map((targetId) => ({ kind: 'ATTACK', attackerId: d.unitId, targetId }));
  },
  toParams: (steps) => {
    const [a, b] = steps;
    if (a?.kind !== 'ATTACK' || (b !== undefined && b.kind !== 'ATTACK')) {
      throw new TypeError('CHAIN_ATTACK has 1..2 ATTACK steps');
    }
    return {
      unitId: a.attackerId,
      targetIds: b === undefined ? [a.targetId] : [a.targetId, b.targetId],
    };
  },
};

const SEQ_ARROW_VOLLEY = multiAttack(2, ['ARCHER']);
const SEQ_DECISIVE = multiAttack(3);

function defineSequence(
  id: ImplementedCardIdV2,
  schema: 'MULTI_MOVE' | 'DOUBLE_MOVE' | 'MULTI_ATTACK' | 'ATTACK_THEN_MOVE' | 'DOUBLE_ATTACK',
  parse: (v: unknown) => unknown,
  spec: SequenceSpecV2,
): CardDefinitionV2 {
  return define(
    id,
    schema,
    'DETERMINISTIC',
    parse,
    (w, rules, seat, p) => resolveSequence(w, rules, seat, spec, spec.toSteps(p)),
    {
      sequence: spec,
      ...(spec.actorTypes === undefined ? {} : { actorTypes: spec.actorTypes }),
      ...(spec.moveProfile === undefined ? {} : { moveProfile: spec.moveProfile }),
    },
  );
}

const CORE: Readonly<Record<ImplementedCardIdV2, CardDefinitionV2>> = Object.freeze({
  LIGHTNING: define('LIGHTNING', 'TARGET', 'DETERMINISTIC', parseUnitTarget, (w, r, seat, p) =>
    only(step(w, 'FIXED_DAMAGE', fixedDamageV2(w.state, r, seat, p))),
  ),
  HEAVENLY_FIRE: define('HEAVENLY_FIRE', 'AREA', 'DETERMINISTIC', parseArea, (w, r, seat, p) =>
    only(step(w, 'FIXED_DAMAGE', fixedDamageV2(w.state, r, seat, p))),
  ),
  EARTHQUAKE: define('EARTHQUAKE', 'LINE', 'DETERMINISTIC', parseLine, (w, r, seat, p) =>
    only(step(w, 'FIXED_DAMAGE', fixedDamageV2(w.state, r, seat, p))),
  ),
  FOG: define('FOG', 'NONE', 'DETERMINISTIC', parseNoParams, (w, _r, seat) =>
    only(step(w, 'STATUS', fogV2(w.state, seat))),
  ),
  FROST: define('FROST', 'MULTI_UNIT', 'DETERMINISTIC', parseMultiUnit, (w, _r, seat, p) =>
    only(step(w, 'STATUS', frostV2(w.state, seat, p.unitIds))),
  ),
  MOBILIZE: define(
    'MOBILIZE',
    'UNIT_MOVE',
    'DETERMINISTIC',
    parseUnitMove,
    (w, rules, seat, p) => only(standardMove(w, rules, seat, p.unitId, p.destination)),
    STANDARD_MOVE,
  ),
  GALLOP: define(
    'GALLOP',
    'UNIT_MOVE',
    'DETERMINISTIC',
    parseUnitMove,
    (w, rules, seat, p) => {
      const unit = ownUnit(w.state, seat, p.unitId);
      if (isErr(unit)) return unit;
      if (unit.type !== 'CAVALRY') return errV2('WRONG_UNIT_TYPE', 'GALLOP needs a cavalry unit');
      return only(
        step(
          w,
          'MOVE',
          moveV2(w.state, rules, seat, p.unitId, p.destination, rules.cardMoves.gallop),
        ),
      );
    },
    { actorTypes: ['CAVALRY'], moveProfile: (rules) => rules.cardMoves.gallop },
  ),
  RETREAT: define(
    'RETREAT',
    'UNIT_MOVE',
    'DETERMINISTIC',
    parseUnitMove,
    (w, rules, seat, p) => {
      const unit = ownUnit(w.state, seat, p.unitId);
      if (isErr(unit)) return unit;
      const base = w.state.bases[seat];
      // OD-01 (approved): any of the 8 adjacent cells; Manhattan distance to the own base must drop.
      if (
        Math.max(
          Math.abs(p.destination.x - unit.position.x),
          Math.abs(p.destination.y - unit.position.y),
        ) !== 1
      ) {
        return errV2('NOT_ADJACENT', 'RETREAT moves to an adjacent cell');
      }
      if (manhattanDistance(p.destination, base) >= manhattanDistance(unit.position, base)) {
        return errV2('NOT_CLOSER_TO_BASE', 'RETREAT must get closer to your base');
      }
      return only(
        step(
          w,
          'MOVE',
          moveV2(w.state, rules, seat, p.unitId, p.destination, rules.cardMoves.retreat),
        ),
      );
    },
    { moveProfile: (rules) => rules.cardMoves.retreat },
  ),
  ATTACK: define('ATTACK', 'UNIT_ATTACK', 'DETERMINISTIC', parseUnitAttack, (w, rules, seat, p) =>
    only(step(w, 'ATTACK', attackV2(w.state, rules, seat, p.attackerId, p.targetId, 0))),
  ),
  ASSAULT: define('ASSAULT', 'UNIT_ATTACK', 'DETERMINISTIC', parseUnitAttack, (w, rules, seat, p) =>
    only(
      step(
        w,
        'ATTACK',
        attackV2(w.state, rules, seat, p.attackerId, p.targetId, rules.cardValues.assaultBonus),
      ),
    ),
  ),
  PINCER: define('PINCER', 'PINCER', 'DETERMINISTIC', parsePincer, (w, rules, seat, p) => {
    const [a1, a2] = p.attackerIds;
    if (a2 !== undefined && a2 === a1)
      return errV2('DUPLICATE_UNIT', 'PINCER needs two different units');
    const target = unitById(w.state, p.targetId);
    const first = step(w, 'ATTACK', attackV2(w.state, rules, seat, a1, p.targetId, 0));
    if (isErr(first)) return first;
    if (first === 'VICTORY') {
      // C: terminal prefix — nothing may follow the winning blow.
      return a2 === undefined
        ? null
        : errV2('TRAILING_AFTER_VICTORY', 'the first attack already wins');
    }
    if (a2 === undefined) return errV2('INCOMPLETE_DECLARATION', 'PINCER needs a second attacker');
    if (unitById(w.state, p.targetId) !== undefined) {
      return only(step(w, 'ATTACK', attackV2(w.state, rules, seat, a2, p.targetId, 0)));
    }
    // B: the target died to the first attack → ghost-target validation, then cancel.
    const second = ownUnit(w.state, seat, a2);
    if (isErr(second)) return second;
    if (target === undefined || !inStandardRange(w.state, rules, second, target.position)) {
      return errV2('TARGET_OUT_OF_RANGE', `${a2} could not have attacked ${p.targetId}`);
    }
    cancelAttack(w, a2, p.targetId);
    return null;
  }),
  FIRST_STRIKE: define(
    'FIRST_STRIKE',
    'MOVE_THEN_ATTACK',
    'DETERMINISTIC',
    parseMoveThenAttack,
    (w, rules, seat, p) => {
      const unit = ownUnit(w.state, seat, p.unitId);
      if (isErr(unit)) return unit;
      return moveThenAttack(w, rules, seat, p, rules.units[unit.type].standardMove, 'FIRST_STRIKE');
    },
    STANDARD_MOVE,
  ),
  FORTIFY: define(
    'FORTIFY',
    'UNIT',
    'DETERMINISTIC',
    parseUnitTarget,
    (w, rules, seat, p) => {
      const unit = ownUnit(w.state, seat, p.unitId);
      if (isErr(unit)) return unit;
      if (unit.type !== 'INFANTRY')
        return errV2('WRONG_UNIT_TYPE', 'FORTIFY needs an infantry unit');
      return only(step(w, 'SHIELD', shieldV2(w.state, unit, rules.cardValues.fortifyShield)));
    },
    { actorTypes: ['INFANTRY'] },
  ),
  PROTECT_KING: define('PROTECT_KING', 'NONE', 'DETERMINISTIC', parseNoParams, (w, rules, seat) => {
    const king = w.state.units.find((u) => u.owner === seat && u.type === 'KING');
    if (king === undefined) return errV2('UNIT_NOT_FOUND', 'no king');
    return only(step(w, 'SHIELD', shieldV2(w.state, king, rules.cardValues.protectKingShield)));
  }),
  // OD-08 (approved): drawing cards are always playable; legality never reads the deck.
  MILITARY_ORDER: define(
    'MILITARY_ORDER',
    'NONE',
    'HIDDEN',
    parseNoParams,
    (w, rules, seat) => drawCards(w, rules, seat, rules.cardValues.militaryOrderDraw),
    { draw: { drawCount: (r) => r.cardValues.militaryOrderDraw } },
  ),
  SCOUT: define('SCOUT', 'NONE', 'HIDDEN', parseNoParams, (w, _rules, seat) => {
    const source = w.events.find((e) => e.type === 'CARD_PLAYED');
    if (source === undefined) {
      return errV2('INVALID_STATE', 'missing SCOUT source');
    }
    scoutV2(w, seat, source.card.id);
    return null;
  }),
  REGROUP: define(
    'REGROUP',
    'DISCARDS',
    'HIDDEN',
    parseDiscards,
    (w, rules, seat, p) => {
      const player = w.state.players[seat];
      const selected = regroupSelection(player.hand, p);
      if (!Array.isArray(selected)) return selected;
      const ids = new Set(p.cardInstanceIds);
      const paid = { ...player, hand: player.hand.filter((c) => !ids.has(c.id)) };
      w.state = {
        ...w.state,
        players: seat === 0 ? [paid, w.state.players[1]] : [w.state.players[0], paid],
      };
      w.events.push({ type: 'CARDS_DISCARDED', seat, cards: selected });
      w.steps.push({ effect: 'DISCARD_FROM_HAND', outcome: 'EXECUTED' });
      return drawCards(w, rules, seat, selected.length, selected);
    },
    {
      precheck: precheckRegroup,
      draw: { drawCount: (_, p) => regroupCount(p), discardCount: regroupCount },
    },
  ),
  SUPPLY: define(
    'SUPPLY',
    'NONE',
    'HIDDEN',
    parseNoParams,
    (w, rules, seat) => drawCards(w, rules, seat, rules.cardValues.supplyDraw),
    { draw: { drawCount: (r) => r.cardValues.supplyDraw } },
  ),
  LAST_STAND: define('LAST_STAND', 'NONE', 'DETERMINISTIC', parseNoParams, (w, rules, seat) => {
    const p = w.state.players[seat];
    if (p.lastStandUsedThisTurn) {
      return errV2('LAST_STAND_ALREADY_USED', 'LAST_STAND is limited to once per own turn');
    }
    const next = {
      ...p,
      currentAP: p.currentAP + rules.ap.lastStandBonus,
      lastStandUsedThisTurn: true,
    };
    w.state = {
      ...w.state,
      players: seat === 0 ? [next, w.state.players[1]] : [w.state.players[0], next],
    };
    w.events.push({
      type: 'TEMP_AP_GAINED',
      seat,
      amount: rules.ap.lastStandBonus,
      currentAP: next.currentAP,
    });
    w.steps.push({ effect: 'TEMP_AP', outcome: 'EXECUTED' });
    return null;
  }),
  // ------------------------------------------------------------ V2-C.2 defense / tactics (6)
  // OD-14 (approved): any living own unit below max HP, the king included; capped at max HP
  RESCUE: define('RESCUE', 'UNIT', 'DETERMINISTIC', parseUnitTarget, (w, rules, seat, p) => {
    const unit = ownUnit(w.state, seat, p.unitId);
    if (isErr(unit)) return unit;
    return only(step(w, 'HEAL', healV2(w.state, rules, unit, rules.cardValues.rescueHeal)));
  }),
  IRON_WALL: define('IRON_WALL', 'NONE', 'DETERMINISTIC', parseNoParams, (w, rules, seat) => {
    for (const unit of w.state.units.filter((u) => u.owner === seat)) {
      const o = step(w, 'SHIELD', shieldV2(w.state, unit, rules.cardValues.ironWallShield));
      if (isErr(o)) return o;
    }
    return null;
  }),
  STRONGHOLD: define(
    'STRONGHOLD',
    'UNIT',
    'DETERMINISTIC',
    parseUnitTarget,
    (w, rules, seat, p) => {
      const unit = actorOfType(w, seat, p.unitId, NON_KING, 'STRONGHOLD');
      if (isErr(unit)) return unit;
      return only(step(w, 'SHIELD', shieldV2(w.state, unit, rules.cardValues.strongholdShield)));
    },
    { actorTypes: NON_KING },
  ),
  HIT_AND_RUN: defineSequence(
    'HIT_AND_RUN',
    'ATTACK_THEN_MOVE',
    parseAttackThenMove,
    SEQ_HIT_AND_RUN,
  ),
  // OD-15 (approved): non-stacking — a unit that already has VALOR is rejected
  VALOR: define('VALOR', 'UNIT', 'DETERMINISTIC', parseUnitTarget, (w, _rules, seat, p) => {
    const unit = ownUnit(w.state, seat, p.unitId);
    if (isErr(unit)) return unit;
    return only(step(w, 'STATUS', valorV2(w.state, seat, unit)));
  }),
  // OD-10 (approved): both targets declared up front (may be equal); a removed 2nd target cancels
  CHAIN_ATTACK: defineSequence(
    'CHAIN_ATTACK',
    'DOUBLE_ATTACK',
    parseDoubleAttack,
    SEQ_CHAIN_ATTACK,
  ),
  // ------------------------------------------------------------ V2-C.1 advanced cards (11)
  MARCH: defineSequence('MARCH', 'MULTI_MOVE', parseMultiMove(2), SEQ_MARCH),
  REPOSITION: defineSequence('REPOSITION', 'MULTI_MOVE', parseMultiMove(2), SEQ_REPOSITION),
  FORCED_MARCH: defineSequence('FORCED_MARCH', 'DOUBLE_MOVE', parseDoubleMove, SEQ_FORCED_MARCH),
  // OD-18 (approved): atomic swap of two orthogonally adjacent own units (frost: V2-C.3c)
  SWAP_POSITIONS: define(
    'SWAP_POSITIONS',
    'SWAP',
    'DETERMINISTIC',
    parseSwap,
    (w, _rules, seat, p) =>
      only(step(w, 'SWAP', swapV2(w.state, seat, p.unitIds[0], p.unitIds[1]))),
  ),
  FULL_ADVANCE: defineSequence('FULL_ADVANCE', 'MULTI_MOVE', parseMultiMove(3), SEQ_FULL_ADVANCE),
  HEAVY_STRIKE: define(
    'HEAVY_STRIKE',
    'UNIT_ATTACK',
    'DETERMINISTIC',
    parseUnitAttack,
    (w, rules, seat, p) => {
      const a = actorOfType(w, seat, p.attackerId, HEAVY_TYPES, 'HEAVY_STRIKE');
      if (isErr(a)) return a;
      return only(
        step(
          w,
          'ATTACK',
          attackV2(w.state, rules, seat, a.id, p.targetId, rules.cardValues.heavyStrikeBonus),
        ),
      );
    },
    { actorTypes: HEAVY_TYPES },
  ),
  ARROW_VOLLEY: defineSequence(
    'ARROW_VOLLEY',
    'MULTI_ATTACK',
    parseMultiAttack(2),
    SEQ_ARROW_VOLLEY,
  ),
  CAVALRY_CHARGE: define(
    'CAVALRY_CHARGE',
    'MOVE_THEN_ATTACK',
    'DETERMINISTIC',
    parseMoveThenAttack,
    (w, rules, seat, p) => {
      const a = actorOfType(w, seat, p.unitId, ['CAVALRY'], 'CAVALRY_CHARGE');
      if (isErr(a)) return a;
      return moveThenAttack(w, rules, seat, p, rules.cardMoves.charge, 'CAVALRY_CHARGE');
    },
    { actorTypes: ['CAVALRY'], moveProfile: (rules) => rules.cardMoves.charge },
  ),
  // OD-12 (approved): the shield absorbs nothing and keeps its value; counters apply
  PRECISE_SHOT: define(
    'PRECISE_SHOT',
    'UNIT_ATTACK',
    'DETERMINISTIC',
    parseUnitAttack,
    (w, rules, seat, p) => {
      const a = actorOfType(w, seat, p.attackerId, ['ARCHER'], 'PRECISE_SHOT');
      if (isErr(a)) return a;
      return only(step(w, 'ATTACK', attackV2(w.state, rules, seat, a.id, p.targetId, 0, true)));
    },
    { actorTypes: ['ARCHER'] },
  ),
  // OD-11 (approved): targets fixed at declaration, front → right → back → left, stop on a kill
  // of the king (VALOR's first-hit bonus: V2-C.2)
  SWEEP: define(
    'SWEEP',
    'SWEEP',
    'DETERMINISTIC',
    parseUnitTarget,
    (w, rules, seat, p) => {
      const a = actorOfType(w, seat, p.unitId, ['INFANTRY'], 'SWEEP');
      if (isErr(a)) return a;
      const targets = sweepTargetsV2(w.state, seat, a);
      if (targets.length === 0) {
        return errV2('INVALID_CARD_TARGET', 'SWEEP needs an orthogonally adjacent enemy');
      }
      for (const t of targets) {
        const o = step(w, 'ATTACK', attackV2(w.state, rules, seat, a.id, t.id, 0));
        if (isErr(o)) return o;
        if (o === 'VICTORY') return null;
      }
      return null;
    },
    { actorTypes: ['INFANTRY'] },
  ),
  DECISIVE_BATTLE: defineSequence(
    'DECISIVE_BATTLE',
    'MULTI_ATTACK',
    parseMultiAttack(3),
    SEQ_DECISIVE,
  ),
});

/** Total over the catalogue. Unknown runtime ids still fail closed. */
export function getCardDefinitionV2(id: CardIdV2): CardDefinitionV2 | null {
  return isImplementedCardIdV2(id) ? CORE[id] : null;
}

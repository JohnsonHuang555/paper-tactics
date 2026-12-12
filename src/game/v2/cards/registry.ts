import { manhattanDistance } from '../../board/distance';
import type { MovementProfile } from '../../config/ruleset';
import type { Seat, Unit, UnitType } from '../../domain/unit';
import { isImplementedCardIdV2, type CardIdV2, type ImplementedCardIdV2 } from '../config/card-ids';
import type { RulesetV2 } from '../config/ruleset-v2';
import { drawBatchV2 } from '../deck/draw';
import { errV2, type GameErrorV2 } from '../domain/error';
import type { GameEventV2 } from '../domain/event';
import type { GameStateV2 } from '../domain/state';
import {
  aliveTypes,
  attackV2,
  inStandardRange,
  isErr,
  moveV2,
  ownUnit,
  shieldV2,
  unitById,
  type AtomicV2,
} from '../engine/atomic';
import {
  parseMoveThenAttack,
  parseNoParams,
  parsePincer,
  parseUnitAttack,
  parseUnitMove,
  parseUnitTarget,
} from './params';

/** How a step of a card ended (CARD_CATALOG_V2 §2.6: A executed / B cancelled / C victory). */
export type StepOutcomeV2 = 'EXECUTED' | 'CANCELLED' | 'VICTORY';
export interface StepRecordV2 {
  readonly effect: 'MOVE' | 'ATTACK' | 'SHIELD' | 'DRAW' | 'TEMP_AP';
  readonly outcome: StepOutcomeV2;
}

/** The transaction's working copy (never the committed state). */
export interface CardWorkV2 {
  state: GameStateV2;
  readonly events: GameEventV2[];
  readonly steps: StepRecordV2[];
}

/** Hidden-information preview data of a drawing card (CARD_CATALOG_V2 §2.12 B). */
export interface DrawPreviewSpec {
  readonly drawCount: (rules: RulesetV2) => number;
}

/**
 * An IMPLEMENTED card definition (V2-B: exactly 12). `run` parses its own parameter schema and
 * resolves on the working copy; it returns an error (whole card rejected) or null.
 */
export interface CardDefinitionV2 {
  readonly id: ImplementedCardIdV2;
  readonly schema: 'UNIT_MOVE' | 'UNIT_ATTACK' | 'PINCER' | 'MOVE_THEN_ATTACK' | 'UNIT' | 'NONE';
  readonly preview: 'DETERMINISTIC' | 'HIDDEN';
  readonly draw?: DrawPreviewSpec;
  /** Unit types that may perform the card (enumeration prefilter; the resolver still checks). */
  readonly actorTypes?: readonly UnitType[];
  /** Movement profile of the card's move step (UNIT_MOVE / MOVE_THEN_ATTACK). */
  readonly moveProfile?: (rules: RulesetV2, unit: Unit) => MovementProfile;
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

/** Apply one atomic effect to the work; returns an error or the step outcome. */
function step(
  w: CardWorkV2,
  effect: StepRecordV2['effect'],
  r: AtomicV2,
): GameErrorV2 | StepOutcomeV2 {
  if (!r.ok) return r.error;
  w.state = r.state;
  w.events.push(...r.events);
  const outcome: StepOutcomeV2 = r.state.result !== null ? 'VICTORY' : 'EXECUTED';
  w.steps.push({ effect, outcome });
  return outcome;
}

interface DefineExtras {
  readonly draw?: DrawPreviewSpec;
  readonly actorTypes?: readonly UnitType[];
  readonly moveProfile?: (rules: RulesetV2, unit: Unit) => MovementProfile;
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

function drawCards(w: CardWorkV2, rules: RulesetV2, seat: Seat, n: number): null {
  const p = w.state.players[seat];
  const r = drawBatchV2(p, seat, n, aliveTypes(w.state, seat), rules.hand.limit);
  const players: GameStateV2['players'] =
    seat === 0 ? [r.player, w.state.players[1]] : [w.state.players[0], r.player];
  w.state = { ...w.state, players };
  w.events.push(...r.events);
  w.steps.push({ effect: 'DRAW', outcome: 'EXECUTED' });
  return null;
}

const STANDARD_MOVE: DefineExtras = {
  moveProfile: (rules, unit) => rules.units[unit.type].standardMove,
};

const CORE: Readonly<Record<ImplementedCardIdV2, CardDefinitionV2>> = Object.freeze({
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
    if (target === undefined || !inStandardRange(rules, second, target.position)) {
      return errV2('TARGET_OUT_OF_RANGE', `${a2} could not have attacked ${p.targetId}`);
    }
    w.events.push({
      type: 'ATTACK_CANCELLED',
      attackerId: a2,
      targetId: p.targetId,
      reason: 'TARGET_REMOVED',
    });
    w.steps.push({ effect: 'ATTACK', outcome: 'CANCELLED' });
    return null;
  }),
  FIRST_STRIKE: define(
    'FIRST_STRIKE',
    'MOVE_THEN_ATTACK',
    'DETERMINISTIC',
    parseMoveThenAttack,
    (w, rules, seat, p) => {
      const moved = standardMove(w, rules, seat, p.unitId, p.destination);
      if (isErr(moved)) return moved;
      if (moved === 'VICTORY') {
        return p.targetId === null
          ? null
          : errV2('TRAILING_AFTER_VICTORY', 'the move already captures the base');
      }
      if (p.targetId === null) {
        return errV2('INCOMPLETE_DECLARATION', 'FIRST_STRIKE needs an attack target');
      }
      return only(step(w, 'ATTACK', attackV2(w.state, rules, seat, p.unitId, p.targetId, 0)));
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
});

/**
 * F13: the registry is a total record over the IMPLEMENTED ids only. Any other `CardIdV2`
 * (the 24 cards of V2-C) has no definition: lookups return null, the deck validation rejects
 * it and the legal enumeration never produces it.
 */
export function getCardDefinitionV2(id: CardIdV2): CardDefinitionV2 | null {
  return isImplementedCardIdV2(id) ? CORE[id] : null;
}

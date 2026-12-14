import { deepFreeze, type MovementProfile } from '../../config/ruleset';
import { V2_BALANCED } from './decks';
import type { RulesetV2 } from './ruleset-v2';

const step = (id: string, directions: MovementProfile['directions']): MovementProfile => ({
  id,
  directions,
  pathMode: 'STEP',
  maxDistance: 1,
  zoneOfControlApplies: false,
});
const cavalryLine = (id: string, maxDistance: number): MovementProfile => ({
  id,
  directions: 'ORTHOGONAL',
  pathMode: 'STRAIGHT_LINE',
  maxDistance,
  zoneOfControlApplies: true,
});

/**
 * Ruleset v2.0 — card-driven warfare (docs/v2/GAME_RULES_V2.md). Board, units, counters, army
 * and lone-king are the approved / inherited values; AP, hand and card values come from the
 * approved V2 specification. NOT balance-validated. V2-B: not playable by players.
 */
export const V2_0: RulesetV2 = deepFreeze<RulesetV2>({
  family: 'V2',
  version: 'v2.0',
  board: { width: 7, height: 7 },
  deployment: {
    rows: [
      [0, 1],
      [5, 6],
    ],
    kingRow: [0, 6],
    durationSeconds: 60,
    revealSeconds: 3,
  },
  units: {
    KING: {
      hp: 4,
      baseDamage: 1,
      cost: 0,
      maxCount: 1,
      standardMove: step('KING_STEP', 'EIGHT'),
      attack: { id: 'EIGHT_DIRECTION_MELEE', metric: 'CHEBYSHEV', minDistance: 1, maxDistance: 1 },
    },
    INFANTRY: {
      hp: 4,
      baseDamage: 1,
      cost: 3,
      maxCount: 4,
      standardMove: step('ORTHOGONAL_STEP', 'ORTHOGONAL'),
      attack: { id: 'ORTHOGONAL_MELEE', metric: 'MANHATTAN', minDistance: 1, maxDistance: 1 },
    },
    ARCHER: {
      hp: 2,
      baseDamage: 1,
      cost: 3,
      maxCount: 4,
      standardMove: step('DIAGONAL_STEP', 'DIAGONAL'),
      attack: { id: 'MANHATTAN_RANGE', metric: 'MANHATTAN', minDistance: 2, maxDistance: 3 },
    },
    CAVALRY: {
      hp: 3,
      baseDamage: 1,
      cost: 4,
      maxCount: 4,
      standardMove: cavalryLine('CAVALRY_LINE_2', 2),
      attack: { id: 'ORTHOGONAL_MELEE', metric: 'MANHATTAN', minDistance: 1, maxDistance: 1 },
    },
  },
  counters: {
    ARCHER: { INFANTRY: 1 },
    INFANTRY: { CAVALRY: 1 },
    CAVALRY: { ARCHER: 1 },
  },
  army: { budget: 20, maxUnits: 7, kingCount: 1 },
  ap: { cap: 10, lastStandBonus: 2 },
  hand: { initial: 5, drawPerTurn: 1, limit: 8 },
  // OD-01 (approved): RETREAT = any of the 8 adjacent cells (distance check in the card).
  cardMoves: {
    gallop: cavalryLine('CAVALRY_LINE_4', 4),
    retreat: step('RETREAT_STEP', 'EIGHT'),
    reposition: step('REPOSITION_STEP', 'EIGHT'),
    charge: cavalryLine('CAVALRY_LINE_3', 3),
  },
  cardValues: {
    assaultBonus: 1,
    heavyStrikeBonus: 2,
    fortifyShield: 2,
    protectKingShield: 2,
    rescueHeal: 2,
    ironWallShield: 1,
    strongholdShield: 3,
    valorBonus: 1,
    disasterDamage: 2,
    militaryOrderDraw: 2,
    supplyDraw: 3,
  },
  // OD-23 (approved): inherited 20 / 60.
  draw: { noProgressTurnLimit: 20, totalTurnLimit: 60, progressMode: 'hpOnly' },
  afk: { consecutiveAfkTimeoutLimit: 3 },
  // OD-21 (approved): v1.3 countdown kept, initial King-only armies exempt.
  loneKing: { mode: 'COUNTDOWN', ownTurns: 5 },
  defaultDeck: V2_BALANCED,
});

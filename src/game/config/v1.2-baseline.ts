import { deepFreeze, type MovementProfile, type Ruleset } from './ruleset';

/**
 * Ruleset v1.2-baseline — the MVP development baseline (docs/GAME_RULES.md).
 * MVP Baseline values, NOT final balanced values. Do not edit numbers here
 * without a DECISION_LOG entry; tests compare this file with
 * fixtures/ruleset/v1.2-baseline.json (generated from scripts/analysis/rulesets.py).
 */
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

const KING_STEP = step('KING_STEP', 'EIGHT');
const ORTHOGONAL_STEP = step('ORTHOGONAL_STEP', 'ORTHOGONAL');
const DIAGONAL_STEP = step('DIAGONAL_STEP', 'DIAGONAL');
const ARCHER_REPOSITION = step('ARCHER_REPOSITION', 'EIGHT');

export const V1_2_BASELINE: Ruleset = deepFreeze<Ruleset>({
  version: 'v1.2-baseline',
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
      movement: { basic: KING_STEP, normal: KING_STEP },
      attack: { id: 'EIGHT_DIRECTION_MELEE', metric: 'CHEBYSHEV', minDistance: 1, maxDistance: 1 },
    },
    INFANTRY: {
      hp: 4,
      baseDamage: 1,
      cost: 3,
      maxCount: 4,
      movement: { basic: ORTHOGONAL_STEP, normal: ORTHOGONAL_STEP },
      attack: { id: 'ORTHOGONAL_MELEE', metric: 'MANHATTAN', minDistance: 1, maxDistance: 1 },
    },
    ARCHER: {
      hp: 2,
      baseDamage: 1,
      cost: 3,
      maxCount: 4,
      movement: { basic: DIAGONAL_STEP, normal: DIAGONAL_STEP, reposition: ARCHER_REPOSITION },
      attack: { id: 'MANHATTAN_RANGE', metric: 'MANHATTAN', minDistance: 2, maxDistance: 3 },
    },
    CAVALRY: {
      hp: 3,
      baseDamage: 1,
      cost: 4,
      maxCount: 4,
      movement: {
        basic: cavalryLine('CAVALRY_LINE_1', 1),
        normal: cavalryLine('CAVALRY_LINE_3', 3),
        gallop: cavalryLine('CAVALRY_LINE_4', 4),
      },
      attack: { id: 'ORTHOGONAL_MELEE', metric: 'MANHATTAN', minDistance: 1, maxDistance: 1 },
    },
  },
  counters: {
    ARCHER: { INFANTRY: 1 },
    INFANTRY: { CAVALRY: 1 },
    CAVALRY: { ARCHER: 1 },
  },
  army: { budget: 20, maxUnits: 7, kingCount: 1 },
  turn: {
    actionPoints: 2,
    firstTurnActionPoints: 1,
    initialHand: 4,
    drawPerTurn: 2,
    firstTurnDraw: 2,
    handLimit: 6,
    turnSeconds: 30,
    maxMovesPerUnit: 1,
    maxAttacksPerUnit: 1,
    basicMoveCost: 1,
    basicAttackCost: 1,
  },
  draw: { noProgressTurnLimit: 20, totalTurnLimit: 60, progressMode: 'hpOnly' },
  afk: { consecutiveAfkTimeoutLimit: 3 },
  tacticalConversion: {
    enabled: true,
    apCost: 0,
    perTurn: 1,
    sourceCards: ['ARROW_VOLLEY', 'CAVALRY_CHARGE'],
  },
  shields: { fortifyExclusive: 2, fortifyGeneric: 1 },
  cards: {
    ASSAULT: { count: 6, actionPoints: 1 },
    HEAVY_STRIKE: { count: 2, actionPoints: 2 },
    PINCER: { count: 2, actionPoints: 1 },
    MOBILIZE: { count: 3, actionPoints: 1 },
    MARCH: { count: 3, actionPoints: 1 },
    GALLOP: { count: 3, actionPoints: 1 },
    REPOSITION: { count: 3, actionPoints: 1 },
    ARROW_VOLLEY: { count: 3, actionPoints: 1 },
    CAVALRY_CHARGE: { count: 2, actionPoints: 1 },
    FORTIFY: { count: 3, actionPoints: 1 },
  },
});

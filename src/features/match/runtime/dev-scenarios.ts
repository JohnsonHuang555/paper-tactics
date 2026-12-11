/**
 * DEVELOPMENT ONLY — prepared BATTLE positions for browser acceptance (Phase 3B §24: all ten
 * cards, base-capture charge, discard, lone king). Loaded by the product battle screen through
 * `LocalMatchController.startDevScenario`, which only a dev-diagnostics runtime allows, and only
 * when the dev pages are enabled. Built with the engine's own test fixtures and validated by the
 * engine; nothing here is a rule.
 */
import type { CardId } from '../../../game/config/ruleset';
import type { GameState } from '../../../game/domain/game-state';
import { createBattleState, type UnitSpec } from '../../../game/testing/fixtures';
import { rulesetOf, type LocalRulesetId } from './match-settings';

export const DEV_SCENARIO_IDS = [
  'cards-attack',
  'cards-move',
  'cards-tactic',
  'charge-base',
  'discard',
  'lone-king',
  'volley',
  'finale',
] as const;
export type DevScenarioId = (typeof DEV_SCENARIO_IDS)[number];

export const isDevScenarioId = (v: unknown): v is DevScenarioId =>
  typeof v === 'string' && (DEV_SCENARIO_IDS as readonly string[]).includes(v);

/** Seat 0 (the human, bottom) at y = 0..; seat 1 at y = 6. */
const ARMY: readonly UnitSpec[] = [
  { id: 'K0', owner: 0, type: 'KING', x: 3, y: 0 },
  { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 3 },
  { id: 'I2', owner: 0, type: 'INFANTRY', x: 4, y: 3 },
  { id: 'A1', owner: 0, type: 'ARCHER', x: 1, y: 2 },
  { id: 'A2', owner: 0, type: 'ARCHER', x: 5, y: 2 },
  { id: 'C1', owner: 0, type: 'CAVALRY', x: 3, y: 2 },
  { id: 'K1', owner: 1, type: 'KING', x: 3, y: 6 },
  { id: 'EI', owner: 1, type: 'INFANTRY', x: 2, y: 4 },
  { id: 'EC', owner: 1, type: 'CAVALRY', x: 4, y: 4 },
  { id: 'EA', owner: 1, type: 'ARCHER', x: 6, y: 5 },
];

const HANDS: Record<'cards-attack' | 'cards-move' | 'cards-tactic', readonly CardId[]> = {
  'cards-attack': ['ASSAULT', 'HEAVY_STRIKE', 'PINCER', 'MOBILIZE'],
  'cards-move': ['MOBILIZE', 'MARCH', 'GALLOP', 'REPOSITION'],
  'cards-tactic': ['ARROW_VOLLEY', 'CAVALRY_CHARGE', 'FORTIFY', 'ASSAULT'],
};

export function buildDevScenario(id: DevScenarioId, rulesetId: LocalRulesetId): GameState {
  const rules = rulesetOf(rulesetId);
  const base = { rules, opaqueIds: true, activeSeat: 0 as const, turnNumber: 3, seed: 4242 };
  switch (id) {
    case 'cards-attack':
    case 'cards-move':
    case 'cards-tactic':
      return createBattleState({
        ...base,
        units: ARMY,
        hands: [HANDS[id], ['ASSAULT', 'MOBILIZE']],
      });
    case 'charge-base':
      // enemy king off its base: a CAVALRY_CHARGE can end on the base (no target asked)
      return createBattleState({
        ...base,
        units: [
          { id: 'K0', owner: 0, type: 'KING', x: 3, y: 0 },
          { id: 'C1', owner: 0, type: 'CAVALRY', x: 3, y: 3 },
          { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 1 },
          { id: 'K1', owner: 1, type: 'KING', x: 5, y: 6 },
          { id: 'EI', owner: 1, type: 'INFANTRY', x: 1, y: 5 },
        ],
        bases: [
          { x: 3, y: 0 },
          { x: 3, y: 6 },
        ],
        hands: [['CAVALRY_CHARGE', 'ARROW_VOLLEY', 'MOBILIZE'], ['ASSAULT']],
      });
    case 'discard':
      // seven cards at the end of the turn → DISCARD 1
      return createBattleState({
        ...base,
        units: ARMY,
        hands: [
          ['ASSAULT', 'ASSAULT', 'MOBILIZE', 'MARCH', 'GALLOP', 'FORTIFY', 'PINCER'],
          ['ASSAULT'],
        ],
      });
    case 'lone-king':
      // the enemy is down to its king: its countdown is running (own turns from turn 3)
      return createBattleState({
        ...base,
        units: [
          { id: 'K0', owner: 0, type: 'KING', x: 3, y: 0 },
          { id: 'I1', owner: 0, type: 'INFANTRY', x: 3, y: 3 },
          { id: 'C1', owner: 0, type: 'CAVALRY', x: 1, y: 2 },
          { id: 'K1', owner: 1, type: 'KING', x: 3, y: 6 },
        ],
        hands: [['ASSAULT', 'MOBILIZE', 'FORTIFY'], ['ASSAULT']],
        loneKing: { exempt: [false, false], deadline: [null, 12] },
      });
    case 'volley':
      // two archers, two targets: the first dies, the second survives (per-target preview)
      return createBattleState({
        ...base,
        units: [
          { id: 'K0', owner: 0, type: 'KING', x: 3, y: 0 },
          { id: 'A1', owner: 0, type: 'ARCHER', x: 1, y: 1 },
          { id: 'A2', owner: 0, type: 'ARCHER', x: 5, y: 1 },
          { id: 'K1', owner: 1, type: 'KING', x: 3, y: 6 },
          { id: 'E1', owner: 1, type: 'INFANTRY', x: 1, y: 3, hp: 1 },
          { id: 'E2', owner: 1, type: 'INFANTRY', x: 5, y: 3, shield: 1 },
        ],
        hands: [['ARROW_VOLLEY', 'ASSAULT'], ['ASSAULT']],
      });
    case 'finale':
      // the enemy king is one blow from defeat (king-kill finale)
      return createBattleState({
        ...base,
        units: [
          { id: 'K0', owner: 0, type: 'KING', x: 3, y: 0 },
          { id: 'I1', owner: 0, type: 'INFANTRY', x: 3, y: 5 },
          { id: 'C1', owner: 0, type: 'CAVALRY', x: 1, y: 2 },
          { id: 'K1', owner: 1, type: 'KING', x: 3, y: 6, hp: 1 },
          { id: 'EI', owner: 1, type: 'INFANTRY', x: 5, y: 5 },
        ],
        hands: [['ASSAULT', 'MOBILIZE'], ['ASSAULT']],
      });
    default: {
      const never: never = id;
      return never;
    }
  }
}

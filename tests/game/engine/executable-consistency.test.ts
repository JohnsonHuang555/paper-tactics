/**
 * F04 — executable queries vs validateAction.
 * Soundness: every executable result passes validateAction.
 * Completeness: every BASIC action that passes validateAction is in the result.
 */
import { describe, expect, it } from 'vitest';
import {
  getExecutableAttackTargets,
  getExecutableMoves,
  getLegalAttackTargets,
  getLegalMoves,
  validateAction,
  type GameState,
  type Seat,
} from '../../../src/game';
import { deepFreeze } from '../../../src/game/config/ruleset';
import { createBattleState, type UnitSpec } from '../../../src/game/testing/fixtures';
import { KING0, KING1, P, RULES, keys, snapshot } from '../helpers';

/** Rich legal board: all 4 types per seat, centre / edge / corner, blockers and ZoC. */
const RICH: UnitSpec[] = [
  { id: 'K0', owner: 0, type: 'KING', x: 0, y: 0 },
  { id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 3 },
  { id: 'I0b', owner: 0, type: 'INFANTRY', x: 6, y: 2 },
  { id: 'A0', owner: 0, type: 'ARCHER', x: 0, y: 6 },
  { id: 'A0b', owner: 0, type: 'ARCHER', x: 4, y: 1 },
  { id: 'C0', owner: 0, type: 'CAVALRY', x: 3, y: 1 },
  { id: 'C0b', owner: 0, type: 'CAVALRY', x: 6, y: 4 },
  { id: 'K1', owner: 1, type: 'KING', x: 6, y: 6 },
  { id: 'I1', owner: 1, type: 'INFANTRY', x: 2, y: 4 },
  { id: 'I1b', owner: 1, type: 'INFANTRY', x: 4, y: 3 },
  { id: 'A1', owner: 1, type: 'ARCHER', x: 1, y: 5 },
  { id: 'C1', owner: 1, type: 'CAVALRY', x: 3, y: 5 },
  { id: 'C1b', owner: 1, type: 'CAVALRY', x: 0, y: 3 },
];

interface Scenario {
  name: string;
  activeSeat: Seat;
  turnNumber: number;
  actionPoints: number;
  moved?: string[];
  attacked?: string[];
}
const SCENARIOS: Scenario[] = [
  { name: 'seat 0, turn 2, 2 AP', activeSeat: 0, turnNumber: 2, actionPoints: 2 },
  { name: 'seat 1, turn 3, 2 AP', activeSeat: 1, turnNumber: 3, actionPoints: 2 },
  { name: 'seat 0, first turn, 1 AP', activeSeat: 0, turnNumber: 1, actionPoints: 1 },
  { name: 'seat 1, first turn, 1 AP', activeSeat: 1, turnNumber: 1, actionPoints: 1 },
  { name: 'seat 0, 0 AP', activeSeat: 0, turnNumber: 4, actionPoints: 0 },
  {
    name: 'seat 0, some units used',
    activeSeat: 0,
    turnNumber: 4,
    actionPoints: 1,
    moved: ['C0', 'I0'],
    attacked: ['A0b'],
  },
  {
    name: 'seat 1, some units used',
    activeSeat: 1,
    turnNumber: 5,
    actionPoints: 2,
    moved: ['C1'],
    attacked: ['I1', 'C1'],
  },
];

const stateOf = (sc: Scenario) =>
  createBattleState({
    units: RICH,
    bases: [P(0, 0), P(6, 6)],
    activeSeat: sc.activeSeat,
    turnNumber: sc.turnNumber,
    actionPoints: sc.actionPoints,
    movedUnitIds: sc.moved ?? [],
    attackedUnitIds: sc.attacked ?? [],
  });

const CELLS: { x: number; y: number }[] = [];
for (let y = 0; y < 7; y += 1) for (let x = 0; x < 7; x += 1) CELLS.push({ x, y });
const EXTRA_DESTINATIONS = [P(-1, 0), P(7, 3), P(2.5, 1), P(Number.NaN, 1)];

function validatorMoves(s: GameState, seat: Seat, unitId: string): string[] {
  return keys(
    [...CELLS, ...EXTRA_DESTINATIONS].filter(
      (d) => validateAction(s, RULES, { type: 'BASIC_MOVE', seat, unitId, destination: d }).ok,
    ),
  );
}
function validatorTargets(s: GameState, seat: Seat, unitId: string): string[] {
  return [...s.units.map((u) => u.id), 'ghost']
    .filter(
      (targetId) => validateAction(s, RULES, { type: 'BASIC_ATTACK', seat, unitId, targetId }).ok,
    )
    .sort();
}

let compared = 0;
describe.each(SCENARIOS)('$name', (sc) => {
  const s = deepFreeze(stateOf(sc));
  it.each([0, 1] as const)(
    'seat %i: moves and targets equal validateAction for every unit',
    (seat) => {
      const before = snapshot(s);
      for (const unitId of [...s.units.map((u) => u.id), 'ghost']) {
        const moves = getExecutableMoves(s, RULES, seat, unitId);
        expect(keys(moves), `${unitId} moves`).toEqual(
          validatorMoves(s, seat, unitId).sort((a, b) => {
            const [ax, ay] = a.split(',').map(Number) as [number, number];
            const [bx, by] = b.split(',').map(Number) as [number, number];
            return ay - by || ax - bx;
          }),
        );
        expect(new Set(keys(moves)).size).toBe(moves.length);
        const targets = getExecutableAttackTargets(s, RULES, seat, unitId).map((u) => u.id);
        expect([...targets].sort(), `${unitId} targets`).toEqual(validatorTargets(s, seat, unitId));
        expect(new Set(targets).size).toBe(targets.length);
        // stable order: (y, x)
        const tpos = getExecutableAttackTargets(s, RULES, seat, unitId).map((u) => u.position);
        expect(tpos).toEqual([...tpos].sort((a, b) => a.y - b.y || a.x - b.x));
        compared += 2;
      }
      expect(snapshot(s)).toBe(before);
    },
  );
});

describe('the scenarios exercise real actions (not only empty lists)', () => {
  it('active seat with AP has executable moves and attacks; ZoC and blockers matter', () => {
    const s = stateOf(SCENARIOS[0] as Scenario);
    expect(getExecutableMoves(s, RULES, 0, 'C0').length).toBeGreaterThan(0);
    expect(getExecutableAttackTargets(s, RULES, 0, 'I0').map((u) => u.id)).toContain('I1b');
    // cavalry C0b at (6,4): basic move only; executable == geometric basic for an eligible unit
    expect(getExecutableMoves(s, RULES, 0, 'C0b')).toEqual(getLegalMoves(s, RULES, 'C0b'));
    expect(getExecutableAttackTargets(s, RULES, 0, 'A0b')).toEqual(
      getLegalAttackTargets(s, RULES, 'A0b'),
    );
    expect(compared).toBeGreaterThan(0);
  });
});

describe('invalid states → [] from executable queries, INVALID_STATE from validateAction', () => {
  const s = stateOf(SCENARIOS[0] as Scenario);
  const variants: [string, GameState][] = [
    ['ruleset version', { ...s, rulesetVersion: 'v1.1-original' }],
    [
      'duplicate unit id',
      {
        ...s,
        units: [...s.units, { ...(s.units[1] as GameState['units'][number]), position: P(5, 5) }],
      },
    ],
    [
      'overlap',
      { ...s, units: s.units.map((u) => (u.id === 'I0b' ? { ...u, position: P(3, 3) } : u)) },
    ],
    ['first-turn AP', { ...s, turn: { ...s.turn, turnNumber: 1, actionPoints: 2 } }],
    [
      'shield over limit',
      { ...s, units: s.units.map((u) => (u.id === 'C0' ? { ...u, shield: 2 } : u)) },
    ],
    [
      'army over budget',
      {
        ...s,
        units: [
          ...s.units,
          { id: 'C0c', owner: 0, type: 'CAVALRY', position: P(5, 2), hp: 3, maxHp: 3, shield: 0 },
        ],
      },
    ],
    [
      'type count over limit',
      createBattleState({
        units: [
          KING0,
          KING1,
          ...[0, 1, 2, 3, 4].map((k): UnitSpec => ({
            id: `i${k}`,
            owner: 0,
            type: 'INFANTRY',
            x: k,
            y: 3,
          })),
        ],
        bases: [P(0, 0), P(6, 6)],
        validate: false,
      }),
    ],
    ['king missing', { ...s, units: s.units.filter((u) => u.id !== 'K1') }],
    [
      'position off board',
      { ...s, units: s.units.map((u) => (u.id === 'I0' ? { ...u, position: P(9, 3) } : u)) },
    ],
  ];
  it.each(variants)('%s', (_n, bad) => {
    for (const u of bad.units) {
      expect(getExecutableMoves(bad, RULES, 0, u.id)).toEqual([]);
      expect(getExecutableAttackTargets(bad, RULES, 0, u.id)).toEqual([]);
    }
    const anyUnit = bad.units.find((u) => u.owner === 0 && u.type !== 'KING') ?? bad.units[0];
    const v = validateAction(bad, RULES, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: anyUnit?.id ?? 'x',
      destination: P(3, 4),
    });
    expect(v.ok ? 'ok' : v.error.code).toBe('INVALID_STATE');
  });
});

describe('ineligible context or unit → []', () => {
  const s = stateOf(SCENARIOS[0] as Scenario);
  const finished = {
    ...s,
    units: s.units.filter((u) => u.id !== 'K1'),
    phase: 'FINISHED' as const,
    result: { kind: 'WIN' as const, winner: 0 as const, reason: 'KING_KILLED' as const },
  };
  const cases: [string, GameState, Seat, string][] = [
    ['not your turn', s, 1, 'I1'],
    ['not ACTION turn phase', { ...s, turn: { ...s.turn, phase: 'DISCARD' } }, 0, 'I0'],
    ['DEPLOYMENT phase', { ...s, phase: 'DEPLOYMENT' }, 0, 'I0'],
    ['FINISHED', finished, 0, 'I0'],
    ['no AP', { ...s, turn: { ...s.turn, actionPoints: 0 } }, 0, 'I0'],
    ['unit missing', s, 0, 'ghost'],
    ['enemy unit', s, 0, 'I1'],
  ];
  it.each(cases)('%s', (_n, state, seat, unitId) => {
    expect(getExecutableMoves(state, RULES, seat, unitId)).toEqual([]);
    expect(getExecutableAttackTargets(state, RULES, seat, unitId)).toEqual([]);
  });
  it('already moved / already attacked only blocks the matching query', () => {
    const used = { ...s, turn: { ...s.turn, movedUnitIds: ['I0'], attackedUnitIds: ['A0b'] } };
    expect(getExecutableMoves(used, RULES, 0, 'I0')).toEqual([]);
    expect(getExecutableAttackTargets(used, RULES, 0, 'I0').length).toBeGreaterThan(0);
    expect(getExecutableAttackTargets(used, RULES, 0, 'A0b')).toEqual([]);
    expect(getExecutableMoves(used, RULES, 0, 'A0b').length).toBeGreaterThan(0);
  });
  it('geometric queries still work on simplified / inactive boards', () => {
    expect(getLegalMoves(s, RULES, 'I1').length).toBeGreaterThan(0);
    const partial = createBattleState({
      units: [{ id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 3 }],
      bases: [P(0, 0), P(6, 6)],
      validate: false,
    });
    expect(getLegalMoves(partial, RULES, 'C', 'GALLOP').length).toBeGreaterThan(0);
    expect(getExecutableMoves(partial, RULES, 0, 'C')).toEqual([]); // no kings → invalid battle state
  });
});

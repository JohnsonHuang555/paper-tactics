/**
 * Phase 1A.1 — F01 first-turn AP, F02 shield limits, F03 army limits,
 * plus runtime enum / numeric / result-consistency hardening.
 */
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  validateGameState,
  type GameState,
  type Ruleset,
  type Seat,
  type UnitType,
} from '../../../src/game';
import {
  getTurnActionPointLimit,
  getUnitShieldLimit,
  validateArmyLimits,
} from '../../../src/game/config/limits';
import { deepFreeze } from '../../../src/game/config/ruleset';
import { createBattleState, makeUnit, type UnitSpec } from '../../../src/game/testing/fixtures';
import { KING0, KING1, P, RULES, must, snapshot } from '../helpers';

const issuesOf = (s: GameState, rules: Ruleset = RULES) => validateGameState(s, rules);
const valid = (s: GameState) => {
  expect(issuesOf(s)).toEqual([]);
};
const invalid = (s: GameState, pattern: RegExp) => {
  expect(issuesOf(s).join('\n')).toMatch(pattern);
};

/** Rejected with INVALID_STATE and nothing changed. */
function rejectsInvalidState(s: GameState, action: unknown) {
  const before = snapshot(s);
  const r = applyAction(s, RULES, action);
  expect(r.ok ? 'ok' : r.error.code).toBe('INVALID_STATE');
  expect(r.state).toBe(s);
  expect(r.events).toEqual([]);
  expect(r.state.stateVersion).toBe(s.stateVersion);
  expect(snapshot(s)).toBe(before);
}

const base = (extra: Partial<Parameters<typeof createBattleState>[0]> = {}) =>
  createBattleState({
    units: [
      KING0,
      KING1,
      { id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 2 },
      { id: 'e', owner: 1, type: 'ARCHER', x: 3, y: 3 },
    ],
    bases: [P(0, 0), P(6, 6)],
    validate: false,
    ...extra,
  });
const MOVE = { type: 'BASIC_MOVE', seat: 0, unitId: 'I', destination: P(2, 2) };
const ATTACK = { type: 'BASIC_ATTACK', seat: 0, unitId: 'I', targetId: 'e' };

// ---------------------------------------------------------------- F01
describe('F01 first-turn AP limit (global turnNumber)', () => {
  it.each([
    [1, 0, true],
    [1, 1, true],
    [1, 2, false],
    [2, 2, true],
    [3, 2, true],
    [2, 0, true],
    [1, 3, false],
    [2, 3, false],
    [7, 3, false],
  ])('turn %i with %i AP → valid=%s', (turnNumber, actionPoints, ok) => {
    const s = base({ turnNumber, actionPoints });
    if (ok) valid(s);
    else invalid(s, /actionPoints out of range/);
  });

  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'AP %s is invalid',
    (ap) => {
      invalid(base({ actionPoints: ap }), /actionPoints out of range/);
    },
  );

  it('illegal first-turn AP rejects BASIC_MOVE and BASIC_ATTACK with INVALID_STATE and changes nothing', () => {
    const s = deepFreeze(base({ turnNumber: 1, actionPoints: 2 }));
    rejectsInvalidState(s, MOVE);
    rejectsInvalidState(s, ATTACK);
  });

  it('decided by the global turn number, not by seat', () => {
    const units: UnitSpec[] = [KING0, KING1, { id: 'i', owner: 1, type: 'INFANTRY', x: 3, y: 4 }];
    const mk = (activeSeat: Seat, turnNumber: number) =>
      createBattleState({
        units,
        bases: [P(0, 0), P(6, 6)],
        activeSeat,
        turnNumber,
        actionPoints: 2,
        validate: false,
      });
    invalid(mk(1, 1), /turn 1 allows 0\.\.1/); // seat 1 moving first: still 1 AP
    valid(mk(1, 2)); // second player's first turn: normal 2 AP
    valid(mk(0, 2));
    valid(mk(0, 3));
  });

  it('helper reads the ruleset', () => {
    expect(getTurnActionPointLimit(RULES, 1)).toBe(RULES.turn.firstTurnActionPoints);
    expect(getTurnActionPointLimit(RULES, 2)).toBe(RULES.turn.actionPoints);
    const custom = {
      ...RULES,
      turn: { ...RULES.turn, firstTurnActionPoints: 2, actionPoints: 3 },
    } as Ruleset;
    expect(getTurnActionPointLimit(custom, 1)).toBe(2);
    expect(getTurnActionPointLimit(custom, 9)).toBe(3);
  });
});

// ---------------------------------------------------------------- F02
describe('F02 shield limit per unit type', () => {
  const withShield = (type: UnitType, shield: number) => {
    const units: UnitSpec[] =
      type === 'KING'
        ? [{ ...KING0, shield }, KING1]
        : [KING0, KING1, { id: 'U', owner: 0, type, x: 3, y: 3, shield }];
    return createBattleState({ units, bases: [P(0, 0), P(6, 6)], validate: false });
  };
  it.each([
    ['KING', 0, true],
    ['KING', 1, true],
    ['KING', 2, false],
    ['KING', 999, false],
    ['INFANTRY', 0, true],
    ['INFANTRY', 1, true],
    ['INFANTRY', 2, true],
    ['INFANTRY', 3, false],
    ['ARCHER', 1, true],
    ['ARCHER', 2, false],
    ['CAVALRY', 1, true],
    ['CAVALRY', 2, false],
  ] as const)('%s shield %i → valid=%s', (type, shield, ok) => {
    const s = withShield(type, shield);
    if (ok) valid(s);
    else invalid(s, /shield must be an integer in 0\.\./);
  });

  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY])('shield %s is invalid', (shield) => {
    invalid(withShield('INFANTRY', shield), /shield/);
  });

  it('invalid shield state never reaches action resolution', () => {
    const s = createBattleState({
      units: [
        KING0,
        KING1,
        { id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 2 },
        { id: 'e', owner: 1, type: 'ARCHER', x: 3, y: 3, shield: 5 },
      ],
      bases: [P(0, 0), P(6, 6)],
      validate: false,
    });
    rejectsInvalidState(deepFreeze(s), ATTACK);
    rejectsInvalidState(deepFreeze(s), MOVE);
  });

  it('full absorption by a legal shield does not set hadProgressThisTurn', () => {
    const s = createBattleState({
      units: [
        KING0,
        KING1,
        { id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 2 },
        { id: 'e', owner: 1, type: 'INFANTRY', x: 3, y: 3, shield: 2 },
      ],
      bases: [P(0, 0), P(6, 6)],
    });
    const r = applyAction(s, RULES, ATTACK);
    const next = must(r.ok ? r.state : null);
    expect(next.turn.hadProgressThisTurn).toBe(false);
    expect(next.units.find((u) => u.id === 'e')).toMatchObject({ hp: 4, shield: 1 });
  });

  it('helper reads the ruleset (not hard-coded)', () => {
    expect(getUnitShieldLimit(RULES, 'INFANTRY')).toBe(2);
    expect(getUnitShieldLimit(RULES, 'KING')).toBe(1);
    const custom = { ...RULES, shields: { fortifyExclusive: 3, fortifyGeneric: 2 } } as Ruleset;
    expect(getUnitShieldLimit(custom, 'INFANTRY')).toBe(3);
    expect(getUnitShieldLimit(custom, 'ARCHER')).toBe(2);
    const genericHigher = {
      ...RULES,
      shields: { fortifyExclusive: 1, fortifyGeneric: 2 },
    } as Ruleset;
    expect(getUnitShieldLimit(genericHigher, 'INFANTRY')).toBe(2);
  });
});

// ---------------------------------------------------------------- F03
/** Seat-0 army of given counts on interior cells (rows 1..4), plus both kings. */
function army(i: number, a: number, c: number, seat: Seat = 0, extraKing = false): GameState {
  const cells: [number, number][] = [];
  for (let y = 1; y <= 4; y += 1) for (let x = 0; x < 7; x += 1) cells.push([x, y]);
  const units: UnitSpec[] = [KING0, KING1];
  let n = 0;
  const add = (type: UnitType, count: number) => {
    for (let k = 0; k < count; k += 1) {
      const [x, y] = must(cells[n]);
      units.push({ id: `${type}${k}`, owner: seat, type, x, y });
      n += 1;
    }
  };
  add('INFANTRY', i);
  add('ARCHER', a);
  add('CAVALRY', c);
  if (extraKing) add('KING', 1);
  return createBattleState({ units, bases: [P(0, 0), P(6, 6)], validate: false });
}

describe('F03 living-army limits', () => {
  it.each([
    ['balanced 2/2/2', 2, 2, 2],
    ['iron wall 4/1/1', 4, 1, 1],
    ['assault 0/1/4', 0, 1, 4],
    ['arrow rain 2/4/0', 2, 4, 0],
    ['king only', 0, 0, 0],
    ['unspent budget (1 infantry)', 1, 0, 0],
  ])('%s is valid', (_n, i, a, c) => {
    valid(army(i, a, c));
    valid(army(i, a, c, 1));
  });

  it.each([
    ['5 infantry', 5, 0, 0, /5 INFANTRY \(max 4\)/],
    ['5 archers', 0, 5, 0, /5 ARCHER \(max 4\)/],
    ['5 cavalry (cost exactly 20)', 0, 0, 5, /5 CAVALRY \(max 4\)/],
    ['4 cavalry + 2 infantry (cost 22)', 2, 0, 4, /army costs 22 \(budget 20\)/],
    ['4 infantry + 3 archers (8 units, cost 21)', 4, 3, 0, /8 units \(max 7\)[\s\S]*costs 21/],
  ] as const)('%s is invalid (both seats)', (_n, i, a, c, pattern) => {
    invalid(army(i, a, c), pattern);
    invalid(army(i, a, c, 1), pattern);
  });

  it('5 cavalry is rejected only for the type limit (cost 20 is within budget)', () => {
    expect(issuesOf(army(0, 0, 5)).join()).not.toMatch(/budget/);
  });

  it('two kings / missing king during BATTLE', () => {
    invalid(army(0, 0, 0, 0, true), /2 KING \(max 1\)/);
    const noKing = createBattleState({
      units: [KING1, { id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 3 }],
      bases: [P(0, 0), P(6, 6)],
      validate: false,
    });
    invalid(noKing, /seat 0 has no king during BATTLE/);
  });

  it('a legal KING_KILLED finished state is valid; units killed earlier leave a valid army', () => {
    const s = createBattleState({
      units: [
        KING0,
        { ...KING1, x: 3, y: 6, hp: 1 },
        { id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 5 },
        { id: 'A', owner: 0, type: 'ARCHER', x: 1, y: 3 },
        { id: 'c', owner: 1, type: 'INFANTRY', x: 1, y: 5, hp: 2 },
      ],
      bases: [P(0, 0), P(3, 6)],
    });
    const r1 = applyAction(s, RULES, { type: 'BASIC_ATTACK', seat: 0, unitId: 'A', targetId: 'c' });
    const s1 = must(r1.ok ? r1.state : null);
    expect(s1.units.some((u) => u.id === 'c')).toBe(false);
    valid(s1);
    const r2 = applyAction(s1, RULES, {
      type: 'BASIC_ATTACK',
      seat: 0,
      unitId: 'I',
      targetId: 'K1',
    });
    const s2 = must(r2.ok ? r2.state : null);
    expect(s2.result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
    valid(s2);
  });

  it('units outside the deployment rows are fine', () => {
    valid(
      createBattleState({
        units: [KING0, KING1, { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 4 }],
        bases: [P(0, 0), P(6, 6)],
      }),
    );
  });

  it('invalid army rejects BASIC_MOVE and BASIC_ATTACK with INVALID_STATE', () => {
    const s = createBattleState({
      units: [
        KING0,
        KING1,
        { id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 2 },
        { id: 'e', owner: 1, type: 'ARCHER', x: 3, y: 3 },
        ...[0, 1, 2, 3].map((k): UnitSpec => ({
          id: `x${k}`,
          owner: 0,
          type: 'INFANTRY',
          x: k,
          y: 4,
        })),
      ],
      bases: [P(0, 0), P(6, 6)],
      validate: false,
    });
    invalid(s, /5 INFANTRY/);
    rejectsInvalidState(deepFreeze(s), MOVE);
    rejectsInvalidState(deepFreeze(s), ATTACK);
  });

  it('validateArmyLimits reads the ruleset and ignores the other seat', () => {
    const units = [
      makeUnit({ id: 'a', owner: 0, type: 'INFANTRY', x: 0, y: 1 }),
      makeUnit({ id: 'b', owner: 0, type: 'INFANTRY', x: 1, y: 1 }),
      makeUnit({ id: 'z', owner: 1, type: 'CAVALRY', x: 2, y: 5 }),
    ];
    expect(validateArmyLimits(units, RULES, 0)).toEqual([]);
    const custom = {
      ...RULES,
      army: { ...RULES.army, budget: 5, maxUnits: 1 },
      units: { ...RULES.units, INFANTRY: { ...RULES.units.INFANTRY, maxCount: 1 } },
    } as Ruleset;
    expect(validateArmyLimits(units, custom, 0)).toEqual([
      'seat 0 has 2 units (max 1)',
      'seat 0 has 2 INFANTRY (max 1)',
      'seat 0 army costs 6 (budget 5)',
    ]);
    expect(validateArmyLimits(units, custom, 1)).toEqual([]);
  });
});

// ---------------------------------------------------------------- hardening
describe('runtime enum, numeric and result invariants', () => {
  const s = base();
  const cases: [string, GameState, RegExp][] = [
    [
      'game phase',
      { ...s, phase: 'BOGUS' as GameState['phase'] },
      /phase is not a valid game phase/,
    ],
    [
      'turn phase',
      { ...s, turn: { ...s.turn, phase: 'NOPE' as GameState['turn']['phase'] } },
      /turn phase is not valid/,
    ],
    ['active seat', { ...s, turn: { ...s.turn, activeSeat: 2 as Seat } }, /activeSeat/],
    [
      'hadProgress type',
      { ...s, turn: { ...s.turn, hadProgressThisTurn: 'yes' as unknown as boolean } },
      /hadProgressThisTurn/,
    ],
    ['unsafe stateVersion', { ...s, stateVersion: 2 ** 53 }, /stateVersion/],
    ['negative stateVersion', { ...s, stateVersion: -1 }, /stateVersion/],
    [
      'turnNumber Infinity',
      { ...s, turn: { ...s.turn, turnNumber: Number.POSITIVE_INFINITY } },
      /turnNumber/,
    ],
    ['unsafe turnNumber', { ...s, turn: { ...s.turn, turnNumber: 2 ** 53 } }, /turnNumber/],
    [
      'hp NaN',
      { ...s, units: s.units.map((u) => (u.id === 'I' ? { ...u, hp: Number.NaN } : u)) },
      /hp out of range/,
    ],
    [
      'hp fraction',
      { ...s, units: s.units.map((u) => (u.id === 'I' ? { ...u, hp: 2.5 } : u)) },
      /hp out of range/,
    ],
    [
      'maxHp forged',
      { ...s, units: s.units.map((u) => (u.id === 'I' ? { ...u, hp: 9, maxHp: 9 } : u)) },
      /maxHp differs[\s\S]*hp out of range/,
    ],
    ['empty matchId', { ...s, matchId: '' }, /matchId/],
    [
      'BATTLE with result',
      { ...s, result: { kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' } },
      /only a FINISHED game may have a result/,
    ],
    ['FINISHED without result', { ...s, phase: 'FINISHED' }, /must have a result/],
    [
      'result kind',
      { ...s, phase: 'FINISHED', result: { kind: 'LOSE' } as unknown as GameState['result'] },
      /result kind/,
    ],
    [
      'win reason',
      {
        ...s,
        phase: 'FINISHED',
        result: { kind: 'WIN', winner: 0, reason: 'TIMEOUT' } as unknown as GameState['result'],
      },
      /valid win reason/,
    ],
    [
      'winner seat',
      {
        ...s,
        phase: 'FINISHED',
        result: { kind: 'WIN', winner: 2, reason: 'SURRENDER' } as unknown as GameState['result'],
      },
      /winner must be 0 or 1/,
    ],
    [
      'draw reason',
      {
        ...s,
        phase: 'FINISHED',
        result: { kind: 'DRAW', reason: 'BORED' } as unknown as GameState['result'],
      },
      /valid draw reason/,
    ],
    [
      'KING_KILLED with loser king alive',
      { ...s, phase: 'FINISHED', result: { kind: 'WIN', winner: 0, reason: 'KING_KILLED' } },
      /loser king is alive/,
    ],
    [
      'KING_KILLED with winner king dead',
      {
        ...s,
        units: s.units
          .filter((u) => u.owner === 1 || u.type !== 'KING')
          .filter((u) => u.id !== 'K1'),
        phase: 'FINISHED',
        result: { kind: 'WIN', winner: 0, reason: 'KING_KILLED' },
      },
      /winner has no king/,
    ],
    [
      'BASE_CAPTURED without a unit on the base',
      { ...s, phase: 'FINISHED', result: { kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' } },
      /no winner unit stands on the enemy base/,
    ],
  ];
  it.each(cases)('%s is rejected', (_n, state, pattern) => {
    invalid(state, pattern);
  });

  it('a legal BASE_CAPTURED state is valid; DRAW / SURRENDER semantics are checked', () => {
    const cap = createBattleState({
      units: [KING0, KING1, { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 5 }],
      bases: [P(0, 0), P(3, 6)],
    });
    const r = applyAction(cap, RULES, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'C',
      destination: P(3, 6),
    });
    valid(must(r.ok ? r.state : null));
    valid({
      ...s,
      // Phase 1C: a turn-limit draw is decided at TURN_END → AP 0.
      turn: { ...s.turn, turnNumber: RULES.draw.totalTurnLimit, actionPoints: 0 },
      firstSeat:
        RULES.draw.totalTurnLimit % 2 === 1
          ? s.turn.activeSeat
          : ((1 - s.turn.activeSeat) as 0 | 1),
      phase: 'FINISHED',
      result: { kind: 'DRAW', reason: 'DRAW_TURN_LIMIT' },
    });
    // Phase 1B: DRAW_TURN_LIMIT before turn 60 is no longer accepted.
    invalid(
      { ...s, phase: 'FINISHED', result: { kind: 'DRAW', reason: 'DRAW_TURN_LIMIT' } },
      /DRAW_TURN_LIMIT requires turnNumber/,
    );
    valid({ ...s, phase: 'FINISHED', result: { kind: 'WIN', winner: 1, reason: 'SURRENDER' } });
  });

  it('validation is pure (frozen input, no clamping)', () => {
    const bad = deepFreeze({ ...s, turn: { ...s.turn, actionPoints: 99 } });
    const before = snapshot(bad);
    expect(issuesOf(bad).length).toBeGreaterThan(0);
    expect(snapshot(bad)).toBe(before);
    expect(bad.turn.actionPoints).toBe(99);
  });
});

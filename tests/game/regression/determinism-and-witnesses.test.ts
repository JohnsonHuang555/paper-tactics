import { describe, expect, it } from 'vitest';
import witnessText from '../../../fixtures/cross-validation/witnesses.json?raw';
import {
  applyAction,
  getLegalMoves,
  type GameEvent,
  type GameState,
  type UnitType,
} from '../../../src/game';
import { deepFreeze } from '../../../src/game/config/ruleset';
import {
  createBattleState,
  nextOwnTurnForTesting,
  type UnitSpec,
} from '../../../src/game/testing/fixtures';
import { P, RULES, battle, snapshot } from '../helpers';

const script = [
  { type: 'BASIC_MOVE', seat: 0, unitId: 'C', destination: P(3, 2) },
  { type: 'BASIC_ATTACK', seat: 0, unitId: 'C', targetId: 'a' },
  { type: 'BASIC_ATTACK', seat: 0, unitId: 'C', targetId: 'a' }, // rejected: AP is checked before attack usage
  { type: 'BASIC_MOVE', seat: 0, unitId: 'I', destination: P(1, 2) }, // rejected: no AP
] as const;

function run(initial: GameState) {
  let s = initial;
  const events: GameEvent[] = [];
  const errors: string[] = [];
  for (const a of script) {
    const r = applyAction(s, RULES, a);
    if (r.ok) {
      s = r.state;
      events.push(...r.events);
    } else errors.push(r.error.code);
  }
  return { s, events, errors };
}

describe('determinism and immutability', () => {
  const make = () =>
    battle([
      { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 1 },
      { id: 'I', owner: 0, type: 'INFANTRY', x: 1, y: 1 },
      { id: 'a', owner: 1, type: 'ARCHER', x: 3, y: 3 },
    ]);

  it('same state + same actions → same state, events, errors and version', () => {
    const a = run(make());
    const b = run(make());
    expect(snapshot(a.s)).toBe(snapshot(b.s));
    expect(snapshot(a.events)).toBe(snapshot(b.events));
    expect(a.errors).toEqual(b.errors);
    expect(a.errors).toEqual(['INSUFFICIENT_AP', 'INSUFFICIENT_AP']);
    expect(a.s.stateVersion).toBe(2);
  });

  it('inputs (state, units, positions, action) are never mutated', () => {
    const s = make();
    const before = snapshot(s);
    const action = deepFreeze({
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'C',
      destination: { x: 3, y: 2 },
    });
    const r = applyAction(s, RULES, action);
    expect(r.ok).toBe(true);
    expect(snapshot(s)).toBe(before);
    expect(s.units.find((u) => u.id === 'C')?.position).toEqual(P(3, 1));
    if (r.ok) {
      expect(r.state).not.toBe(s);
      expect(Object.isFrozen(r.state)).toBe(true);
      expect(Object.isFrozen(r.state.units[0])).toBe(true);
    }
  });

  it('unfrozen inputs stay unfrozen and unchanged (result is a fresh copy)', () => {
    const frozen = make();
    const thawed: GameState = JSON.parse(JSON.stringify(frozen)) as GameState;
    const r = applyAction(thawed, RULES, {
      type: 'BASIC_ATTACK',
      seat: 0,
      unitId: 'I',
      targetId: 'a',
    });
    expect(r.ok).toBe(false);
    const r2 = applyAction(thawed, RULES, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'I',
      destination: P(1, 2),
    });
    expect(r2.ok).toBe(true);
    expect(Object.isFrozen(thawed)).toBe(false);
    expect(Object.isFrozen(thawed.units[0])).toBe(false);
    expect(thawed.units.find((u) => u.id === 'I')?.position).toEqual(P(1, 1));
  });

  it('queries do not mutate and return stable order', () => {
    const s = make();
    const before = snapshot(s);
    const a = getLegalMoves(s, RULES, 'C', 'NORMAL');
    const b = getLegalMoves(s, RULES, 'C', 'NORMAL');
    expect(a).toEqual(b);
    expect(snapshot(s)).toBe(before);
  });
});

interface Witness {
  scenario: string;
  attackers: UnitType[];
  firstPlayer: boolean;
  goal: 'KING_KILLED' | 'BASE_CAPTURED';
  ownTurns: number;
  enemyBase: [number, number];
  units: { id: string; owner: 0 | 1; type: UnitType; x: number; y: number; hp: number }[];
  turns: Record<string, unknown>[][];
}
const W = (JSON.parse(witnessText) as { witnesses: Witness[] }).witnesses;

describe('cross-validation: Python no-card witnesses replay in the TypeScript engine', () => {
  it('fixture contains witnesses', () => {
    expect(W.length).toBeGreaterThan(30);
  });

  it.each(
    W.map(
      (w, i) =>
        [
          i,
          `${w.scenario} ${w.attackers.join('+')} ${w.firstPlayer ? 'first' : 'second'} ${w.goal}`,
          w,
        ] as const,
    ),
  )('#%i %s', (_i, _label, w) => {
    // Python's attacking side has no king; add one on row 0 away from the witness' cells.
    const usedCells = new Set(w.units.map((u) => `${u.x},${u.y}`));
    for (const turn of w.turns)
      for (const a of turn) {
        const d = a['destination'] as { x: number; y: number } | undefined;
        if (d) usedCells.add(`${d.x},${d.y}`);
      }
    const kx = [6, 0, 5, 1, 4, 2, 3].find((x) => !usedCells.has(`${x},0`)) ?? 6;
    const units: UnitSpec[] = [
      { id: 'K0', owner: 0, type: 'KING', x: kx, y: 0 },
      ...w.units.map((u) => ({ ...u, hp: u.hp })),
    ];
    let s = createBattleState({
      units,
      bases: [P(kx, 0), P(w.enemyBase[0], w.enemyBase[1])],
      turnNumber: w.firstPlayer ? 1 : 2,
    });
    let finishedAt = -1;
    w.turns.forEach((acts, t) => {
      if (t > 0) s = nextOwnTurnForTesting(s);
      for (const a of acts) {
        const r = applyAction(s, RULES, { ...a, seat: 0 });
        expect(r.ok, `${JSON.stringify(a)}: ${r.ok ? '' : r.error.code}`).toBe(true);
        if (r.ok) s = r.state;
      }
      if (s.result !== null && finishedAt < 0) finishedAt = t + 1;
    });
    expect(s.result).toEqual({ kind: 'WIN', winner: 0, reason: w.goal });
    expect(finishedAt).toBe(w.ownTurns);
  });
});

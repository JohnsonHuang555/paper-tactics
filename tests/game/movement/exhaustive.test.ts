/**
 * Exhaustive movement verification on all 49 start cells against the
 * INDEPENDENT Python reference model (fixtures exported by
 * scripts/analysis/export_fixtures.py from scripts/analysis/common.py).
 * Also checks properties with an in-test oracle that does not call the engine.
 */
import { describe, expect, it } from 'vitest';
import movementText from '../../../fixtures/cross-validation/movement.json?raw';
import { getLegalMoves, type MoveMode, type UnitType } from '../../../src/game';
import { createBattleState, type UnitSpec } from '../../../src/game/testing/fixtures';
import { RULES, keys } from '../helpers';

interface MovementFixture {
  emptyBoard: Record<string, Record<string, string[]>>;
  singleBlockerSameLine: Record<string, Record<string, string[]>>;
  singleEnemyInfantry: Record<string, Record<string, string[]>>;
}
const FX = JSON.parse(movementText) as MovementFixture;

const CELLS: [number, number][] = [];
for (let y = 0; y < 7; y += 1) for (let x = 0; x < 7; x += 1) CELLS.push([x, y]);

const PROFILES: [string, UnitType, MoveMode][] = [
  ['KING/BASIC', 'KING', 'BASIC'],
  ['INFANTRY/BASIC', 'INFANTRY', 'BASIC'],
  ['ARCHER/BASIC', 'ARCHER', 'BASIC'],
  ['ARCHER/REPOSITION', 'ARCHER', 'REPOSITION'],
  ['CAVALRY/BASIC', 'CAVALRY', 'BASIC'],
  ['CAVALRY/NORMAL', 'CAVALRY', 'NORMAL'],
  ['CAVALRY/GALLOP', 'CAVALRY', 'GALLOP'],
];

/**
 * Kings are placed so they never interfere: the unit under test needs a
 * king on its own side; we use unit owner 0 and put both kings in a
 * corner far from (x,y). The Python model has no kings, so cells occupied
 * by our kings are removed from the expectation.
 */
function boardWith(x: number, y: number, type: UnitType, extra: UnitSpec[] = []) {
  const used = new Set([`${x},${y}`, ...extra.map((u) => `${u.x},${u.y}`)]);
  const corner0 = (
    [
      [0, 0],
      [6, 0],
      [0, 1],
      [6, 1],
    ] as const
  ).find(([a, b]) => !used.has(`${a},${b}`)) ?? [3, 0];
  used.add(`${corner0[0]},${corner0[1]}`);
  const corner1 = (
    [
      [6, 6],
      [0, 6],
      [6, 5],
      [0, 5],
    ] as const
  ).find(([a, b]) => !used.has(`${a},${b}`)) ?? [3, 6];
  const kings: UnitSpec[] = [
    { id: 'K0', owner: 0, type: 'KING', x: corner0[0], y: corner0[1] },
    { id: 'K1', owner: 1, type: 'KING', x: corner1[0], y: corner1[1] },
  ];
  const state = createBattleState({
    units: [...kings, { id: 'U', owner: 0, type, x, y }, ...extra],
    bases: [
      { x: corner0[0], y: 0 },
      { x: corner1[0], y: 6 },
    ],
    validate: false,
  });
  return { state, kingCells: [`${corner0[0]},${corner0[1]}`, `${corner1[0]},${corner1[1]}`] };
}

/** Python expectation adjusted for cells our kings occupy (and anything blocked behind them on a line). */
function expected(
  list: string[],
  kingCells: string[],
  x: number,
  y: number,
  line: boolean,
): string[] {
  if (!line) return list.filter((k) => !kingCells.includes(k));
  // for straight lines a king also blocks the cells behind it
  return list.filter((k) => {
    const [tx, ty] = k.split(',').map(Number) as [number, number];
    const dx = Math.sign(tx - x);
    const dy = Math.sign(ty - y);
    for (let cx = x + dx, cy = y + dy; ; cx += dx, cy += dy) {
      if (kingCells.includes(`${cx},${cy}`)) return false;
      if (cx === tx && cy === ty) return true;
    }
  });
}

describe.each(PROFILES)('%s on an empty board (49 starts)', (name, type, mode) => {
  it('matches the Python reference model and basic properties', () => {
    const table = FX.emptyBoard[name] ?? {};
    for (const [x, y] of CELLS) {
      const { state, kingCells } = boardWith(x, y, type);
      const got = keys(getLegalMoves(state, RULES, 'U', mode));
      expect(got, `${name} from ${x},${y}`).toEqual(
        expected(table[`${x},${y}`] ?? [], kingCells, x, y, type === 'CAVALRY'),
      );
      // independent property oracle
      expect(new Set(got).size).toBe(got.length);
      expect(got).not.toContain(`${x},${y}`);
      for (const k of got) {
        const [tx, ty] = k.split(',').map(Number) as [number, number];
        expect(tx >= 0 && tx < 7 && ty >= 0 && ty < 7).toBe(true);
        const dx = Math.abs(tx - x);
        const dy = Math.abs(ty - y);
        if (type === 'KING' || mode === 'REPOSITION') expect(Math.max(dx, dy)).toBe(1);
        if (type === 'INFANTRY') expect(dx + dy).toBe(1);
        if (type === 'ARCHER' && mode === 'BASIC') expect([dx, dy]).toEqual([1, 1]);
        if (type === 'CAVALRY') {
          expect(dx === 0 || dy === 0).toBe(true);
          expect(dx + dy).toBeLessThanOrEqual(mode === 'BASIC' ? 1 : mode === 'NORMAL' ? 3 : 4);
        }
      }
    }
  });
});

describe.each(['CAVALRY/NORMAL', 'CAVALRY/GALLOP'] as const)(
  '%s with one blocker on the same line',
  (name) => {
    const mode: MoveMode = name === 'CAVALRY/NORMAL' ? 'NORMAL' : 'GALLOP';
    it.each([0, 1] as const)('blocker owned by seat %i (all start × blocker pairs)', (owner) => {
      const table = FX.singleBlockerSameLine[name] ?? {};
      let checked = 0;
      for (const [k, list] of Object.entries(table)) {
        const [s, b] = k.split('|') as [string, string];
        const [x, y] = s.split(',').map(Number) as [number, number];
        const [bx, by] = b.split(',').map(Number) as [number, number];
        const blocker: UnitSpec = { id: 'B', owner, type: 'ARCHER', x: bx, y: by };
        const { state, kingCells } = boardWith(x, y, 'CAVALRY', [blocker]);
        if (kingCells.includes(`${bx},${by}`)) continue;
        expect(keys(getLegalMoves(state, RULES, 'U', mode)), k).toEqual(
          expected(list, kingCells, x, y, true),
        );
        checked += 1;
      }
      expect(checked).toBeGreaterThan(550);
    });
  },
);

describe.each(['CAVALRY/BASIC', 'CAVALRY/NORMAL', 'CAVALRY/GALLOP'] as const)(
  '%s with one enemy infantry anywhere (ZoC)',
  (name) => {
    const mode: MoveMode = name.endsWith('BASIC')
      ? 'BASIC'
      : name.endsWith('NORMAL')
        ? 'NORMAL'
        : 'GALLOP';
    it('all 49 × 48 start/infantry pairs match the Python model', () => {
      const table = FX.singleEnemyInfantry[name] ?? {};
      let checked = 0;
      for (const [k, list] of Object.entries(table)) {
        const [s, i] = k.split('|') as [string, string];
        const [x, y] = s.split(',').map(Number) as [number, number];
        const [ix, iy] = i.split(',').map(Number) as [number, number];
        const inf: UnitSpec = { id: 'i', owner: 1, type: 'INFANTRY', x: ix, y: iy };
        const { state, kingCells } = boardWith(x, y, 'CAVALRY', [inf]);
        if (kingCells.includes(`${ix},${iy}`)) continue;
        // Our kings sit in corners; if a king cell is inside the infantry's ZoC or on the line it
        // changes nothing about stopping, only occupancy (handled by `expected`).
        expect(keys(getLegalMoves(state, RULES, 'U', mode)), k).toEqual(
          expected(list, kingCells, x, y, true),
        );
        checked += 1;
      }
      expect(checked).toBeGreaterThan(2200);
    });
  },
);

/**
 * Phase 1C — army validation, presets and deterministic auto-completion,
 * cross-validated against the independent Python reference
 * (fixtures/cross-validation/deployment.json, scripts/analysis/auto_deploy.py).
 */
import { describe, expect, it } from 'vitest';
import fixtureText from '../../../fixtures/cross-validation/deployment.json?raw';
import {
  FORMATION_PRESETS,
  FORMATION_PRESET_IDS,
  enumerateLegalArmies,
  validateCompleteDeployment,
  validatePartialDeployment,
  type Unit,
} from '../../../src/game';
import {
  ARMY_TYPES,
  compositionCost,
  isLegalComposition,
  maxNonKingUnits,
} from '../../../src/game/deployment/army';
import {
  autoCompletePlacements,
  chooseAdditions,
} from '../../../src/game/deployment/auto-complete';
import { presetPlacements } from '../../../src/game/deployment/presets';
import type { Seat, UnitType } from '../../../src/game/domain/unit';
import { nextUint32, randomInt } from '../../../src/game/random/prng';
import { RULES } from '../helpers';

type Cell = [UnitType, number, number];
interface Fixture {
  summary: { legalArmies: number; fullStrength: number; maxPoints: number; saturated: number };
  armies: { composition: [number, number, number]; cost: number; units: number }[];
  additions: { placed: [number, number, number]; add: [number, number, number] }[];
  presets: Record<string, Cell[]>;
  emptyResult: Cell[];
  placementCases: { placed: Cell[]; result: Cell[] }[];
}
const FX = JSON.parse(fixtureText) as Fixture;

const mirrorY = (seat: Seat, y: number) => (seat === 0 ? y : 6 - y);
let idn = 0;
const mk = (seat: Seat, type: UnitType, x: number, y: number): Unit => {
  idn += 1;
  const hp = RULES.units[type].hp;
  return { id: `t${idn}`, owner: seat, type, position: { x, y }, hp, maxHp: hp, shield: 0 };
};
const fromCells = (seat: Seat, cells: Cell[]) =>
  cells.map(([t, x, y]) => mk(seat, t, x, mirrorY(seat, y)));
const toCells = (
  seat: Seat,
  ps: { type: UnitType; position: { x: number; y: number } }[],
): Cell[] => ps.map((p) => [p.type, p.position.x, mirrorY(seat, p.position.y)]);
const comp = (c: [number, number, number]) => ({ INFANTRY: c[0], ARCHER: c[1], CAVALRY: c[2] });

describe('army enumeration (Python ↔ TypeScript)', () => {
  const ts = enumerateLegalArmies(RULES);
  it('the same legal army set, costs and unit counts', () => {
    const key = (c: { INFANTRY: number; ARCHER: number; CAVALRY: number }) =>
      `${c.INFANTRY},${c.ARCHER},${c.CAVALRY}`;
    const py = new Map(FX.armies.map((a) => [key(comp(a.composition)), a]));
    expect(ts.map(key).sort()).toEqual([...py.keys()].sort());
    for (const c of ts) {
      const a = py.get(key(c));
      expect(compositionCost(RULES, c)).toBe(a?.cost);
      expect(c.INFANTRY + c.ARCHER + c.CAVALRY).toBe(a?.units);
    }
  });
  it('summary counts are computed (not hard-coded) and match Python: 65 / 12 / 5 / 17', () => {
    const full = ts.filter(
      (c) => ARMY_TYPES.reduce((s, t) => s + c[t], 0) === maxNonKingUnits(RULES),
    );
    const maxPts = ts.filter((c) => compositionCost(RULES, c) === RULES.army.budget);
    const saturated = ts.filter(
      (c) => !ARMY_TYPES.some((t) => isLegalComposition(RULES, { ...c, [t]: c[t] + 1 })),
    );
    expect({
      legalArmies: ts.length,
      fullStrength: full.length,
      maxPoints: maxPts.length,
      saturated: saturated.length,
    }).toEqual(FX.summary);
    expect(FX.summary).toEqual({ legalArmies: 65, fullStrength: 12, maxPoints: 5, saturated: 17 });
  });
  it('per-type maxima and the budget come from the ruleset', () => {
    expect(isLegalComposition(RULES, { INFANTRY: 5, ARCHER: 0, CAVALRY: 0 })).toBe(false);
    expect(isLegalComposition(RULES, { INFANTRY: 4, ARCHER: 3, CAVALRY: 0 })).toBe(false); // 7 others
    expect(isLegalComposition(RULES, { INFANTRY: 0, ARCHER: 0, CAVALRY: 4 })).toBe(true); // 16 pts
    expect(isLegalComposition(RULES, { INFANTRY: 1, ARCHER: 0, CAVALRY: 4 })).toBe(true); // 19
    expect(isLegalComposition(RULES, { INFANTRY: 2, ARCHER: 0, CAVALRY: 4 })).toBe(false); // 22
  });
});

describe('formation presets', () => {
  const expected: Record<string, [number, number, number, number]> = {
    BALANCED: [2, 2, 2, 20],
    DEFENSIVE: [4, 1, 1, 19],
    CAVALRY_RUSH: [0, 1, 4, 19],
    ARCHER_PRESSURE: [2, 4, 0, 18],
  };
  it.each(FORMATION_PRESET_IDS.map((id) => [id]))(
    '%s: legal for both seats, GDD counts, Python table',
    (id) => {
      for (const seat of [0, 1] as const) {
        const ps = presetPlacements(RULES, seat, id);
        const units = ps.map((p) => mk(seat, p.type, p.position.x, p.position.y));
        expect(validateCompleteDeployment(units, RULES, seat)).toEqual([]);
        const n = (t: UnitType) => units.filter((u) => u.type === t).length;
        const cost = units.reduce((s, u) => s + RULES.units[u.type].cost, 0);
        expect([n('INFANTRY'), n('ARCHER'), n('CAVALRY'), cost]).toEqual(expected[id]);
        const king = units.find((u) => u.type === 'KING');
        expect(king?.position).toEqual({ x: 3, y: seat === 0 ? 0 : 6 });
        expect(toCells(seat, ps)).toEqual(FX.presets[id]);
      }
      expect(FORMATION_PRESETS[id].length).toBe(FX.presets[id]?.length);
    },
  );
  it('archer presets use both square colours when they have several archers', () => {
    for (const id of FORMATION_PRESET_IDS) {
      const archers = presetPlacements(RULES, 0, id).filter((p) => p.type === 'ARCHER');
      if (archers.length < 2) continue;
      const colours = new Set(archers.map((a) => (a.position.x + a.position.y) % 2));
      expect(colours.size, id).toBe(2);
    }
  });
});

describe('partial / complete deployment validation', () => {
  const v = (units: Unit[], seat: Seat = 0) =>
    validatePartialDeployment(units, RULES, seat).join(' | ');
  it('empty, king-less and under-spent formations are legal partial deployments', () => {
    expect(v([])).toBe('');
    expect(v([mk(0, 'ARCHER', 1, 1)])).toBe('');
    expect(validateCompleteDeployment([mk(0, 'KING', 0, 0)], RULES, 0)).toEqual([]); // king only
  });
  it.each<[string, Unit[], RegExp]>([
    [
      'over budget',
      [
        mk(0, 'CAVALRY', 0, 1),
        mk(0, 'CAVALRY', 1, 1),
        mk(0, 'CAVALRY', 2, 1),
        mk(0, 'CAVALRY', 3, 1),
        mk(0, 'ARCHER', 4, 1),
        mk(0, 'ARCHER', 5, 1),
      ],
      /budget/,
    ],
    ['5 infantry', [0, 1, 2, 3, 4].map((x) => mk(0, 'INFANTRY', x, 1)), /5 INFANTRY/],
    ['two kings', [mk(0, 'KING', 0, 0), mk(0, 'KING', 1, 0)], /KING/],
    ['king on the front row', [mk(0, 'KING', 3, 1)], /king row/],
    ['outside the rows', [mk(0, 'ARCHER', 3, 2)], /outside/],
    ['enemy rows', [mk(0, 'ARCHER', 3, 5)], /outside/],
    ['overlap', [mk(0, 'ARCHER', 3, 1), mk(0, 'INFANTRY', 3, 1)], /two units/],
    ['damaged unit', [{ ...mk(0, 'ARCHER', 3, 1), hp: 1 }], /full HP/],
    ['shielded unit', [{ ...mk(0, 'ARCHER', 3, 1), shield: 1 }], /shield/],
    ['foreign owner', [mk(1, 'ARCHER', 3, 1)], /does not belong/],
    [
      '7 units without a king',
      [0, 1, 2]
        .map((x) => mk(0, 'INFANTRY', x, 1))
        .concat([3, 4, 5, 6].map((x) => mk(0, 'ARCHER', x, 1))),
      /at most 6|units/,
    ],
    [
      'king row full without a king',
      [0, 1, 2, 3, 4, 5, 6]
        .slice(0, 6)
        .map((x) => mk(0, 'ARCHER', x, 0))
        .slice(0, 4)
        .concat([4, 5, 6].map((x) => mk(0, 'INFANTRY', x, 0))),
      /king/,
    ],
  ])('%s is rejected', (_n, units, pattern) => {
    expect(v(units)).toMatch(pattern);
  });
  it('a complete deployment needs exactly one king', () => {
    expect(validateCompleteDeployment([mk(0, 'ARCHER', 1, 1)], RULES, 0).join()).toMatch(
      /exactly 1 king/,
    );
  });
});

describe('auto-complete: composition (all 65 placed compositions vs Python)', () => {
  it.each(FX.additions.map((a) => [a.placed, a.add] as const))(
    'placed %j → add %j',
    (placed, add) => {
      const got = chooseAdditions(RULES, comp(placed));
      expect([got.INFANTRY, got.ARCHER, got.CAVALRY]).toEqual(add);
    },
  );
  it('empty board → BALANCED preset (2/2/2)', () => {
    for (const seat of [0, 1] as const) {
      const r = autoCompletePlacements(RULES, seat, []);
      expect(r.ok && r.usedPreset).toBe(true);
      if (r.ok) expect(toCells(seat, r.added as never)).toEqual(FX.emptyResult);
    }
  });
});

describe('auto-complete: placement (Python reference cases, both seats)', () => {
  it(`${FX.placementCases.length} random partial boards per seat give exactly the Python result`, () => {
    let checked = 0;
    for (const c of FX.placementCases) {
      for (const seat of [0, 1] as const) {
        const units = fromCells(seat, c.placed);
        const r = autoCompletePlacements(RULES, seat, units);
        if (!r.ok) throw new Error(r.reason);
        const all = [...units.map((u) => ({ type: u.type, position: u.position })), ...r.added];
        expect(toCells(seat, all)).toEqual(c.result);
        checked += 1;
      }
    }
    expect(checked).toBe(FX.placementCases.length * 2);
  });
});

/** Fixed-seed generator of legal partial deployments (independent of the Python one). */
function randomPartial(seed: number, seat: Seat): Unit[] {
  let s = seed >>> 0;
  const rnd = (n: number) => {
    const r = randomInt(s, n);
    s = r.state;
    return r.value;
  };
  const cells: { x: number; y: number }[] = [];
  for (const y of RULES.deployment.rows[seat]) for (let x = 0; x < 7; x += 1) cells.push({ x, y });
  for (let i = cells.length - 1; i > 0; i -= 1) {
    const j = rnd(i + 1);
    [cells[i], cells[j]] = [cells[j] as never, cells[i] as never];
  }
  const units: Unit[] = [];
  const target = rnd(8);
  for (const cell of cells) {
    if (units.length >= target) break;
    const type = (['KING', 'INFANTRY', 'ARCHER', 'CAVALRY'] as const)[rnd(4)] as UnitType;
    const cand = [...units, mk(seat, type, cell.x, cell.y)];
    if (validatePartialDeployment(cand, RULES, seat).length === 0) units.push(cand.at(-1) as Unit);
  }
  return units;
}

describe('auto-complete: property tests (fixed seeds)', () => {
  it('2,000 legal partial boards: legal, keeps every unit, deterministic, own data only', () => {
    let s = 20261205;
    let checked = 0;
    for (let i = 0; i < 1000; i += 1) {
      s = nextUint32(s).state;
      for (const seat of [0, 1] as const) {
        const units = randomPartial(s, seat);
        expect(validatePartialDeployment(units, RULES, seat)).toEqual([]);
        const r1 = autoCompletePlacements(RULES, seat, units);
        const r2 = autoCompletePlacements(
          RULES,
          seat,
          units.map((u) => ({ ...u, position: { ...u.position } })),
        );
        if (!r1.ok) throw new Error(r1.reason);
        expect(r2).toEqual(r1);
        const final = [
          ...units,
          ...r1.added.map((p) => mk(seat, p.type, p.position.x, p.position.y)),
        ];
        expect(validateCompleteDeployment(final, RULES, seat)).toEqual([]);
        // existing units unchanged (same id, type, cell)
        expect(final.slice(0, units.length)).toEqual(units);
        // no new unit on an occupied cell
        const occupied = new Set(units.map((u) => `${u.position.x},${u.position.y}`));
        for (const p of r1.added)
          expect(occupied.has(`${p.position.x},${p.position.y}`)).toBe(false);
        checked += 1;
      }
    }
    expect(checked).toBe(2000);
  });

  it('the function signature takes no opponent, seed or timing input', () => {
    expect(autoCompletePlacements.length).toBe(3); // (rules, seat, ownUnits)
  });

  it('king tie-break: centre, then nearest with smaller x on ties; never moves units', () => {
    const k = (units: Unit[]) => {
      const r = autoCompletePlacements(RULES, 0, units);
      return r.ok ? r.added.find((p) => p.type === 'KING')?.position : undefined;
    };
    expect(k([mk(0, 'ARCHER', 0, 1)])).toEqual({ x: 3, y: 0 });
    expect(k([mk(0, 'ARCHER', 3, 0)])).toEqual({ x: 2, y: 0 });
    expect(k([mk(0, 'ARCHER', 3, 0), mk(0, 'ARCHER', 2, 0)])).toEqual({ x: 4, y: 0 });
    expect(k([mk(0, 'ARCHER', 3, 0), mk(0, 'ARCHER', 2, 0), mk(0, 'INFANTRY', 4, 0)])).toEqual({
      x: 1,
      y: 0,
    });
  });

  it('archers alternate colours; cavalry goes to the flanks', () => {
    const r = autoCompletePlacements(RULES, 0, [mk(0, 'KING', 3, 0), mk(0, 'ARCHER', 2, 0)]);
    if (!r.ok) throw new Error(r.reason);
    const archers = r.added.filter((p) => p.type === 'ARCHER');
    expect(archers.length).toBeGreaterThan(0);
    expect((archers[0]?.position.x ?? 0) % 2).toBe(1); // existing (2,0) is even → odd next
    const cav = r.added.filter((p) => p.type === 'CAVALRY').map((p) => p.position.x);
    for (const x of cav) expect([0, 6, 1, 5]).toContain(x);
  });
});

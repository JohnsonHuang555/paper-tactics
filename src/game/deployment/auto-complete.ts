import type { Ruleset } from '../config/ruleset';
import { positionKey, type Position } from '../domain/position';
import type { Seat, Unit, UnitType } from '../domain/unit';
import {
  ARMY_TYPES,
  compositionCost,
  compositionOf,
  isLegalComposition,
  type ArmyComposition,
} from './army';
import {
  BACK,
  FRONT,
  centerX,
  compareKeys,
  toRelative,
  toWorld,
  type RelativeCell,
} from './geometry';
import { presetIssues, presetPlacements } from './presets';

/**
 * Deterministic auto-completion (GAME_RULES §8.3). Pure; uses ONLY the seat's
 * own units and the ruleset — never the opponent, the seed, the first seat or
 * timing. Mirrors `scripts/analysis/auto_deploy.py` exactly (cross-validated
 * by fixtures/cross-validation/deployment.json).
 */

/** One of the 5-layer composition tie-break keys, compared lexicographically (bigger wins). */
function compositionKey(rules: Ruleset, placed: ArmyComposition, add: ArmyComposition): number[] {
  const fin: ArmyComposition = {
    INFANTRY: placed.INFANTRY + add.INFANTRY,
    ARCHER: placed.ARCHER + add.ARCHER,
    CAVALRY: placed.CAVALRY + add.CAVALRY,
  };
  return [
    compositionCost(rules, fin), // 1. final points used
    ARMY_TYPES.filter((t) => fin[t] > 0).length, // 2. final type diversity
    ARMY_TYPES.reduce((s, t) => s + add[t], 0), // 3. added units (= final count; placed is fixed)
    Math.min(fin.INFANTRY, fin.ARCHER, fin.CAVALRY), // 4. final min(I, A, C)
    add.INFANTRY, // 5. additions lexicographic I > A > C
    add.ARCHER,
    add.CAVALRY,
  ];
}

/**
 * Units to ADD to `placed` (non-king counts). Enumerates every addition whose
 * final army is legal and takes the maximum key; the key ends with the full
 * addition vector, so the winner is unique.
 */
export function chooseAdditions(rules: Ruleset, placed: ArmyComposition): ArmyComposition {
  let best: ArmyComposition = { INFANTRY: 0, ARCHER: 0, CAVALRY: 0 };
  let bestKey: number[] | null = null;
  const max = (t: (typeof ARMY_TYPES)[number]) => rules.units[t].maxCount;
  for (let i = 0; i <= max('INFANTRY'); i += 1) {
    for (let a = 0; a <= max('ARCHER'); a += 1) {
      for (let c = 0; c <= max('CAVALRY'); c += 1) {
        const add = { INFANTRY: i, ARCHER: a, CAVALRY: c };
        const fin = {
          INFANTRY: placed.INFANTRY + i,
          ARCHER: placed.ARCHER + a,
          CAVALRY: placed.CAVALRY + c,
        };
        if (!isLegalComposition(rules, fin)) continue;
        const key = compositionKey(rules, placed, add);
        if (bestKey === null || compareKeys(key, bestKey) > 0) {
          best = add;
          bestKey = key;
        }
      }
    }
  }
  return best;
}

export interface Placement {
  readonly type: UnitType;
  readonly position: Position;
}

export type AutoCompleteResult =
  | { readonly ok: true; readonly added: readonly Placement[]; readonly usedPreset: boolean }
  | { readonly ok: false; readonly reason: string };

/**
 * Placements to add to a seat's legal partial deployment (existing units are
 * never moved, removed or changed). Creation order: [king], infantry,
 * archers, cavalry (or the BALANCED table for an empty deployment).
 */
export function autoCompletePlacements(
  rules: Ruleset,
  seat: Seat,
  units: readonly Unit[],
): AutoCompleteResult {
  return completePlacements(rules, seat, units, null);
}

/**
 * Phase 1D.1 FIXED_COMPOSITION: a complete formation for a GIVEN non-king
 * composition, placed from an empty deployment with exactly the auto-complete
 * placement rules (king back-row centre, infantry next to the king, archers by
 * colour, cavalry on the flanks). Pure, deterministic; the caller validates
 * the composition against the ruleset (illegal → `ok: false`).
 */
export function placementsForComposition(
  rules: Ruleset,
  seat: Seat,
  composition: ArmyComposition,
): AutoCompleteResult {
  if (!isLegalComposition(rules, composition)) {
    return { ok: false, reason: 'composition is not a legal army under this ruleset' };
  }
  return completePlacements(rules, seat, [], composition);
}

function completePlacements(
  rules: Ruleset,
  seat: Seat,
  units: readonly Unit[],
  forced: ArmyComposition | null,
): AutoCompleteResult {
  if (forced === null && units.length === 0 && presetIssues(rules, seat, 'BALANCED').length === 0) {
    // Formal rule (GAME_RULES §8.3 step 6): an empty deployment gets 均衡陣.
    return { ok: true, added: presetPlacements(rules, seat, 'BALANCED'), usedPreset: true };
  }
  // Otherwise the general algorithm below. For an EMPTY deployment this only
  // happens under an experimental ruleset where the fixed 均衡陣 table is
  // illegal (Phase 1D.1 P2-01 "experimental adaptation policy", DECISION_LOG
  // T-1D1-2): king + chooseAdditions + the same placement rules, with
  // usedPreset = false. v1.2-baseline never reaches this branch when empty.
  const occ = new Set(units.map((u) => positionKey(u.position)));
  const rel = (p: Position): RelativeCell => toRelative(rules, seat, p) ?? { rx: p.x, ry: BACK };
  const world = (c: RelativeCell) => toWorld(rules, seat, c);
  const free = (c: RelativeCell) => !occ.has(positionKey(world(c)));
  const cx = centerX(rules);
  const width = rules.board.width;
  const row = (ry: 0 | 1): RelativeCell[] => {
    const out: RelativeCell[] = [];
    for (let rx = 0; rx < width; rx += 1) out.push({ rx, ry });
    return out;
  };
  const sortBy = (cells: RelativeCell[], key: (c: RelativeCell) => number[]) =>
    [...cells].sort((a, b) => compareKeys(key(a), key(b)));
  const added: Placement[] = [];
  const take = (type: UnitType, c: RelativeCell | undefined): RelativeCell => {
    if (c === undefined) throw new RangeError('no free deployment cell'); // impossible: ≤ 7 units in 14 cells
    const position = world(c);
    occ.add(positionKey(position));
    added.push({ type, position });
    return c;
  };

  // 1. King: back row by (|x − centre|, x).
  const king = units.find((u) => u.type === 'KING');
  let kingCell: RelativeCell;
  if (king === undefined) {
    const cand = sortBy(row(BACK).filter(free), (c) => [Math.abs(c.rx - cx), c.rx])[0];
    if (cand === undefined)
      return { ok: false, reason: 'no empty king-row cell (invalid partial deployment)' };
    kingCell = take('KING', cand);
  } else {
    kingCell = rel(king.position);
  }

  // 2. Composition.
  const add = forced ?? chooseAdditions(rules, compositionOf(units));

  // 3. Infantry: king's front / left / right / back neighbours, then front row
  //    by (|x − c|, x), then everything by (front first, |x − c|, x).
  for (let n = 0; n < add.INFANTRY; n += 1) {
    const adj: RelativeCell[] = [];
    for (const [dx, dy] of [
      [0, 1],
      [-1, 0],
      [1, 0],
      [0, -1],
    ] as const) {
      const rx = kingCell.rx + dx;
      const ry = kingCell.ry + dy;
      if (rx >= 0 && rx < width && (ry === BACK || ry === FRONT)) adj.push({ rx, ry });
    }
    const all = [...row(BACK), ...row(FRONT)];
    const pri = [
      ...adj.filter(free),
      ...sortBy(row(FRONT).filter(free), (c) => [Math.abs(c.rx - cx), c.rx]),
      ...sortBy(all.filter(free), (c) => [-c.ry, Math.abs(c.rx - cx), c.rx]),
    ];
    take('INFANTRY', pri[0]);
  }

  // 4. Archers: target colour = the colour with fewer own archers (tie → even);
  //    back row first, then front; within a row (non-target colour, |x − c|, x).
  for (let n = 0; n < add.ARCHER; n += 1) {
    const archers = [
      ...units.filter((u) => u.type === 'ARCHER').map((u) => rel(u.position)),
      ...added.filter((p) => p.type === 'ARCHER').map((p) => rel(p.position)),
    ];
    const even = archers.filter((c) => (c.rx + c.ry) % 2 === 0).length;
    const want = even <= archers.length - even ? 0 : 1;
    const key = (c: RelativeCell) => [
      (c.rx + c.ry) % 2 !== want ? 1 : 0,
      Math.abs(c.rx - cx),
      c.rx,
    ];
    const pri = [...sortBy(row(BACK).filter(free), key), ...sortBy(row(FRONT).filter(free), key)];
    take('ARCHER', pri[0]);
  }

  // 5. Cavalry: front row by (−|x − c|, x) (flanks first), then back row likewise.
  for (let n = 0; n < add.CAVALRY; n += 1) {
    const key = (c: RelativeCell) => [-Math.abs(c.rx - cx), c.rx];
    const pri = [...sortBy(row(FRONT).filter(free), key), ...sortBy(row(BACK).filter(free), key)];
    take('CAVALRY', pri[0]);
  }
  return { ok: true, added, usedPreset: false };
}

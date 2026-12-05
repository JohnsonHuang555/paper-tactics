import { isInsideBoard } from '../../board/coordinates';
import type { MovementProfile, Ruleset } from '../../config/ruleset';
import { getCounterBonus } from '../../combat/damage';
import { getAttackProfile, isTargetInAttackRange } from '../../combat/attack';
import type { GameState } from '../../domain/game-state';
import { positionKey, type Position } from '../../domain/position';
import type { Seat, Unit } from '../../domain/unit';
import { planMovement } from '../../movement/legal-moves';

/**
 * Shared tactical features (Phase 1D.1, AI_EVALUATION_SPEC.md §3–§6).
 *
 * Movement reach REUSES the formal `planMovement` (blocking, straight lines
 * without turning, diagonal archer steps — hence the colour/parity limit —
 * infantry zone of control, no passing through enemies). Only the candidate
 * cells are pre-filtered by the profile's geometry for speed; every reported
 * cell is a cell the formal rules accept for that profile on the CURRENT
 * board. Damage uses the formal base damage + `getCounterBonus` (no AI copy
 * of the counter matrix) and the formal shield-first absorption.
 *
 * Threat classes (instruction §16):
 *   CERTAIN     — a basic attack from the attacker's CURRENT cell (no card, no move);
 *   POTENTIAL   — needs one BASIC move first (public board; next-turn AP);
 *   CONDITIONAL — needs a card (normal / gallop movement, extra attacks or damage);
 *                 weighted by an explicitly approximate probability, never by
 *                 the real hand (see belief.ts).
 */
const DIRS: Record<MovementProfile['directions'], readonly (readonly [number, number])[]> = {
  ORTHOGONAL: [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ],
  DIAGONAL: [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ],
  EIGHT: [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ],
};

/** Destinations of `unit` under `profile` on the current board (formal check per cell). */
export function reach(
  state: Pick<GameState, 'units'>,
  rules: Ruleset,
  unit: Unit,
  profile: MovementProfile,
): Position[] {
  const out: Position[] = [];
  const max = profile.pathMode === 'STEP' ? 1 : profile.maxDistance;
  for (const [dx, dy] of DIRS[profile.directions]) {
    for (let k = 1; k <= max; k += 1) {
      const p = { x: unit.position.x + dx * k, y: unit.position.y + dy * k };
      if (!isInsideBoard(p, rules.board)) break;
      if (planMovement(state, rules, unit, p, profile).ok) out.push(p);
    }
  }
  return out;
}

/** Per-unit reach sets, computed once per evaluated state. */
export interface UnitReach {
  readonly unit: Unit;
  /** BASIC move (1 AP, no card). */
  readonly basic: readonly Position[];
  /** Card movement: NORMAL ∪ GALLOP (cavalry) ∪ REPOSITION (archers). */
  readonly card: readonly Position[];
}

export function computeReach(state: Pick<GameState, 'units'>, rules: Ruleset): UnitReach[] {
  return state.units.map((unit) => {
    const m = rules.units[unit.type].movement;
    const basic = reach(state, rules, unit, m.basic);
    const card: Position[] = [];
    const seen = new Set(basic.map(positionKey));
    for (const profile of [m.normal, m.gallop, m.reposition]) {
      if (profile === undefined || profile === m.basic) continue;
      for (const p of reach(state, rules, unit, profile)) {
        const k = positionKey(p);
        if (!seen.has(k)) {
          seen.add(k);
          card.push(p);
        }
      }
    }
    return { unit, basic, card };
  });
}

/** Raw damage of one basic attack before shields (formal base damage + counter bonus). */
export function rawDamage(rules: Ruleset, attacker: Unit, target: Unit): number {
  return rules.units[attacker.type].baseDamage + getCounterBonus(rules, attacker.type, target.type);
}

/** Real HP loss of `raw` total damage on `target` (shield absorbs first, capped at HP). */
export function hpLoss(target: Unit, raw: number): number {
  return Math.max(0, Math.min(target.hp, raw - target.shield));
}

export interface TargetThreat {
  /** Max real HP loss from basic attacks without moving (≤ AP attacks). */
  readonly certain: number;
  /** Max real HP loss when one basic move is allowed (move + attack uses 2 AP). */
  readonly potential: number;
  /** Max real HP loss with card help (approximate; not weighted here). */
  readonly conditional: number;
}

const sumTop = (values: number[], n: number) =>
  values
    .sort((a, b) => b - a)
    .slice(0, Math.max(0, n))
    .reduce((s, v) => s + v, 0);

/**
 * How much real HP `attackerSeat` can take from `target` in ONE of its turns
 * with `ap` action points, by threat class. Each attacker attacks at most once
 * (maxAttacksPerUnit = 1); shields absorb the summed damage once (approximation
 * of sequential absorption, exact for one hit).
 */
export function threatOn(
  rules: Ruleset,
  reaches: readonly UnitReach[],
  attackerSeat: Seat,
  target: Unit,
  ap: number,
): TargetThreat {
  const certain: number[] = [];
  const moved: number[] = [];
  const carded: number[] = [];
  for (const r of reaches) {
    const a = r.unit;
    if (a.owner !== attackerSeat) continue;
    const profile = getAttackProfile(rules, a.type);
    const raw = rawDamage(rules, a, target);
    if (isTargetInAttackRange(profile, a.position, target.position)) {
      certain.push(raw);
      continue;
    }
    if (r.basic.some((c) => isTargetInAttackRange(profile, c, target.position))) {
      moved.push(raw);
      continue;
    }
    if (r.card.some((c) => isTargetInAttackRange(profile, c, target.position))) carded.push(raw);
  }
  const c = hpLoss(target, sumTop([...certain], ap));
  // One basic move + one attack costs 2 AP; with more AP the rest are certain attacks.
  const withMove =
    moved.length > 0 && ap >= 2
      ? hpLoss(target, Math.max(...moved) + sumTop([...certain], ap - 2))
      : 0;
  const p = Math.max(c, withMove);
  // Cards: a 1-AP card can move-then-attack (charge) or add +1 damage (assault)
  // or add a second attacker (pincer / volley): approximate as one extra hit.
  const pool = [...certain, ...moved, ...carded];
  const cond = pool.length > 0 ? hpLoss(target, sumTop([...pool], ap + 1) + 1) : 0;
  return { certain: c, potential: p, conditional: Math.max(p, cond) };
}

/** Can a unit of `seat` stand on `cell` next turn? (cell must be empty now.) */
export function captureReach(
  reaches: readonly UnitReach[],
  seat: Seat,
  cell: Position,
): { readonly potential: boolean; readonly conditional: boolean } {
  const k = positionKey(cell);
  let potential = false;
  let conditional = false;
  for (const r of reaches) {
    if (r.unit.owner !== seat) continue;
    if (r.basic.some((p) => positionKey(p) === k)) potential = true;
    else if (r.card.some((p) => positionKey(p) === k)) conditional = true;
  }
  return { potential, conditional };
}

/**
 * APPROXIMATE number of moves for `unit` to reach `cell` (BFS over the unit's
 * NORMAL profile geometry on a FIXED board: other units block, zone of control
 * ignored, the board is assumed not to change). A heuristic gradient only —
 * not a proven legal shortest path. Returns `cap` when unreachable.
 */
export function approxMoves(
  state: Pick<GameState, 'units'>,
  rules: Ruleset,
  unit: Unit,
  cell: Position,
  cap = 8,
): number {
  const profile = rules.units[unit.type].movement.normal;
  const occupied = new Set(
    state.units.filter((u) => u.id !== unit.id).map((u) => positionKey(u.position)),
  );
  const target = positionKey(cell);
  if (positionKey(unit.position) === target) return 0;
  const max = profile.pathMode === 'STEP' ? 1 : profile.maxDistance;
  let frontier: Position[] = [unit.position];
  const seen = new Set([positionKey(unit.position)]);
  for (let d = 1; d < cap; d += 1) {
    const next: Position[] = [];
    for (const from of frontier) {
      for (const [dx, dy] of DIRS[profile.directions]) {
        for (let k = 1; k <= max; k += 1) {
          const p = { x: from.x + dx * k, y: from.y + dy * k };
          if (!isInsideBoard(p, rules.board)) break;
          const key = positionKey(p);
          if (key === target) return d;
          if (occupied.has(key)) break;
          if (!seen.has(key)) {
            seen.add(key);
            next.push(p);
          }
        }
      }
    }
    if (next.length === 0) return cap;
    frontier = next;
  }
  return cap;
}

/**
 * HEURISTIC (not a proven legal path length): number of BASIC moves for
 * `unit` until some cell from which one of `targets` is in its FORMAL attack
 * range (`isTargetInAttackRange`). BFS over the unit's basic profile on a
 * FIXED board: every other unit blocks, zone of control is ignored, the board
 * is assumed not to change. Diagonal archer steps keep their colour, so the
 * archer parity limit is respected. 0 = already in range; `cap` = unreachable.
 */
export function approxMovesToAttack(
  state: Pick<GameState, 'units'>,
  rules: Ruleset,
  unit: Unit,
  targets: readonly Unit[],
  cap = 8,
): number {
  const attack = getAttackProfile(rules, unit.type);
  const inRange = (p: Position) =>
    targets.some((t) => isTargetInAttackRange(attack, p, t.position));
  if (inRange(unit.position)) return 0;
  const profile = rules.units[unit.type].movement.basic;
  const occupied = new Set(
    state.units.filter((u) => u.id !== unit.id).map((u) => positionKey(u.position)),
  );
  const max = profile.pathMode === 'STEP' ? 1 : profile.maxDistance;
  let frontier: Position[] = [unit.position];
  const seen = new Set([positionKey(unit.position)]);
  for (let d = 1; d < cap; d += 1) {
    const next: Position[] = [];
    for (const from of frontier) {
      for (const [dx, dy] of DIRS[profile.directions]) {
        for (let k = 1; k <= max; k += 1) {
          const p = { x: from.x + dx * k, y: from.y + dy * k };
          if (!isInsideBoard(p, rules.board)) break;
          const key = positionKey(p);
          if (occupied.has(key)) break;
          if (seen.has(key)) continue;
          seen.add(key);
          if (inRange(p)) return d;
          next.push(p);
        }
      }
    }
    if (next.length === 0) return cap;
    frontier = next;
  }
  return cap;
}

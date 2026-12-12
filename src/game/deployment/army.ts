import { validateArmyLimits } from '../config/limits';
import type { CoreRules } from '../config/core-rules';
import type { Ruleset } from '../config/ruleset';
import { positionKey } from '../domain/position';
import { UNIT_TYPES, type Seat, type Unit, type UnitType } from '../domain/unit';
import { backRowY, isDeploymentCell } from './geometry';

/** Non-king unit types, in the fixed priority order INFANTRY > ARCHER > CAVALRY (GAME_RULES §8.3). */
export const ARMY_TYPES = ['INFANTRY', 'ARCHER', 'CAVALRY'] as const;
export type ArmyType = (typeof ARMY_TYPES)[number];

export interface ArmyComposition {
  readonly INFANTRY: number;
  readonly ARCHER: number;
  readonly CAVALRY: number;
}

export const maxNonKingUnits = (rules: Pick<CoreRules, 'army'>): number =>
  rules.army.maxUnits - rules.army.kingCount;

export function compositionCost(rules: Ruleset, c: ArmyComposition): number {
  return ARMY_TYPES.reduce((sum, t) => sum + c[t] * rules.units[t].cost, 0);
}

export function compositionOf(units: readonly Unit[]): ArmyComposition {
  const n = (t: UnitType) => units.filter((u) => u.type === t).length;
  return { INFANTRY: n('INFANTRY'), ARCHER: n('ARCHER'), CAVALRY: n('CAVALRY') };
}

export function isLegalComposition(rules: Ruleset, c: ArmyComposition): boolean {
  const total = ARMY_TYPES.reduce((s, t) => s + c[t], 0);
  return (
    ARMY_TYPES.every(
      (t) => Number.isInteger(c[t]) && c[t] >= 0 && c[t] <= rules.units[t].maxCount,
    ) &&
    total <= maxNonKingUnits(rules) &&
    compositionCost(rules, c) <= rules.army.budget
  );
}

/** Every legal (INFANTRY, ARCHER, CAVALRY) army, plus one king. Order: I, then A, then C ascending. */
export function enumerateLegalArmies(rules: Ruleset): ArmyComposition[] {
  const out: ArmyComposition[] = [];
  const max = (t: ArmyType) => rules.units[t].maxCount;
  for (let i = 0; i <= max('INFANTRY'); i += 1) {
    for (let a = 0; a <= max('ARCHER'); a += 1) {
      for (let c = 0; c <= max('CAVALRY'); c += 1) {
        const comp = { INFANTRY: i, ARCHER: a, CAVALRY: c };
        if (isLegalComposition(rules, comp)) out.push(comp);
      }
    }
  }
  return out;
}

/**
 * Partial deployment of ONE seat (GAME_RULES §8.1). Allowed: no king yet,
 * unused budget, missing types, empty board. Required: own units only, fresh
 * units (full HP, no shield), inside the seat's rows, king on the king row,
 * no overlap, unique ids, army limits (budget / total / per type / ≤ 1 king,
 * via validateArmyLimits). Without a king: at most `maxUnits − kingCount`
 * other units AND at least one empty king-row cell (king slot reservation),
 * so every legal partial deployment can always be completed.
 */
export function validatePartialDeployment(
  units: readonly Unit[],
  rules: CoreRules,
  seat: Seat,
): string[] {
  const issues: string[] = [];
  const seen = new Set<string>();
  const ids = new Set<string>();
  for (const u of units) {
    if (u.owner !== seat) issues.push(`unit ${u.id} does not belong to seat ${seat}`);
    if (typeof u.id !== 'string' || u.id.length === 0) issues.push('unit id must be a string');
    else if (ids.has(u.id)) issues.push(`unit id ${u.id} is duplicated`);
    ids.add(u.id);
    if (!UNIT_TYPES.includes(u.type)) {
      issues.push(`unit ${u.id} has unknown type`);
      continue;
    }
    const def = rules.units[u.type];
    if (u.hp !== def.hp || u.maxHp !== def.hp) issues.push(`unit ${u.id} must have full HP`);
    if (u.shield !== 0) issues.push(`unit ${u.id} must have no shield`);
    if (!isDeploymentCell(rules, seat, u.position)) {
      issues.push(`unit ${u.id} is outside seat ${seat}'s deployment rows`);
      continue;
    }
    if (u.type === 'KING' && u.position.y !== backRowY(rules, seat)) {
      issues.push(`king ${u.id} must be on seat ${seat}'s king row`);
    }
    const k = positionKey(u.position);
    if (seen.has(k)) issues.push(`two units on ${k}`);
    seen.add(k);
  }
  issues.push(...validateArmyLimits(units, rules, seat));
  if (!units.some((u) => u.type === 'KING')) {
    const others = units.filter((u) => u.type !== 'KING').length;
    if (others > maxNonKingUnits(rules)) {
      issues.push(`without a king at most ${maxNonKingUnits(rules)} other units (king slot)`);
    }
    const kingRow = backRowY(rules, seat);
    let free = 0;
    for (let x = 0; x < rules.board.width; x += 1) {
      if (!seen.has(positionKey({ x, y: kingRow }))) free += 1;
    }
    if (free === 0) issues.push('the king row must keep at least one empty cell for the king');
  }
  return issues;
}

/** Lockable deployment: a valid partial deployment with exactly one king. */
export function validateCompleteDeployment(
  units: readonly Unit[],
  rules: CoreRules,
  seat: Seat,
): string[] {
  const issues = validatePartialDeployment(units, rules, seat);
  const kings = units.filter((u) => u.type === 'KING').length;
  if (kings !== rules.army.kingCount) {
    issues.push(`seat ${seat} needs exactly ${rules.army.kingCount} king (has ${kings})`);
  }
  return issues;
}

/**
 * Hypothetical units for a placement list (Phase 1D.1 P2-01): full ruleset HP,
 * no shield, placeholder ids OUTSIDE the engine id format (`u{seat}-candidate-i`),
 * so nothing is issued or consumed. Only for validation / queries.
 */
export function hypotheticalUnits(
  rules: Ruleset,
  seat: Seat,
  placements: readonly { readonly type: UnitType; readonly position: { x: number; y: number } }[],
  offset = 0,
): Unit[] {
  return placements.map((p, i) => {
    const hp = rules.units[p.type].hp;
    return {
      id: `u${seat}-candidate-${offset + i}`,
      owner: seat,
      type: p.type,
      position: { x: p.position.x, y: p.position.y },
      hp,
      maxHp: hp,
      shield: 0,
    };
  });
}

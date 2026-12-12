import type { Seat, Unit, UnitType } from '../domain/unit';
import { UNIT_TYPES } from '../domain/unit';
import type { CoreRules } from './core-rules';
import type { Ruleset } from './ruleset';

/**
 * Rule-derived limits. Every value is read from the ruleset (never hard-coded)
 * so the same helpers stay correct for experiment rulesets.
 * Internal: not exported from the public index.
 */

/** AP limit of a turn. `turnNumber` is the GLOBAL player-turn counter (both seats). */
export function getTurnActionPointLimit(rules: Ruleset, turnNumber: number): number {
  return turnNumber === 1 ? rules.turn.firstTurnActionPoints : rules.turn.actionPoints;
}

/**
 * Highest shield a unit type can legally hold. Shields only come from FORTIFY:
 * the exclusive effect (infantry only) and the generic effect (any unit).
 * Shields never stack (max), so the limit is the largest applicable source.
 */
export function getUnitShieldLimit(rules: Ruleset, unitType: UnitType): number {
  return unitType === 'INFANTRY'
    ? Math.max(rules.shields.fortifyExclusive, rules.shields.fortifyGeneric)
    : rules.shields.fortifyGeneric;
}

/**
 * Living-army limits of one seat: total units, per-type max counts and total
 * cost. Does NOT require a full army, every type, or a spent budget, and does
 * not check king presence (that depends on the game phase).
 * Returns stable, human-readable issues (empty = within limits).
 */
export function validateArmyLimits(
  units: readonly Unit[],
  rules: Pick<CoreRules, 'army' | 'units'>,
  seat: Seat,
): string[] {
  const issues: string[] = [];
  const counts: Record<UnitType, number> = { KING: 0, INFANTRY: 0, ARCHER: 0, CAVALRY: 0 };
  let total = 0;
  let cost = 0;
  for (const u of units) {
    if (u.owner !== seat || !UNIT_TYPES.includes(u.type)) continue;
    counts[u.type] += 1;
    total += 1;
    cost += rules.units[u.type].cost;
  }
  if (total > rules.army.maxUnits) {
    issues.push(`seat ${seat} has ${total} units (max ${rules.army.maxUnits})`);
  }
  for (const t of UNIT_TYPES) {
    const max = t === 'KING' ? rules.army.kingCount : rules.units[t].maxCount;
    if (counts[t] > max) issues.push(`seat ${seat} has ${counts[t]} ${t} (max ${max})`);
  }
  if (cost > rules.army.budget) {
    issues.push(`seat ${seat} army costs ${cost} (budget ${rules.army.budget})`);
  }
  return issues;
}

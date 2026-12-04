import { getUnitShieldLimit } from '../config/limits';
import type { Ruleset } from '../config/ruleset';
import type { Unit } from '../domain/unit';

/**
 * absorbed = min(shield, raw); remainingShield = shield − absorbed;
 * passThrough = raw − absorbed. Never negative, never NaN.
 */
export function absorbWithShield(
  shield: number,
  rawDamage: number,
): { readonly absorbed: number; readonly remainingShield: number; readonly passThrough: number } {
  if (!Number.isInteger(shield) || shield < 0) throw new RangeError(`invalid shield ${shield}`);
  if (!Number.isInteger(rawDamage) || rawDamage < 0)
    throw new RangeError(`invalid damage ${rawDamage}`);
  const absorbed = Math.min(shield, rawDamage);
  return { absorbed, remainingShield: shield - absorbed, passThrough: rawDamage - absorbed };
}

/**
 * INTERNAL shield primitive (non-stacking: max(existing, new)). Not exported
 * from the public index; FORTIFY authorization and expiry arrive in Phase 1B.
 * Throws if `value` exceeds the unit type's ruleset shield limit, so a buggy
 * card implementation cannot create an invalid state.
 */
export function grantShield(rules: Ruleset, unit: Unit, value: number): Unit {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`invalid shield ${value}`);
  const limit = getUnitShieldLimit(rules, unit.type);
  if (value > limit) throw new RangeError(`${unit.type} shield ${value} exceeds limit ${limit}`);
  return Object.freeze({ ...unit, shield: Math.max(unit.shield, value) });
}

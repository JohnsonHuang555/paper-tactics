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
 */
export function grantShield(unit: Unit, value: number): Unit {
  if (!Number.isInteger(value) || value < 0) throw new RangeError(`invalid shield ${value}`);
  return Object.freeze({ ...unit, shield: Math.max(unit.shield, value) });
}

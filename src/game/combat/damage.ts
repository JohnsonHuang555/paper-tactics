import { getUnitById } from '../board/occupancy';
import type { CoreRules } from '../config/core-rules';
import type { Ruleset } from '../config/ruleset';
import type { GameState } from '../domain/game-state';
import type { Unit, UnitType } from '../domain/unit';
import { absorbWithShield } from './shield';

export interface DamageResult {
  readonly baseDamage: number;
  readonly counterBonus: number;
  readonly cardBonus: number;
  readonly rawDamage: number;
  readonly absorbedDamage: number;
  /** Real HP lost: clamped to the target's current HP (overkill is not counted). */
  readonly hpLoss: number;
  readonly remainingHp: number;
  readonly remainingShield: number;
  readonly killed: boolean;
}

export function getCounterBonus(
  rules: Pick<CoreRules, 'counters'>,
  attacker: UnitType,
  target: UnitType,
): number {
  if (attacker === 'KING' || target === 'KING') return 0;
  return rules.counters[attacker]?.[target] ?? 0;
}

function assertNonNegativeInt(name: string, v: number): void {
  if (!Number.isInteger(v) || v < 0)
    throw new RangeError(`${name} must be a non-negative integer, got ${v}`);
}

/**
 * INTERNAL damage primitive. `cardBonus` may only come from an engine-authorized
 * card effect (Phase 1B). Not exported from the public index.
 */
export function computeDamage(
  rules: Pick<CoreRules, 'counters' | 'units'>,
  attacker: Unit,
  target: Unit,
  cardBonus: number,
): DamageResult {
  assertNonNegativeInt('cardBonus', cardBonus);
  assertNonNegativeInt('target.hp', target.hp);
  assertNonNegativeInt('target.shield', target.shield);
  const baseDamage = rules.units[attacker.type].baseDamage;
  const counterBonus = getCounterBonus(rules, attacker.type, target.type);
  const rawDamage = baseDamage + counterBonus + cardBonus;
  const { absorbed, remainingShield, passThrough } = absorbWithShield(target.shield, rawDamage);
  const hpLoss = Math.min(target.hp, passThrough);
  const remainingHp = target.hp - hpLoss;
  return Object.freeze({
    baseDamage,
    counterBonus,
    cardBonus,
    rawDamage,
    absorbedDamage: absorbed,
    hpLoss,
    remainingHp,
    remainingShield,
    killed: remainingHp === 0,
  });
}

/**
 * PUBLIC damage preview of a basic attack (no card bonus). Pure: does not
 * mutate state. Returns null when either unit does not exist.
 */
export function calculateDamage(
  state: Pick<GameState, 'units'>,
  rules: Ruleset,
  attackerId: string,
  targetId: string,
): DamageResult | null {
  const attacker = getUnitById(state, attackerId);
  const target = getUnitById(state, targetId);
  if (attacker === undefined || target === undefined) return null;
  return computeDamage(rules, attacker, target, 0);
}

/** INTERNAL: apply a computed result to the target. Returns null when the unit dies. */
export function resolveDamage(target: Unit, result: DamageResult): Unit | null {
  if (result.killed) return null;
  return Object.freeze({ ...target, hp: result.remainingHp, shield: result.remainingShield });
}

import { describe, expect, it } from 'vitest';
import damageText from '../../../fixtures/cross-validation/damage.json?raw';
import { calculateDamage, getCounterBonus, type UnitType } from '../../../src/game';
import { computeDamage, resolveDamage } from '../../../src/game/combat/damage';
import { absorbWithShield, grantShield } from '../../../src/game/combat/shield';
import { makeUnit } from '../../../src/game/testing/fixtures';
import { RULES, battle, must, snapshot } from '../helpers';

const TYPES: UnitType[] = ['KING', 'INFANTRY', 'ARCHER', 'CAVALRY'];
/** docs/GAME_RULES.md §4.1 matrix, typed in by hand (independent of the engine). */
const SPEC_MATRIX: Record<UnitType, Record<UnitType, number>> = {
  KING: { KING: 1, INFANTRY: 1, ARCHER: 1, CAVALRY: 1 },
  INFANTRY: { KING: 1, INFANTRY: 1, ARCHER: 1, CAVALRY: 2 },
  ARCHER: { KING: 1, INFANTRY: 2, ARCHER: 1, CAVALRY: 1 },
  CAVALRY: { KING: 1, INFANTRY: 1, ARCHER: 2, CAVALRY: 1 },
};
const PY = JSON.parse(damageText) as Record<string, number>;

const unit = (type: UnitType, extra: { hp?: number; shield?: number; owner?: 0 | 1 } = {}) =>
  makeUnit({ id: type, owner: extra.owner ?? 1, type, x: 0, y: 0, ...extra });

describe('damage matrix (all 16 combinations)', () => {
  it.each(TYPES.flatMap((a) => TYPES.map((t) => [a, t] as const)))('%s → %s', (a, t) => {
    const r = computeDamage(RULES, unit(a, { owner: 0 }), unit(t), 0);
    expect(r.rawDamage).toBe(SPEC_MATRIX[a][t]);
    expect(r.rawDamage).toBe(PY[`${a}>${t}`]);
    expect(r.counterBonus).toBe(SPEC_MATRIX[a][t] - 1);
    expect(getCounterBonus(RULES, a, t)).toBe(SPEC_MATRIX[a][t] - 1);
  });
  it('king never participates in counters', () => {
    for (const t of TYPES) {
      expect(getCounterBonus(RULES, 'KING', t)).toBe(0);
      expect(getCounterBonus(RULES, t, 'KING')).toBe(0);
    }
  });
});

describe('internal card bonus (+1 / +2) and shields', () => {
  it('+1 and +2 add to raw damage', () => {
    expect(computeDamage(RULES, unit('INFANTRY', { owner: 0 }), unit('KING'), 1).rawDamage).toBe(2);
    expect(computeDamage(RULES, unit('ARCHER', { owner: 0 }), unit('INFANTRY'), 2).rawDamage).toBe(
      4,
    );
  });
  it('partial absorption', () => {
    const r = computeDamage(
      RULES,
      unit('ARCHER', { owner: 0 }),
      unit('INFANTRY', { shield: 1 }),
      0,
    );
    expect(r).toMatchObject({
      rawDamage: 2,
      absorbedDamage: 1,
      hpLoss: 1,
      remainingHp: 3,
      remainingShield: 0,
      killed: false,
    });
  });
  it('full absorption is zero HP loss', () => {
    const r = computeDamage(RULES, unit('KING', { owner: 0 }), unit('INFANTRY', { shield: 2 }), 0);
    expect(r).toMatchObject({
      rawDamage: 1,
      absorbedDamage: 1,
      hpLoss: 0,
      remainingHp: 4,
      remainingShield: 1,
    });
  });
  it('overkill: hp loss clamped to current HP, never negative', () => {
    const r = computeDamage(RULES, unit('CAVALRY', { owner: 0 }), unit('ARCHER', { hp: 1 }), 2);
    expect(r).toMatchObject({ rawDamage: 4, hpLoss: 1, remainingHp: 0, killed: true });
    expect(resolveDamage(unit('ARCHER', { hp: 1 }), r)).toBeNull();
  });
  it('resolveDamage returns a new unit and does not mutate', () => {
    const target = unit('INFANTRY', { shield: 1 });
    const before = snapshot(target);
    const r = computeDamage(RULES, unit('ARCHER', { owner: 0 }), target, 0);
    const after = must(resolveDamage(target, r));
    expect(after).toMatchObject({ hp: 3, shield: 0 });
    expect(snapshot(target)).toBe(before);
  });
  it('rejects invalid numbers instead of producing NaN', () => {
    expect(() => computeDamage(RULES, unit('KING', { owner: 0 }), unit('KING'), -1)).toThrow(
      RangeError,
    );
    expect(() => computeDamage(RULES, unit('KING', { owner: 0 }), unit('KING'), 0.5)).toThrow(
      RangeError,
    );
    expect(() =>
      computeDamage(RULES, unit('KING', { owner: 0 }), unit('KING', { shield: -1 }), 0),
    ).toThrow(RangeError);
    expect(() => absorbWithShield(0, Number.NaN)).toThrow(RangeError);
    expect(() => absorbWithShield(Number.POSITIVE_INFINITY, 1)).toThrow(RangeError);
  });
  it('shield clamp: never negative; grantShield is non-stacking max()', () => {
    expect(absorbWithShield(2, 5)).toEqual({ absorbed: 2, remainingShield: 0, passThrough: 3 });
    expect(absorbWithShield(3, 1)).toEqual({ absorbed: 1, remainingShield: 2, passThrough: 0 });
    const u = unit('INFANTRY');
    expect(grantShield(RULES, u, RULES.shields.fortifyExclusive).shield).toBe(2);
    expect(grantShield(RULES, grantShield(RULES, u, 2), RULES.shields.fortifyGeneric).shield).toBe(
      2,
    );
    expect(grantShield(RULES, grantShield(RULES, u, 1), 2).shield).toBe(2);
    expect(() => grantShield(RULES, u, -1)).toThrow(RangeError);
    // ruleset per-type limit: infantry 2, others 1 — never stored above the limit
    expect(() => grantShield(RULES, u, 3)).toThrow(/exceeds limit 2/);
    expect(() => grantShield(RULES, unit('ARCHER'), 2)).toThrow(/exceeds limit 1/);
    expect(() => grantShield(RULES, unit('KING'), Number.NaN)).toThrow(RangeError);
    expect(grantShield(RULES, unit('CAVALRY'), 1).shield).toBe(1);
    expect(u.shield).toBe(0);
  });
});

describe('public calculateDamage preview', () => {
  const s = battle([
    { id: 'A', owner: 0, type: 'ARCHER', x: 3, y: 1 },
    { id: 'i', owner: 1, type: 'INFANTRY', x: 3, y: 3, shield: 1 },
  ]);
  it('derives damage from state only and never mutates it', () => {
    const before = snapshot(s);
    expect(calculateDamage(s, RULES, 'A', 'i')).toMatchObject({
      cardBonus: 0,
      rawDamage: 2,
      hpLoss: 1,
    });
    expect(calculateDamage(s, RULES, 'A', 'ghost')).toBeNull();
    expect(calculateDamage(s, RULES, 'ghost', 'i')).toBeNull();
    expect(snapshot(s)).toBe(before);
    // preview has no bonus parameter at all
    expect(calculateDamage.length).toBe(4);
  });
});

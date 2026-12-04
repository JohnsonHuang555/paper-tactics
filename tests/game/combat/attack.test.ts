import { describe, expect, it } from 'vitest';
import attackText from '../../../fixtures/cross-validation/attack.json?raw';
import {
  getAttackProfile,
  getExecutableAttackTargets,
  getLegalAttackTargets,
  getThreatenedCells,
  isTargetInAttackRange,
  type UnitType,
} from '../../../src/game';
import { createBattleState } from '../../../src/game/testing/fixtures';
import { P, RULES, battle, keys } from '../helpers';

const ATTACK = JSON.parse(attackText) as Record<UnitType, Record<string, string[]>>;
const TYPES: UnitType[] = ['KING', 'INFANTRY', 'ARCHER', 'CAVALRY'];

describe('threatened cells on all 49 cells (vs Python reference)', () => {
  it.each(TYPES)('%s', (type) => {
    for (let y = 0; y < 7; y += 1) {
      for (let x = 0; x < 7; x += 1) {
        const s = createBattleState({
          units: [{ id: 'U', owner: 0, type, x, y }],
          bases: [P(0, 0), P(6, 6)],
          validate: false,
        });
        expect(keys(getThreatenedCells(s, RULES, 'U')), `${type}@${x},${y}`).toEqual(
          ATTACK[type][`${x},${y}`],
        );
      }
    }
  });
});

describe('attack geometry', () => {
  const centre = (type: UnitType) => {
    const s = battle([{ id: 'U', owner: 0, type, x: 3, y: 3 }]);
    return keys(getThreatenedCells(s, RULES, 'U'));
  };
  it('king: Chebyshev 1 (8 cells)', () => {
    expect(centre('KING')).toEqual(['2,2', '3,2', '4,2', '2,3', '4,3', '2,4', '3,4', '4,4']);
  });
  it.each(['INFANTRY', 'CAVALRY'] as const)('%s: orthogonal melee', (t) => {
    expect(centre(t)).toEqual(['3,2', '2,3', '4,3', '3,4']);
  });
  it('archer: Manhattan 2..3 in every direction, never 1', () => {
    const cells = centre('ARCHER');
    expect(cells).toHaveLength(20);
    expect(cells).toContain('4,4'); // diagonal-adjacent (distance 2)
    expect(cells).toContain('3,5'); // straight 2
    expect(cells).toContain('3,0'); // straight 3
    expect(cells).not.toContain('3,4'); // distance 1
    expect(cells).not.toContain('3,3');
  });
  it('profiles are separate from movement', () => {
    expect(getAttackProfile(RULES, 'ARCHER')).toMatchObject({
      metric: 'MANHATTAN',
      minDistance: 2,
      maxDistance: 3,
    });
    expect(isTargetInAttackRange(getAttackProfile(RULES, 'KING'), P(0, 0), P(1, 1))).toBe(true);
    expect(isTargetInAttackRange(getAttackProfile(RULES, 'INFANTRY'), P(0, 0), P(1, 1))).toBe(
      false,
    );
  });
});

describe('targets', () => {
  const s = battle([
    { id: 'A', owner: 0, type: 'ARCHER', x: 3, y: 1 },
    { id: 'blk', owner: 0, type: 'INFANTRY', x: 3, y: 2 },
    { id: 'e1', owner: 1, type: 'INFANTRY', x: 3, y: 3 },
    { id: 'e2', owner: 1, type: 'CAVALRY', x: 4, y: 2 },
    { id: 'e3', owner: 1, type: 'CAVALRY', x: 3, y: 5 },
    { id: 'f1', owner: 0, type: 'CAVALRY', x: 2, y: 2 },
  ]);
  it('archer shoots over units; friendly and out-of-range units excluded; sorted', () => {
    expect(getLegalAttackTargets(s, RULES, 'A').map((u) => u.id)).toEqual(['e2', 'e1']);
  });
  it('empty for unknown unit; threatened cells include empty cells', () => {
    expect(getLegalAttackTargets(s, RULES, 'ghost')).toEqual([]);
    expect(getThreatenedCells(s, RULES, 'ghost')).toEqual([]);
    expect(keys(getThreatenedCells(s, RULES, 'A'))).toContain('1,0'); // empty cell, distance 3
    expect(keys(getThreatenedCells(s, RULES, 'A'))).not.toContain('0,0'); // distance 4
  });
  it('executable targets add phase/turn/ownership/AP/attack limit', () => {
    expect(getExecutableAttackTargets(s, RULES, 0, 'A').map((u) => u.id)).toEqual(['e2', 'e1']);
    expect(getExecutableAttackTargets(s, RULES, 1, 'e1')).toEqual([]);
    expect(getExecutableAttackTargets(s, RULES, 0, 'e1')).toEqual([]);
    expect(
      getExecutableAttackTargets(
        { ...s, turn: { ...s.turn, attackedUnitIds: ['A'] } },
        RULES,
        0,
        'A',
      ),
    ).toEqual([]);
    expect(
      getExecutableAttackTargets({ ...s, turn: { ...s.turn, actionPoints: 0 } }, RULES, 0, 'A'),
    ).toEqual([]);
    expect(getExecutableAttackTargets({ ...s, phase: 'DEPLOYMENT' }, RULES, 0, 'A')).toEqual([]);
  });
});

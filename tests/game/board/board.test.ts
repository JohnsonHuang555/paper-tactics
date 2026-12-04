import { describe, expect, it } from 'vitest';
import {
  chebyshevDistance,
  getDiagonalNeighbors,
  getEightDirectionNeighbors,
  getOrthogonalNeighbors,
  getStraightLinePath,
  getUnitAt,
  getUnitById,
  isInsideBoard,
  isOccupied,
  isSamePosition,
  manhattanDistance,
  validateGameState,
} from '../../../src/game';
import { isWellFormedPosition } from '../../../src/game/board/coordinates';
import { createBattleState } from '../../../src/game/testing/fixtures';
import { KING0, KING1, P, RULES, battle, keys } from '../helpers';

const B = RULES.board;

describe('coordinates', () => {
  it.each([
    [0, 0],
    [6, 0],
    [0, 6],
    [6, 6],
    [3, 3],
    [0, 3],
    [6, 3],
    [3, 0],
    [3, 6],
  ])('(%i,%i) is inside the 7x7 board', (x, y) => {
    expect(isInsideBoard(P(x, y), B)).toBe(true);
  });

  it.each([
    [-1, 0],
    [0, -1],
    [7, 0],
    [0, 7],
    [Number.NaN, 0],
    [0, Number.POSITIVE_INFINITY],
    [Number.NEGATIVE_INFINITY, 2],
    [1.5, 2],
    [2, 0.1],
  ])('(%s,%s) is rejected', (x, y) => {
    expect(isInsideBoard(P(x, y), B)).toBe(false);
  });

  it('well-formed positions need integer x and y', () => {
    expect(isWellFormedPosition({ x: 1, y: 2 })).toBe(true);
    expect(isWellFormedPosition({ x: '1', y: 2 })).toBe(false);
    expect(isWellFormedPosition({ x: 1 })).toBe(false);
    expect(isWellFormedPosition(null)).toBe(false);
    expect(isWellFormedPosition([1, 2])).toBe(false);
  });

  it('isSamePosition compares values', () => {
    expect(isSamePosition(P(2, 3), P(2, 3))).toBe(true);
    expect(isSamePosition(P(2, 3), P(3, 2))).toBe(false);
  });
});

describe('neighbours (corners, edges, centre)', () => {
  it('centre', () => {
    expect(keys(getOrthogonalNeighbors(P(3, 3), B))).toEqual(['3,2', '2,3', '4,3', '3,4']);
    expect(keys(getDiagonalNeighbors(P(3, 3), B))).toEqual(['2,2', '4,2', '2,4', '4,4']);
    expect(getEightDirectionNeighbors(P(3, 3), B)).toHaveLength(8);
  });
  it.each([
    [0, 0, 2, 1, 3],
    [6, 0, 2, 1, 3],
    [0, 6, 2, 1, 3],
    [6, 6, 2, 1, 3],
    [3, 0, 3, 2, 5],
    [0, 3, 3, 2, 5],
    [6, 3, 3, 2, 5],
    [3, 6, 3, 2, 5],
  ])('(%i,%i): orthogonal %i, diagonal %i, eight %i', (x, y, o, d, e) => {
    expect(getOrthogonalNeighbors(P(x, y), B)).toHaveLength(o);
    expect(getDiagonalNeighbors(P(x, y), B)).toHaveLength(d);
    expect(getEightDirectionNeighbors(P(x, y), B)).toHaveLength(e);
  });
});

describe('distance', () => {
  it.each([
    [P(0, 0), P(0, 0), 0, 0],
    [P(0, 0), P(1, 1), 2, 1],
    [P(3, 3), P(5, 4), 3, 2],
    [P(0, 6), P(6, 0), 12, 6],
    [P(2, 2), P(2, 5), 3, 3],
  ])('%o → %o: manhattan %i, chebyshev %i', (a, b, m, c) => {
    expect(manhattanDistance(a, b)).toBe(m);
    expect(chebyshevDistance(a, b)).toBe(c);
    expect(manhattanDistance(b, a)).toBe(m);
  });
});

describe('straight-line path', () => {
  it('orthogonal and diagonal lines exclude start, include end', () => {
    expect(keys(getStraightLinePath(P(3, 1), P(3, 4)) ?? [])).toEqual(['3,2', '3,3', '3,4']);
    expect(keys(getStraightLinePath(P(4, 4), P(1, 4)) ?? [])).toEqual(['3,4', '2,4', '1,4']);
    expect(keys(getStraightLinePath(P(0, 0), P(2, 2)) ?? [])).toEqual(['1,1', '2,2']);
  });
  it('non-straight or zero-length pairs return null', () => {
    expect(getStraightLinePath(P(0, 0), P(1, 2))).toBeNull();
    expect(getStraightLinePath(P(2, 2), P(2, 2))).toBeNull();
  });
});

describe('occupancy is derived from units (single source of truth)', () => {
  const s = battle([{ id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 3 }]);
  it('getUnitAt / isOccupied / getUnitById', () => {
    expect(getUnitAt(s, P(3, 3))?.id).toBe('I0');
    expect(isOccupied(s, P(3, 3))).toBe(true);
    expect(isOccupied(s, P(3, 4))).toBe(false);
    expect(getUnitAt(s, P(3, 4))).toBeUndefined();
    expect(getUnitById(s, 'I0')?.position).toEqual(P(3, 3));
  });
});

describe('state validation rejects bad boards', () => {
  const ok = battle([]);
  it('valid fixture has no issues', () => {
    expect(validateGameState(ok, RULES)).toEqual([]);
  });
  it.each([
    [
      'overlap',
      [KING0, KING1, { id: 'A', owner: 0 as const, type: 'INFANTRY' as const, x: 0, y: 0 }],
      /overlap/,
    ],
    [
      'duplicate id',
      [KING0, KING1, { id: 'K0', owner: 0 as const, type: 'INFANTRY' as const, x: 2, y: 2 }],
      /duplicate unit id/,
    ],
    [
      'NaN',
      [
        KING0,
        KING1,
        { id: 'A', owner: 0 as const, type: 'INFANTRY' as const, x: Number.NaN, y: 2 },
      ],
      /invalid position/,
    ],
    [
      'Infinity',
      [
        KING0,
        KING1,
        {
          id: 'A',
          owner: 0 as const,
          type: 'INFANTRY' as const,
          x: 2,
          y: Number.POSITIVE_INFINITY,
        },
      ],
      /invalid position/,
    ],
    [
      'fraction',
      [KING0, KING1, { id: 'A', owner: 0 as const, type: 'INFANTRY' as const, x: 2.5, y: 2 }],
      /invalid position/,
    ],
    [
      'negative',
      [KING0, KING1, { id: 'A', owner: 0 as const, type: 'INFANTRY' as const, x: -1, y: 2 }],
      /invalid position/,
    ],
    [
      'outside',
      [KING0, KING1, { id: 'A', owner: 0 as const, type: 'INFANTRY' as const, x: 7, y: 2 }],
      /invalid position/,
    ],
    [
      'hp above max',
      [KING0, KING1, { id: 'A', owner: 0 as const, type: 'ARCHER' as const, x: 2, y: 2, hp: 3 }],
      /hp out of range/,
    ],
    [
      'negative shield',
      [
        KING0,
        KING1,
        { id: 'A', owner: 0 as const, type: 'ARCHER' as const, x: 2, y: 2, shield: -1 },
      ],
      /shield/,
    ],
    ['missing king', [KING0], /no king/],
    [
      'two kings',
      [KING0, KING1, { id: 'K2', owner: 0 as const, type: 'KING' as const, x: 1, y: 0 }],
      /seat 0 has 2 KING \(max 1\)/,
    ],
  ])('%s', (_label, units, pattern) => {
    const s = createBattleState({ units, validate: false, bases: [P(0, 0), P(6, 6)] });
    expect(validateGameState(s, RULES).join('\n')).toMatch(pattern);
  });

  it('bases must be on the king row; turn records must reference active units', () => {
    const s = createBattleState({
      units: [KING0, KING1],
      bases: [P(0, 1), P(6, 6)],
      validate: false,
    });
    expect(validateGameState(s, RULES).join()).toMatch(/king row/);
    const t = createBattleState({
      units: [KING0, KING1],
      movedUnitIds: ['K1', 'ghost'],
      validate: false,
    });
    const issues = validateGameState(t, RULES).join();
    expect(issues).toMatch(/inactive seat/);
    expect(issues).toMatch(/missing unit ghost/);
  });

  it('ruleset version, AP, turn number and FINISHED/result consistency', () => {
    const bad = {
      ...ok,
      rulesetVersion: 'v1.1-original',
      turn: { ...ok.turn, actionPoints: 3, turnNumber: 0 },
      phase: 'FINISHED' as const,
    };
    const issues = validateGameState(bad, RULES).join();
    expect(issues).toMatch(/rulesetVersion/);
    expect(issues).toMatch(/actionPoints/);
    expect(issues).toMatch(/turnNumber/);
    expect(issues).toMatch(/FINISHED/);
  });

  it('a unit on the enemy base in an unfinished game is invalid', () => {
    const s = createBattleState({
      units: [KING0, KING1, { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 6 }],
      bases: [P(0, 0), P(3, 6)],
      validate: false,
    });
    expect(validateGameState(s, RULES).join()).toMatch(/enemy base/);
  });
});

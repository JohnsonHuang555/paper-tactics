import { describe, expect, it } from 'vitest';
import {
  applyAction,
  getExecutableMoves,
  getLegalMoves,
  getMovementPath,
  resolveMovementProfile,
  validateMovementPath,
} from '../../../src/game';
import { MOVE_MODES } from '../../../src/game/movement/movement-profile';
import { P, RULES, battle, keys, must } from '../helpers';

const centre = (type: 'KING' | 'INFANTRY' | 'ARCHER' | 'CAVALRY', x = 3, y = 3) =>
  battle([{ id: 'U', owner: 0, type, x, y }]);

describe('king', () => {
  it('moves one cell in eight directions', () => {
    expect(keys(getLegalMoves(centre('KING'), RULES, 'U'))).toEqual([
      '2,2',
      '3,2',
      '4,2',
      '2,3',
      '4,3',
      '2,4',
      '3,4',
      '4,4',
    ]);
  });
  it('cannot move two cells', () => {
    expect(getMovementPath(centre('KING'), RULES, 'U', P(3, 5)).ok).toBe(false);
  });
});

describe('infantry', () => {
  it('moves orthogonally only', () => {
    expect(keys(getLegalMoves(centre('INFANTRY'), RULES, 'U'))).toEqual([
      '3,2',
      '2,3',
      '4,3',
      '3,4',
    ]);
    const r = getMovementPath(centre('INFANTRY'), RULES, 'U', P(4, 4));
    expect(r.ok ? 'ok' : r.error.code).toBe('ILLEGAL_DESTINATION');
  });
});

describe('archer', () => {
  it('basic moves diagonally only', () => {
    expect(keys(getLegalMoves(centre('ARCHER'), RULES, 'U'))).toEqual(['2,2', '4,2', '2,4', '4,4']);
  });
  it('stays on its colour with BASIC, REPOSITION can change colour', () => {
    const s = centre('ARCHER');
    for (const p of getLegalMoves(s, RULES, 'U')) expect((p.x + p.y) % 2).toBe(0);
    const repo = getLegalMoves(s, RULES, 'U', 'REPOSITION');
    expect(repo).toHaveLength(8);
    expect(repo.some((p) => (p.x + p.y) % 2 === 1)).toBe(true);
  });
  it('NORMAL move equals BASIC for archers', () => {
    expect(getLegalMoves(centre('ARCHER'), RULES, 'U', 'NORMAL')).toEqual(
      getLegalMoves(centre('ARCHER'), RULES, 'U'),
    );
  });
});

describe('cavalry', () => {
  const s = centre('CAVALRY', 3, 1);
  it('basic = 1 cell orthogonal', () => {
    expect(keys(getLegalMoves(s, RULES, 'U'))).toEqual(['3,0', '2,1', '4,1', '3,2']);
  });
  it('normal = straight line up to 3', () => {
    expect(keys(getLegalMoves(s, RULES, 'U', 'NORMAL'))).toEqual([
      '3,0',
      '0,1',
      '1,1',
      '2,1',
      '4,1',
      '5,1',
      '6,1',
      '3,2',
      '3,3',
      '3,4',
    ]);
  });
  it('gallop = straight line up to 4', () => {
    expect(keys(getLegalMoves(s, RULES, 'U', 'GALLOP'))).toContain('3,5');
    expect(keys(getLegalMoves(s, RULES, 'U', 'GALLOP'))).not.toContain('3,6');
  });
  it('cannot turn or move diagonally', () => {
    for (const d of [P(4, 3), P(4, 2), P(2, 2)]) {
      const r = getMovementPath(s, RULES, 'U', d, 'NORMAL');
      expect(r.ok ? 'ok' : r.error.code).toBe('ILLEGAL_DESTINATION');
    }
  });
  it.each([0, 1] as const)('cannot pass through a unit of seat %i', (owner) => {
    const b = battle([
      { id: 'U', owner: 0, type: 'CAVALRY', x: 3, y: 1 },
      { id: 'X', owner, type: 'ARCHER', x: 3, y: 3 },
    ]);
    const r = getMovementPath(b, RULES, 'U', P(3, 4), 'NORMAL');
    expect(r.ok ? 'ok' : r.error.code).toBe('PATH_BLOCKED');
    expect(keys(getLegalMoves(b, RULES, 'U', 'NORMAL')).filter((k) => k.startsWith('3,'))).toEqual([
      '3,0',
      '3,2',
    ]);
  });
});

describe('all units', () => {
  it.each(['KING', 'INFANTRY', 'ARCHER', 'CAVALRY'] as const)(
    '%s cannot enter an occupied cell or stay in place',
    (type) => {
      const b = battle([
        { id: 'U', owner: 0, type, x: 3, y: 3 },
        { id: 'F', owner: 0, type: 'INFANTRY', x: 3, y: 4 },
        { id: 'E', owner: 1, type: 'INFANTRY', x: 4, y: 4 },
      ]);
      for (const p of getLegalMoves(b, RULES, 'U', type === 'CAVALRY' ? 'NORMAL' : 'BASIC')) {
        expect(['3,4', '4,4', '3,3']).not.toContain(`${p.x},${p.y}`);
      }
      const self = getMovementPath(b, RULES, 'U', P(3, 3));
      expect(self.ok ? 'ok' : self.error.code).toBe('ILLEGAL_DESTINATION');
    },
  );

  it('occupied destination vs blocked path vs off-board', () => {
    const b = battle([
      { id: 'U', owner: 0, type: 'CAVALRY', x: 0, y: 2 },
      { id: 'E', owner: 1, type: 'ARCHER', x: 0, y: 3 },
    ]);
    const code = (r: ReturnType<typeof getMovementPath>) => (r.ok ? 'ok' : r.error.code);
    expect(code(getMovementPath(b, RULES, 'U', P(0, 3), 'NORMAL'))).toBe('DESTINATION_OCCUPIED');
    expect(code(getMovementPath(b, RULES, 'U', P(0, 4), 'NORMAL'))).toBe('PATH_BLOCKED');
    expect(code(getMovementPath(b, RULES, 'U', P(-1, 2), 'NORMAL'))).toBe('INVALID_POSITION');
    expect(code(getMovementPath(b, RULES, 'ghost', P(0, 1)))).toBe('UNIT_NOT_FOUND');
  });

  it('results are unique, sorted (y, x), inside the board and exclude the start', () => {
    for (const type of ['KING', 'INFANTRY', 'ARCHER', 'CAVALRY'] as const) {
      for (const mode of MOVE_MODES) {
        const moves = getLegalMoves(centre(type, 1, 5), RULES, 'U', mode);
        const ks = keys(moves);
        expect(new Set(ks).size).toBe(ks.length);
        const sorted = [...moves].sort((a, b) => a.y - b.y || a.x - b.x);
        expect(moves).toEqual(sorted);
        expect(ks).not.toContain('1,5');
      }
    }
  });
});

describe('movement profiles', () => {
  it('special profiles exist only for the right unit types', () => {
    expect(resolveMovementProfile(RULES, 'ARCHER', 'REPOSITION')).toHaveProperty(
      'directions',
      'EIGHT',
    );
    expect(resolveMovementProfile(RULES, 'CAVALRY', 'GALLOP')).toHaveProperty('maxDistance', 4);
    expect(resolveMovementProfile(RULES, 'INFANTRY', 'GALLOP')).toHaveProperty(
      'code',
      'INVALID_MOVE_MODE',
    );
    expect(resolveMovementProfile(RULES, 'KING', 'REPOSITION')).toHaveProperty(
      'code',
      'INVALID_MOVE_MODE',
    );
    expect(getLegalMoves(centre('KING'), RULES, 'U', 'GALLOP')).toEqual([]);
    expect(getLegalMoves(centre('KING'), RULES, 'ghost')).toEqual([]);
    const r = getMovementPath(centre('KING'), RULES, 'U', P(3, 4), 'GALLOP');
    expect(r.ok ? 'ok' : r.error.code).toBe('INVALID_MOVE_MODE');
  });

  it('validateMovementPath accepts only the engine path', () => {
    const s = centre('CAVALRY', 3, 1);
    expect(validateMovementPath(s, RULES, 'U', [P(3, 2), P(3, 3)], 'NORMAL').ok).toBe(true);
    expect(validateMovementPath(s, RULES, 'U', [P(3, 3)], 'NORMAL').ok).toBe(false);
    expect(validateMovementPath(s, RULES, 'U', [], 'NORMAL').ok).toBe(false);
    expect(validateMovementPath(s, RULES, 'U', [P(4, 2)], 'NORMAL').ok).toBe(false);
  });
});

describe('geometric vs executable moves', () => {
  it('executable moves respect turn, ownership, AP and the move limit', () => {
    const s = battle([
      { id: 'U', owner: 0, type: 'CAVALRY', x: 3, y: 1 },
      { id: 'E', owner: 1, type: 'CAVALRY', x: 3, y: 5 },
    ]);
    expect(getExecutableMoves(s, RULES, 0, 'U')).toEqual(getLegalMoves(s, RULES, 'U', 'BASIC'));
    expect(getExecutableMoves(s, RULES, 1, 'E')).toEqual([]);
    expect(getExecutableMoves(s, RULES, 0, 'E')).toEqual([]);
    expect(
      getExecutableMoves({ ...s, turn: { ...s.turn, actionPoints: 0 } }, RULES, 0, 'U'),
    ).toEqual([]);
    expect(
      getExecutableMoves({ ...s, turn: { ...s.turn, movedUnitIds: ['U'] } }, RULES, 0, 'U'),
    ).toEqual([]);
    expect(getExecutableMoves(s, RULES, 0, 'ghost')).toEqual([]);
    // geometric query still answers for the inactive seat's unit
    expect(getLegalMoves(s, RULES, 'E').length).toBeGreaterThan(0);
  });

  it('a BASIC_MOVE can never reach a Gallop/Normal destination', () => {
    const s = battle([{ id: 'U', owner: 0, type: 'CAVALRY', x: 3, y: 1 }]);
    const r = applyAction(s, RULES, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'U',
      destination: P(3, 5),
    });
    expect(r.ok ? 'ok' : r.error.code).toBe('ILLEGAL_DESTINATION');
    const forged = applyAction(s, RULES, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'U',
      destination: P(3, 5),
      movementProfile: 'GALLOP',
      maxDistance: 4,
    });
    expect(forged.ok ? 'ok' : forged.error.code).toBe('MALFORMED_ACTION');
    expect(must(forged.state)).toBe(s);
  });
});

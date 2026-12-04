import { describe, expect, it } from 'vitest';
import {
  applyAction,
  getFirstZoneOfControlStop,
  getLegalMoves,
  getMovementPath,
  getZoneOfControlCells,
  isInEnemyZoneOfControl,
} from '../../../src/game';
import { P, RULES, battle, keys, must } from '../helpers';

const code = (r: ReturnType<typeof getMovementPath>) => (r.ok ? 'ok' : r.error.code);
const column = (moves: ReturnType<typeof getLegalMoves>, x: number) =>
  keys(moves.filter((p) => p.x === x));

describe('zone of control cells', () => {
  it('orthogonal neighbours of living infantry of one seat, merged and sorted', () => {
    const s = battle([
      { id: 'i1', owner: 1, type: 'INFANTRY', x: 4, y: 3 },
      { id: 'i2', owner: 1, type: 'INFANTRY', x: 4, y: 5 },
      { id: 'a1', owner: 1, type: 'ARCHER', x: 1, y: 3 },
    ]);
    expect(keys(getZoneOfControlCells(s, RULES, 1))).toEqual([
      '4,2',
      '3,3',
      '5,3',
      '4,4',
      '3,5',
      '5,5',
      '4,6',
    ]);
    expect(getZoneOfControlCells(s, RULES, 0)).toEqual([]);
    expect(isInEnemyZoneOfControl(s, RULES, P(4, 4), 0)).toBe(true);
    expect(isInEnemyZoneOfControl(s, RULES, P(4, 4), 1)).toBe(false);
    expect(getFirstZoneOfControlStop(s, RULES, [P(3, 1), P(3, 2), P(3, 3)], 0)).toBe(2);
    expect(getFirstZoneOfControlStop(s, RULES, [P(0, 1)], 0)).toBe(-1);
  });
});

describe('cavalry and enemy ZoC (regression list, GAME_RULES §3.5)', () => {
  it('no ZoC: full straight line', () => {
    const s = battle([{ id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 1 }]);
    expect(column(getLegalMoves(s, RULES, 'C', 'NORMAL'), 3)).toEqual(['3,0', '3,2', '3,3', '3,4']);
  });

  it('single ZoC: stops on the first ZoC cell, cannot declare beyond it', () => {
    const s = battle([
      { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 1 },
      { id: 'i', owner: 1, type: 'INFANTRY', x: 4, y: 3 },
    ]);
    expect(column(getLegalMoves(s, RULES, 'C', 'GALLOP'), 3)).toEqual(['3,0', '3,2', '3,3']);
    const stop = getMovementPath(s, RULES, 'C', P(3, 3), 'NORMAL');
    expect(stop.ok && stop.stoppedByZoneOfControl).toBe(true);
    expect(code(getMovementPath(s, RULES, 'C', P(3, 4), 'NORMAL'))).toBe('ZOC_VIOLATION');
  });

  it('overlapping ZoC adds nothing', () => {
    const one = battle([
      { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 1 },
      { id: 'i', owner: 1, type: 'INFANTRY', x: 4, y: 3 },
    ]);
    const two = battle([
      { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 1 },
      { id: 'i', owner: 1, type: 'INFANTRY', x: 4, y: 3 },
      { id: 'j', owner: 1, type: 'INFANTRY', x: 2, y: 3 },
    ]);
    expect(column(getLegalMoves(two, RULES, 'C', 'NORMAL'), 3)).toEqual(
      column(getLegalMoves(one, RULES, 'C', 'NORMAL'), 3),
    );
  });

  it('starting in ZoC: may leave; to a non-ZoC cell continues; consecutive ZoC stops again', () => {
    const s = battle([
      { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 3 },
      { id: 'i', owner: 1, type: 'INFANTRY', x: 4, y: 3 },
    ]);
    expect(column(getLegalMoves(s, RULES, 'C', 'NORMAL'), 3)).toEqual([
      '3,0',
      '3,1',
      '3,2',
      '3,4',
      '3,5',
      '3,6',
    ]);
    const chain = battle([
      { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 3 },
      { id: 'i', owner: 1, type: 'INFANTRY', x: 4, y: 3 },
      { id: 'j', owner: 1, type: 'INFANTRY', x: 4, y: 4 },
    ]);
    expect(column(getLegalMoves(chain, RULES, 'C', 'NORMAL'), 3).filter((k) => k > '3,3')).toEqual([
      '3,4',
    ]);
  });

  it('own infantry never stops own cavalry', () => {
    const s = battle([
      { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 1 },
      { id: 'I', owner: 0, type: 'INFANTRY', x: 4, y: 3 },
    ]);
    expect(column(getLegalMoves(s, RULES, 'C', 'NORMAL'), 3)).toContain('3,4');
  });

  it('ZoC affects only cavalry', () => {
    const s = battle([
      { id: 'K', owner: 0, type: 'INFANTRY', x: 3, y: 2 },
      { id: 'i', owner: 1, type: 'INFANTRY', x: 4, y: 3 },
    ]);
    // infantry steps into an enemy ZoC cell and that is just a normal 1-step move
    const r = getMovementPath(s, RULES, 'K', P(3, 3));
    expect(r.ok && !r.stoppedByZoneOfControl).toBe(true);
  });

  it('basic move into ZoC is legal and reported', () => {
    const s = battle([
      { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 2 },
      { id: 'i', owner: 1, type: 'INFANTRY', x: 4, y: 3 },
    ]);
    const r = applyAction(s, RULES, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'C',
      destination: P(3, 3),
    });
    expect(r.ok).toBe(true);
    const moved = must(r.ok ? r.events.find((e) => e.type === 'UNIT_MOVED') : undefined);
    expect(moved.stoppedByZoneOfControl).toBe(true);
  });

  it('path re-opens immediately when the infantry dies (same turn)', () => {
    const s = battle([
      { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 1 },
      { id: 'A', owner: 0, type: 'ARCHER', x: 4, y: 1 },
      { id: 'i', owner: 1, type: 'INFANTRY', x: 4, y: 3, hp: 1 },
    ]);
    expect(column(getLegalMoves(s, RULES, 'C', 'NORMAL'), 3)).not.toContain('3,4');
    const r = applyAction(s, RULES, { type: 'BASIC_ATTACK', seat: 0, unitId: 'A', targetId: 'i' });
    expect(r.ok).toBe(true);
    const after = must(r.ok ? r.state : null);
    expect(getZoneOfControlCells(after, RULES, 1)).toEqual([]);
    expect(column(getLegalMoves(after, RULES, 'C', 'NORMAL'), 3)).toContain('3,4');
  });

  it('ZoC stop exactly on the enemy base captures it', () => {
    const s = battle(
      [
        { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 5 },
        { id: 'K1', owner: 1, type: 'KING', x: 6, y: 6 },
        { id: 'i', owner: 1, type: 'INFANTRY', x: 2, y: 6 },
      ],
      { bases: [P(0, 0), P(3, 6)] },
    );
    const r = applyAction(s, RULES, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'C',
      destination: P(3, 6),
    });
    expect(r.ok && r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
    const moved = must(r.ok ? r.events.find((e) => e.type === 'UNIT_MOVED') : undefined);
    expect(moved.stoppedByZoneOfControl).toBe(true);
  });
});

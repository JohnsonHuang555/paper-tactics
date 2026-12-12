import { describe, expect, it } from 'vitest';
import type { Unit } from '../../../src/game/domain/unit';
import type { CardIdV2 } from '../../../src/game/v2/config/card-ids';
import { CARD_CATALOG_V2 } from '../../../src/game/v2/config/catalog';
import type { GameEventV2 } from '../../../src/game/v2/domain/event';
import type { GameStateV2 } from '../../../src/game/v2/domain/state';
import { swapV2 } from '../../../src/game/v2/engine/atomic';
import { applyActionV2 } from '../../../src/game/v2/engine/apply';
import { previewPlayV2 } from '../../../src/game/v2/legal/preview';
import {
  R,
  advScene,
  apply,
  at,
  hpOf,
  kingsAt,
  must,
  play,
  reject,
  unit,
  withShield,
  withUnits,
} from './helpers';

const run = (s: GameStateV2, input: unknown): { state: GameStateV2; events: GameEventV2[] } => {
  const r = applyActionV2(s, R, input);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return { state: r.state, events: [...r.events] };
};
const types = (events: readonly GameEventV2[]) => events.map((e) => e.type);
const attacked = (events: readonly GameEventV2[]) =>
  events.flatMap((e) => (e.type === 'UNIT_ATTACKED' ? [e.targetId] : []));
const stepsOf = (s: GameStateV2, input: unknown) => {
  const p = previewPlayV2(s, R, input);
  if (!p.ok || p.kind !== 'DETERMINISTIC') throw new Error('expected a deterministic preview');
  return p.steps.map((x) => `${x.effect}:${x.outcome}`);
};
const mv = (unitId: string, x: number, y: number) => ({ unitId, destination: { x, y } });
const atk = (attackerId: string, targetId: string) => ({ attackerId, targetId });

/** One card paid once: AP down by its catalogue cost, exactly one more card in the discard. */
function expectPaidOnce(before: GameStateV2, after: GameStateV2, kind: CardIdV2): void {
  const b = before.players[0];
  const a = after.players[0];
  expect(b.currentAP - a.currentAP).toBe(CARD_CATALOG_V2[kind].ap);
  expect(a.discardPile.length).toBe(b.discardPile.length + 1);
  expect(a.discardPile.at(-1)?.definitionId).toBe(kind);
  expect(a.hand.length).toBe(b.hand.length - 1);
}

describe('V2-C.1 movement cards', () => {
  const marchBoard = (): Unit[] => [
    ...kingsAt(),
    unit('I0', 0, 'INFANTRY', 2, 2),
    unit('I2', 0, 'INFANTRY', 2, 1),
    unit('A0', 0, 'ARCHER', 5, 1),
  ];

  it('MARCH: 1–2 distinct infantry, standard moves in declared order; card / AP paid once', () => {
    const s = advScene(marchBoard(), ['MARCH']);
    // I0 vacates (2,2), then I2 enters it — the second step sees the first step's board
    const a = play(s, 0, 'MARCH', { moves: [mv('I0', 2, 3), mv('I2', 2, 2)] });
    const r = run(s, a);
    expect(at(r.state, 'I0')).toEqual({ x: 2, y: 3 });
    expect(at(r.state, 'I2')).toEqual({ x: 2, y: 2 });
    expectPaidOnce(s, r.state, 'MARCH');
    expect(types(r.events)).toEqual(['CARD_PLAYED', 'UNIT_MOVED', 'UNIT_MOVED', 'CARD_RESOLVED']);
    // the reverse order enters an occupied cell first → the whole card is rejected
    expect(reject(s, play(s, 0, 'MARCH', { moves: [mv('I2', 2, 2), mv('I0', 2, 3)] }))).toBe(
      'DESTINATION_OCCUPIED',
    );
    // moving one unit only is allowed
    expect(at(apply(s, play(s, 0, 'MARCH', { moves: [mv('I0', 1, 2)] })), 'I0')).toEqual({
      x: 1,
      y: 2,
    });
  });

  it('MARCH: unit type, distinct units, later-step failure rolls back, strict params, AP', () => {
    const s = advScene(marchBoard(), ['MARCH']);
    expect(reject(s, play(s, 0, 'MARCH', { moves: [mv('A0', 5, 2)] }))).toBe('WRONG_UNIT_TYPE');
    expect(reject(s, play(s, 0, 'MARCH', { moves: [mv('I0', 2, 3), mv('I0', 2, 4)] }))).toBe(
      'DUPLICATE_UNIT',
    );
    expect(reject(s, play(s, 0, 'MARCH', { moves: [mv('I0', 2, 3), mv('I2', 4, 1)] }))).toBe(
      'ILLEGAL_DESTINATION',
    );
    for (const params of [
      { moves: [] },
      { moves: [mv('I0', 2, 3), mv('I2', 1, 1), mv('A0', 5, 2)] },
      { moves: [mv('I0', 2, 3)], extra: 1 },
      { moves: [mv('I0', 2, 3), undefined] },
      { moves: mv('I0', 2, 3) },
    ]) {
      expect(reject(s, play(s, 0, 'MARCH', params))).toBe('INVALID_CARD_PARAMS');
    }
    const sparse: unknown[] = [];
    sparse[1] = mv('I0', 2, 3);
    expect(reject(s, play(s, 0, 'MARCH', { moves: sparse }))).toBe('INVALID_CARD_PARAMS');
    const poor = advScene(marchBoard(), ['MARCH'], 1);
    expect(reject(poor, play(poor, 0, 'MARCH', { moves: [mv('I0', 2, 3)] }))).toBe(
      'INSUFFICIENT_AP',
    );
  });

  it('MARCH: a winning step must be the last one (terminal prefix)', () => {
    const s = advScene(
      [
        ...kingsAt([3, 0], [0, 6]),
        unit('I0', 0, 'INFANTRY', 3, 5),
        unit('I2', 0, 'INFANTRY', 2, 2),
      ],
      ['MARCH'],
    );
    expect(reject(s, play(s, 0, 'MARCH', { moves: [mv('I0', 3, 6), mv('I2', 2, 3)] }))).toBe(
      'TRAILING_AFTER_VICTORY',
    );
    const won = apply(s, play(s, 0, 'MARCH', { moves: [mv('I0', 3, 6)] }));
    expect(won.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
    const second = apply(s, play(s, 0, 'MARCH', { moves: [mv('I2', 2, 3), mv('I0', 3, 6)] }));
    expect(second.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
    expect(at(second, 'I2')).toEqual({ x: 2, y: 3 });
  });

  it('REPOSITION: 1–2 distinct archers, any of the 8 directions, one step, empty cell', () => {
    const units = [
      ...kingsAt(),
      unit('A0', 0, 'ARCHER', 1, 1),
      unit('A2', 0, 'ARCHER', 5, 1),
      unit('I0', 0, 'INFANTRY', 2, 2),
    ];
    const s = advScene(units, ['REPOSITION']);
    // orthogonal (impossible for a standard archer move) + diagonal
    const r = run(s, play(s, 0, 'REPOSITION', { moves: [mv('A0', 1, 2), mv('A2', 6, 2)] }));
    expect(at(r.state, 'A0')).toEqual({ x: 1, y: 2 });
    expect(at(r.state, 'A2')).toEqual({ x: 6, y: 2 });
    expectPaidOnce(s, r.state, 'REPOSITION');
    expect(reject(s, play(s, 0, 'REPOSITION', { moves: [mv('A0', 1, 3)] }))).toBe(
      'ILLEGAL_DESTINATION',
    );
    expect(reject(s, play(s, 0, 'REPOSITION', { moves: [mv('A0', 2, 2)] }))).toBe(
      'DESTINATION_OCCUPIED',
    );
    expect(reject(s, play(s, 0, 'REPOSITION', { moves: [mv('I0', 2, 3)] }))).toBe(
      'WRONG_UNIT_TYPE',
    );
    expect(reject(s, play(s, 0, 'REPOSITION', { moves: [mv('A0', 1, 2), mv('A0', 1, 3)] }))).toBe(
      'DUPLICATE_UNIT',
    );
    // vacate-then-enter across two archers
    const t = apply(s, play(s, 0, 'REPOSITION', { moves: [mv('A0', 0, 1), mv('A2', 4, 1)] }));
    expect([at(t, 'A0'), at(t, 'A2')]).toEqual([
      { x: 0, y: 1 },
      { x: 4, y: 1 },
    ]);
  });

  it('FORCED_MARCH: the same unit moves twice; the 2nd move uses the board after the 1st', () => {
    const units = [
      ...kingsAt(),
      unit('I0', 0, 'INFANTRY', 2, 2),
      unit('I2', 0, 'INFANTRY', 2, 4),
      unit('C0', 0, 'CAVALRY', 0, 2),
    ];
    const s = advScene(units, ['FORCED_MARCH']);
    const r = run(
      s,
      play(s, 0, 'FORCED_MARCH', {
        unitId: 'C0',
        path: [
          { x: 0, y: 4 },
          { x: 0, y: 6 },
        ],
      }),
    );
    expect(at(r.state, 'C0')).toEqual({ x: 0, y: 6 });
    expect(types(r.events).filter((t) => t === 'UNIT_MOVED')).toHaveLength(2);
    expectPaidOnce(s, r.state, 'FORCED_MARCH');
    // back into the cell it just vacated
    const back = apply(
      s,
      play(s, 0, 'FORCED_MARCH', {
        unitId: 'I0',
        path: [
          { x: 2, y: 3 },
          { x: 2, y: 2 },
        ],
      }),
    );
    expect(at(back, 'I0')).toEqual({ x: 2, y: 2 });
    expect(reject(s, play(s, 0, 'FORCED_MARCH', { unitId: 'I0', path: [{ x: 2, y: 3 }] }))).toBe(
      'INCOMPLETE_DECLARATION',
    );
    expect(
      reject(
        s,
        play(s, 0, 'FORCED_MARCH', {
          unitId: 'I0',
          path: [
            { x: 2, y: 3 },
            { x: 2, y: 4 },
          ],
        }),
      ),
    ).toBe('DESTINATION_OCCUPIED');
    expect(
      reject(
        s,
        play(s, 0, 'FORCED_MARCH', {
          unitId: 'I0',
          path: [
            { x: 2, y: 3 },
            { x: 3, y: 4 },
          ],
        }),
      ),
    ).toBe('ILLEGAL_DESTINATION');
    expect(
      reject(
        s,
        play(s, 0, 'FORCED_MARCH', {
          unitId: 'I0',
          path: [
            { x: 2, y: 3.5 },
            { x: 2, y: 4 },
          ],
        }),
      ),
    ).toBe('INVALID_POSITION'); // same as the core cards' position handling
    for (const path of [
      [],
      [
        { x: 2, y: 3 },
        { x: 2, y: 2 },
        { x: 2, y: 3 },
      ],
      [{ x: 2 }],
    ]) {
      expect(reject(s, play(s, 0, 'FORCED_MARCH', { unitId: 'I0', path }))).toBe(
        'INVALID_CARD_PARAMS',
      );
    }
  });

  it('FORCED_MARCH: ZoC applies to each move; terminal prefix [p1] only when p1 wins', () => {
    // I1's zone of control includes (0,3)
    const z = advScene(
      [...kingsAt(), unit('C0', 0, 'CAVALRY', 0, 2), unit('I1', 1, 'INFANTRY', 1, 3)],
      ['FORCED_MARCH'],
    );
    expect(
      reject(
        z,
        play(z, 0, 'FORCED_MARCH', {
          unitId: 'C0',
          path: [
            { x: 0, y: 4 },
            { x: 0, y: 5 },
          ],
        }),
      ),
    ).toBe('ZOC_VIOLATION'); // the 1st move passes through the zone
    // stopping in the zone is legal, and the 2nd move may leave it again
    const zz = apply(
      z,
      play(z, 0, 'FORCED_MARCH', {
        unitId: 'C0',
        path: [
          { x: 0, y: 3 },
          { x: 0, y: 5 },
        ],
      }),
    );
    expect(at(zz, 'C0')).toEqual({ x: 0, y: 5 });
    // the 2nd move passes through a zone → the whole card is rejected
    const z2 = advScene(
      [...kingsAt(), unit('C0', 0, 'CAVALRY', 0, 0), unit('I1', 1, 'INFANTRY', 1, 3)],
      ['FORCED_MARCH'],
    );
    expect(
      reject(
        z2,
        play(z2, 0, 'FORCED_MARCH', {
          unitId: 'C0',
          path: [
            { x: 0, y: 2 },
            { x: 0, y: 4 },
          ],
        }),
      ),
    ).toBe('ZOC_VIOLATION');
    const s = advScene(
      [
        ...kingsAt([3, 0], [0, 6]),
        unit('I0', 0, 'INFANTRY', 3, 5),
        unit('I2', 0, 'INFANTRY', 3, 4),
      ],
      ['FORCED_MARCH'],
    );
    expect(
      reject(
        s,
        play(s, 0, 'FORCED_MARCH', {
          unitId: 'I0',
          path: [
            { x: 3, y: 6 },
            { x: 3, y: 5 },
          ],
        }),
      ),
    ).toBe('TRAILING_AFTER_VICTORY');
    const won = apply(s, play(s, 0, 'FORCED_MARCH', { unitId: 'I0', path: [{ x: 3, y: 6 }] }));
    expect(won.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
  });

  it('SWAP_POSITIONS (OD-18): atomic exchange, king allowed, any direction, base fixed', () => {
    const units = [
      ...kingsAt(),
      unit('I0', 0, 'INFANTRY', 3, 1),
      unit('A0', 0, 'ARCHER', 2, 1),
      unit('C0', 0, 'CAVALRY', 5, 2),
      unit('I2', 0, 'INFANTRY', 4, 2),
      unit('I1', 1, 'INFANTRY', 5, 3),
    ];
    const s = advScene(units, ['SWAP_POSITIONS']);
    const r = run(s, play(s, 0, 'SWAP_POSITIONS', { unitIds: ['K0', 'I0'] }));
    expect(at(r.state, 'K0')).toEqual({ x: 3, y: 1 });
    expect(at(r.state, 'I0')).toEqual({ x: 3, y: 0 });
    expect(r.state.bases[0]).toEqual({ x: 3, y: 0 }); // the fixed base did not follow the king
    expect(types(r.events)).toEqual(['CARD_PLAYED', 'UNITS_SWAPPED', 'CARD_RESOLVED']);
    expectPaidOnce(s, r.state, 'SWAP_POSITIONS');
    // the declared order does not matter
    const rev = apply(s, play(s, 0, 'SWAP_POSITIONS', { unitIds: ['I0', 'K0'] }));
    expect(rev.units).toEqual(r.state.units);
    // archer ↔ infantry orthogonally (an archer cannot move orthogonally by itself)
    const ai = apply(s, play(s, 0, 'SWAP_POSITIONS', { unitIds: ['A0', 'I0'] }));
    expect([at(ai, 'A0'), at(ai, 'I0')]).toEqual([
      { x: 3, y: 1 },
      { x: 2, y: 1 },
    ]);
    // a cavalry inside an enemy zone: exactly one adjacent move, ZoC neither blocks nor extends
    const cz = apply(s, play(s, 0, 'SWAP_POSITIONS', { unitIds: ['C0', 'I2'] }));
    expect([at(cz, 'C0'), at(cz, 'I2')]).toEqual([
      { x: 4, y: 2 },
      { x: 5, y: 2 },
    ]);
    expect(reject(s, play(s, 0, 'SWAP_POSITIONS', { unitIds: ['A0', 'K0'] }))).toBe('NOT_ADJACENT');
    expect(reject(s, play(s, 0, 'SWAP_POSITIONS', { unitIds: ['I0', 'I0'] }))).toBe(
      'DUPLICATE_UNIT',
    );
    expect(reject(s, play(s, 0, 'SWAP_POSITIONS', { unitIds: ['C0', 'I1'] }))).toBe(
      'UNIT_NOT_OWNED',
    );
    expect(reject(s, play(s, 0, 'SWAP_POSITIONS', { unitIds: ['I0', 'ZZ'] }))).toBe(
      'UNIT_NOT_FOUND',
    );
    for (const unitIds of [['I0'], ['I0', 'K0', 'A0'], ['I0', 3], 'I0']) {
      expect(reject(s, play(s, 0, 'SWAP_POSITIONS', { unitIds }))).toBe('INVALID_CARD_PARAMS');
    }
  });

  it('SWAP_POSITIONS: unified victory check (a unit arriving on the enemy base wins)', () => {
    const s = withUnits(advScene([...kingsAt()], ['SWAP_POSITIONS']), [
      ...kingsAt([3, 0], [0, 6]),
      unit('X', 0, 'INFANTRY', 3, 6),
      unit('Y', 0, 'ARCHER', 3, 5),
    ]);
    const r = swapV2(s, 0, 'Y', 'X');
    expect(r.ok && r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
  });

  it('FULL_ADVANCE: 1, 2 or 3 distinct units in declared order; stops on early victory', () => {
    const units = [
      ...kingsAt(),
      unit('I0', 0, 'INFANTRY', 2, 2),
      unit('I2', 0, 'INFANTRY', 2, 1),
      unit('C0', 0, 'CAVALRY', 0, 2),
      unit('A0', 0, 'ARCHER', 5, 1),
    ];
    const s = advScene(units, ['FULL_ADVANCE']);
    expect(at(apply(s, play(s, 0, 'FULL_ADVANCE', { moves: [mv('C0', 0, 4)] })), 'C0')).toEqual({
      x: 0,
      y: 4,
    });
    const two = apply(s, play(s, 0, 'FULL_ADVANCE', { moves: [mv('C0', 0, 4), mv('A0', 4, 2)] }));
    expect([at(two, 'C0'), at(two, 'A0')]).toEqual([
      { x: 0, y: 4 },
      { x: 4, y: 2 },
    ]);
    // a chain: I0 leaves (2,2) → I2 enters it and leaves (2,1) → the king enters (2,1)
    const chain = { moves: [mv('I0', 2, 3), mv('I2', 2, 2), mv('K0', 2, 1)] };
    const r = run(s, play(s, 0, 'FULL_ADVANCE', chain));
    expect([at(r.state, 'I0'), at(r.state, 'I2'), at(r.state, 'K0')]).toEqual([
      { x: 2, y: 3 },
      { x: 2, y: 2 },
      { x: 2, y: 1 },
    ]);
    expectPaidOnce(s, r.state, 'FULL_ADVANCE');
    expect(reject(s, play(s, 0, 'FULL_ADVANCE', { moves: [...chain.moves, mv('C0', 0, 4)] }))).toBe(
      'INVALID_CARD_PARAMS',
    );
    expect(reject(s, play(s, 0, 'FULL_ADVANCE', { moves: [mv('C0', 0, 4), mv('C0', 0, 5)] }))).toBe(
      'DUPLICATE_UNIT',
    );
    expect(
      reject(
        s,
        play(s, 0, 'FULL_ADVANCE', { moves: [mv('C0', 0, 4), mv('I0', 3, 3), mv('A0', 4, 2)] }),
      ),
    ).toBe('ILLEGAL_DESTINATION');
    const poor = advScene(units, ['FULL_ADVANCE'], 4);
    expect(reject(poor, play(poor, 0, 'FULL_ADVANCE', { moves: [mv('C0', 0, 4)] }))).toBe(
      'INSUFFICIENT_AP',
    );
    const w = advScene(
      [
        ...kingsAt([3, 0], [0, 6]),
        unit('I0', 0, 'INFANTRY', 3, 5),
        unit('C0', 0, 'CAVALRY', 0, 2),
        unit('A0', 0, 'ARCHER', 5, 1),
      ],
      ['FULL_ADVANCE'],
    );
    expect(
      reject(
        w,
        play(w, 0, 'FULL_ADVANCE', { moves: [mv('C0', 0, 4), mv('I0', 3, 6), mv('A0', 4, 2)] }),
      ),
    ).toBe('TRAILING_AFTER_VICTORY');
    const won = apply(w, play(w, 0, 'FULL_ADVANCE', { moves: [mv('C0', 0, 4), mv('I0', 3, 6)] }));
    expect(won.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
  });
});

describe('V2-C.1 attack cards', () => {
  it('HEAVY_STRIKE: king / infantry / cavalry only, +2; counters and shields apply', () => {
    const units = [
      unit('K0', 0, 'KING', 4, 4),
      unit('K1', 1, 'KING', 3, 6),
      unit('I0', 0, 'INFANTRY', 3, 3),
      unit('A0', 0, 'ARCHER', 1, 1),
      unit('I1', 1, 'INFANTRY', 3, 4),
      unit('C1', 1, 'CAVALRY', 2, 3),
      unit('A1', 1, 'ARCHER', 3, 2),
    ];
    const s = advScene(units, ['HEAVY_STRIKE', 'HEAVY_STRIKE']);
    const r = run(s, play(s, 0, 'HEAVY_STRIKE', atk('I0', 'I1')));
    expect(hpOf(r.state, 'I1')).toBe(1); // 1 + 2
    expectPaidOnce(s, r.state, 'HEAVY_STRIKE');
    expect(hpOf(apply(s, play(s, 0, 'HEAVY_STRIKE', atk('I0', 'C1'))), 'C1')).toBeUndefined(); // 1+1+2
    expect(hpOf(apply(s, play(s, 0, 'HEAVY_STRIKE', atk('K0', 'I1'))), 'I1')).toBe(1);
    expect(reject(s, play(s, 0, 'HEAVY_STRIKE', atk('A0', 'A1')))).toBe('WRONG_UNIT_TYPE');
    expect(reject(s, play(s, 0, 'HEAVY_STRIKE', atk('I0', 'K1')))).toBe('TARGET_OUT_OF_RANGE');
    const sh = advScene(
      units.map((u) => (u.id === 'I1' ? withShield(u, 2) : u)),
      ['HEAVY_STRIKE'],
    );
    const e = run(sh, play(sh, 0, 'HEAVY_STRIKE', atk('I0', 'I1'))).events.find(
      (x) => x.type === 'UNIT_ATTACKED',
    );
    expect(e).toMatchObject({ rawDamage: 3, absorbedDamage: 2, hpLoss: 1, remainingShield: 0 });
  });

  it('ARROW_VOLLEY: 1–2 distinct archers, same or different targets', () => {
    const units = [
      ...kingsAt(),
      unit('A0', 0, 'ARCHER', 1, 1),
      unit('A2', 0, 'ARCHER', 5, 1),
      unit('I0', 0, 'INFANTRY', 0, 0),
      unit('I1', 1, 'INFANTRY', 3, 2),
      unit('C1', 1, 'CAVALRY', 5, 3),
    ];
    const s = advScene(units, ['ARROW_VOLLEY']);
    const same = run(
      s,
      play(s, 0, 'ARROW_VOLLEY', { attacks: [atk('A0', 'I1'), atk('A2', 'I1')] }),
    );
    expect(attacked(same.events)).toEqual(['I1', 'I1']);
    expect(hpOf(same.state, 'I1')).toBeUndefined(); // (1+1) ×2 = 4
    expectPaidOnce(s, same.state, 'ARROW_VOLLEY');
    const diff = apply(
      s,
      play(s, 0, 'ARROW_VOLLEY', { attacks: [atk('A0', 'I1'), atk('A2', 'C1')] }),
    );
    expect([hpOf(diff, 'I1'), hpOf(diff, 'C1')]).toEqual([2, 2]);
    expect(hpOf(apply(s, play(s, 0, 'ARROW_VOLLEY', { attacks: [atk('A2', 'C1')] })), 'C1')).toBe(
      2,
    );
    expect(reject(s, play(s, 0, 'ARROW_VOLLEY', { attacks: [atk('I0', 'I1')] }))).toBe(
      'WRONG_UNIT_TYPE',
    );
    expect(
      reject(s, play(s, 0, 'ARROW_VOLLEY', { attacks: [atk('A0', 'I1'), atk('A0', 'I1')] })),
    ).toBe('DUPLICATE_UNIT');
    expect(reject(s, play(s, 0, 'ARROW_VOLLEY', { attacks: [atk('A0', 'ZZ')] }))).toBe(
      'TARGET_NOT_FOUND',
    );
    expect(reject(s, play(s, 0, 'ARROW_VOLLEY', { attacks: [atk('A0', 'I0')] }))).toBe(
      'FRIENDLY_TARGET',
    );
    expect(
      reject(
        s,
        play(s, 0, 'ARROW_VOLLEY', {
          attacks: [atk('A0', 'I1'), atk('A2', 'I1'), atk('A0', 'C1')],
        }),
      ),
    ).toBe('INVALID_CARD_PARAMS');
  });

  it('ARROW_VOLLEY: ghost-target cancel (B) and its validation; decapitation stops (C)', () => {
    const units = [
      ...kingsAt([3, 0], [1, 3]),
      unit('A0', 0, 'ARCHER', 1, 1),
      unit('A2', 0, 'ARCHER', 5, 1),
      unit('A4', 0, 'ARCHER', 6, 1),
      unit('I1', 1, 'INFANTRY', 3, 2, 2),
    ];
    const s = advScene(
      units.map((u) => (u.id === 'K1' ? { ...u, hp: 1 } : u)),
      ['ARROW_VOLLEY'],
    );
    const a = play(s, 0, 'ARROW_VOLLEY', { attacks: [atk('A0', 'I1'), atk('A2', 'I1')] });
    expect(stepsOf(s, a)).toEqual(['ATTACK:EXECUTED', 'ATTACK:CANCELLED']);
    const r = run(s, a);
    expect(types(r.events)).toContain('ATTACK_CANCELLED');
    expect(attacked(r.events)).toEqual(['I1']);
    expectPaidOnce(s, r.state, 'ARROW_VOLLEY'); // AP / card not refunded on a cancel
    // the cancelled step must still have been a legal attack on the ghost's last cell
    expect(
      reject(s, play(s, 0, 'ARROW_VOLLEY', { attacks: [atk('A0', 'I1'), atk('A4', 'I1')] })),
    ).toBe('TARGET_OUT_OF_RANGE');
    expect(
      reject(s, play(s, 0, 'ARROW_VOLLEY', { attacks: [atk('A0', 'K1'), atk('A2', 'I1')] })),
    ).toBe('TRAILING_AFTER_VICTORY');
    const won = apply(s, play(s, 0, 'ARROW_VOLLEY', { attacks: [atk('A0', 'K1')] }));
    expect(won.result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
  });

  it('CAVALRY_CHARGE: straight 1–3 then attack; blocking, ZoC, null target only when winning', () => {
    const base = [...kingsAt(), unit('C0', 0, 'CAVALRY', 0, 1)];
    const s = advScene([...base, unit('A1', 1, 'ARCHER', 1, 4)], ['CAVALRY_CHARGE']);
    const r = run(
      s,
      play(s, 0, 'CAVALRY_CHARGE', { unitId: 'C0', destination: { x: 0, y: 4 }, targetId: 'A1' }),
    );
    expect(at(r.state, 'C0')).toEqual({ x: 0, y: 4 });
    expect(hpOf(r.state, 'A1')).toBeUndefined(); // cavalry > archer: 1 + 1 = 2
    expectPaidOnce(s, r.state, 'CAVALRY_CHARGE');
    const c = (x: number, y: number, targetId: string | null) => ({
      unitId: 'C0',
      destination: { x, y },
      targetId,
    });
    expect(reject(s, play(s, 0, 'CAVALRY_CHARGE', c(0, 5, 'A1')))).toBe('ILLEGAL_DESTINATION');
    expect(reject(s, play(s, 0, 'CAVALRY_CHARGE', c(0, 4, null)))).toBe('INCOMPLETE_DECLARATION');
    expect(reject(s, play(s, 0, 'CAVALRY_CHARGE', c(0, 3, 'A1')))).toBe('TARGET_OUT_OF_RANGE');
    expect(
      reject(s, play(s, 0, 'CAVALRY_CHARGE', { unitId: 'C0', destination: { x: 0, y: 4 } })),
    ).toBe('INVALID_CARD_PARAMS');
    const blocked = advScene(
      [...base, unit('I0', 0, 'INFANTRY', 0, 3), unit('A1', 1, 'ARCHER', 1, 4)],
      ['CAVALRY_CHARGE'],
    );
    expect(reject(blocked, play(blocked, 0, 'CAVALRY_CHARGE', c(0, 4, 'A1')))).toBe('PATH_BLOCKED');
    const zoc = advScene([...base, unit('I1', 1, 'INFANTRY', 1, 3)], ['CAVALRY_CHARGE']);
    expect(reject(zoc, play(zoc, 0, 'CAVALRY_CHARGE', c(0, 4, 'I1')))).not.toBe('');
    const stop = apply(zoc, play(zoc, 0, 'CAVALRY_CHARGE', c(0, 3, 'I1')));
    expect([at(stop, 'C0'), hpOf(stop, 'I1')]).toEqual([{ x: 0, y: 3 }, 3]);
    const notCav = advScene(
      [...kingsAt(), unit('I0', 0, 'INFANTRY', 0, 1), unit('A1', 1, 'ARCHER', 0, 3)],
      ['CAVALRY_CHARGE'],
    );
    expect(
      reject(
        notCav,
        play(notCav, 0, 'CAVALRY_CHARGE', {
          unitId: 'I0',
          destination: { x: 0, y: 2 },
          targetId: 'A1',
        }),
      ),
    ).toBe('WRONG_UNIT_TYPE');
    const w = advScene(
      [...kingsAt([3, 0], [0, 6]), unit('C0', 0, 'CAVALRY', 3, 3), unit('A1', 1, 'ARCHER', 4, 6)],
      ['CAVALRY_CHARGE'],
    );
    expect(
      reject(
        w,
        play(w, 0, 'CAVALRY_CHARGE', { unitId: 'C0', destination: { x: 3, y: 6 }, targetId: 'A1' }),
      ),
    ).toBe('TRAILING_AFTER_VICTORY');
    const won = apply(
      w,
      play(w, 0, 'CAVALRY_CHARGE', { unitId: 'C0', destination: { x: 3, y: 6 }, targetId: null }),
    );
    expect(won.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
  });

  it('PRECISE_SHOT (OD-12): the shield absorbs nothing and keeps its value; counters apply', () => {
    const units = [
      ...kingsAt([3, 0], [5, 6]),
      unit('A0', 0, 'ARCHER', 1, 1),
      unit('I0', 0, 'INFANTRY', 0, 0),
      withShield(unit('I1', 1, 'INFANTRY', 3, 2), 2),
      withShield(unit('C1', 1, 'CAVALRY', 1, 3), 2),
    ];
    const s = advScene(units, ['PRECISE_SHOT']);
    const r = run(s, play(s, 0, 'PRECISE_SHOT', atk('A0', 'I1')));
    const i1 = must(r.state.units.find((u) => u.id === 'I1'));
    expect([i1.hp, i1.shield]).toEqual([2, 2]); // archer > infantry: 1 + 1, shield kept
    expect(r.events.find((e) => e.type === 'UNIT_ATTACKED')).toMatchObject({
      rawDamage: 2,
      absorbedDamage: 0,
      hpLoss: 2,
      remainingShield: 2,
    });
    expectPaidOnce(s, r.state, 'PRECISE_SHOT');
    const c1 = must(
      apply(s, play(s, 0, 'PRECISE_SHOT', atk('A0', 'C1'))).units.find((u) => u.id === 'C1'),
    );
    expect([c1.hp, c1.shield]).toEqual([2, 2]);
    expect(reject(s, play(s, 0, 'PRECISE_SHOT', atk('I0', 'I1')))).toBe('WRONG_UNIT_TYPE');
    expect(reject(s, play(s, 0, 'PRECISE_SHOT', atk('A0', 'K1')))).toBe('TARGET_OUT_OF_RANGE');
    const k = advScene(
      [
        unit('K0', 0, 'KING', 3, 0),
        withShield({ ...unit('K1', 1, 'KING', 1, 3), hp: 1 }, 2),
        unit('A0', 0, 'ARCHER', 1, 1),
      ],
      ['PRECISE_SHOT'],
    );
    expect(apply(k, play(k, 0, 'PRECISE_SHOT', atk('A0', 'K1'))).result).toEqual({
      kind: 'WIN',
      winner: 0,
      reason: 'KING_KILLED',
    });
  });

  it('SWEEP (OD-11): all orthogonal neighbours, front → right → back → left (seat 0)', () => {
    const units = [
      ...kingsAt(),
      unit('I0', 0, 'INFANTRY', 3, 3),
      unit('I1', 1, 'INFANTRY', 3, 4), // front (+y)
      unit('A1', 1, 'ARCHER', 4, 3), // right (+x)
      unit('C1', 1, 'CAVALRY', 3, 2), // back (−y)
      unit('I3', 1, 'INFANTRY', 2, 3), // left (−x)
      unit('A3', 1, 'ARCHER', 4, 4), // diagonal: not a target
    ];
    const s = advScene(units, ['SWEEP']);
    const r = run(s, play(s, 0, 'SWEEP', { unitId: 'I0' }));
    expect(attacked(r.events)).toEqual(['I1', 'A1', 'C1', 'I3']);
    expect([hpOf(r.state, 'C1'), hpOf(r.state, 'A3')]).toEqual([1, 2]); // infantry > cavalry
    expectPaidOnce(s, r.state, 'SWEEP');
  });

  it('SWEEP: the order follows the attacker’s perspective for seat 1 too', () => {
    const units = [
      ...kingsAt(),
      unit('I1', 1, 'INFANTRY', 3, 3),
      unit('I0', 0, 'INFANTRY', 3, 2), // seat 1 front (−y)
      unit('A0', 0, 'ARCHER', 2, 3), // seat 1 right (−x)
      unit('C0', 0, 'CAVALRY', 3, 4), // seat 1 back (+y)
      unit('A2', 0, 'ARCHER', 4, 3), // seat 1 left (+x)
    ];
    const s = advScene(units, ['SWEEP'], 10, 1);
    const r = applyActionV2(s, R, play(s, 1, 'SWEEP', { unitId: 'I1' }));
    expect(r.ok && attacked(r.events)).toEqual(['I0', 'A0', 'C0', 'A2']);
  });

  it('SWEEP: stops on decapitation; needs an adjacent enemy; infantry only', () => {
    const units = [
      unit('K0', 0, 'KING', 3, 0),
      { ...unit('K1', 1, 'KING', 4, 3), hp: 1 }, // right
      unit('I0', 0, 'INFANTRY', 3, 3),
      unit('A0', 0, 'ARCHER', 0, 0),
      unit('I1', 1, 'INFANTRY', 3, 4), // front
      unit('C1', 1, 'CAVALRY', 3, 2), // back: never attacked
    ];
    const s = advScene(units, ['SWEEP']);
    const r = run(s, play(s, 0, 'SWEEP', { unitId: 'I0' }));
    expect(attacked(r.events)).toEqual(['I1', 'K1']);
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
    expect(hpOf(r.state, 'C1')).toBe(3);
    expect(reject(s, play(s, 0, 'SWEEP', { unitId: 'A0' }))).toBe('WRONG_UNIT_TYPE');
    const lonely = advScene(
      [...kingsAt(), unit('I0', 0, 'INFANTRY', 3, 3), unit('A1', 1, 'ARCHER', 4, 4)],
      ['SWEEP'],
    );
    expect(reject(lonely, play(lonely, 0, 'SWEEP', { unitId: 'I0' }))).toBe('INVALID_CARD_TARGET');
  });

  it('DECISIVE_BATTLE: 1–3 distinct attackers (any type), same or different targets', () => {
    const units = [
      unit('K0', 0, 'KING', 2, 4),
      unit('K1', 1, 'KING', 6, 6),
      unit('I0', 0, 'INFANTRY', 3, 3),
      unit('C0', 0, 'CAVALRY', 4, 4),
      unit('A0', 0, 'ARCHER', 1, 4),
      unit('I1', 1, 'INFANTRY', 3, 4),
      unit('A1', 1, 'ARCHER', 4, 5),
    ];
    const s = advScene(units, ['DECISIVE_BATTLE']);
    const all = { attacks: [atk('K0', 'I1'), atk('I0', 'I1'), atk('C0', 'I1')] };
    const r = run(s, play(s, 0, 'DECISIVE_BATTLE', all));
    expect(hpOf(r.state, 'I1')).toBe(1);
    expectPaidOnce(s, r.state, 'DECISIVE_BATTLE');
    const diff = apply(
      s,
      play(s, 0, 'DECISIVE_BATTLE', { attacks: [atk('A0', 'I1'), atk('C0', 'A1')] }),
    );
    expect([hpOf(diff, 'I1'), hpOf(diff, 'A1')]).toEqual([2, undefined]);
    expect(
      hpOf(apply(s, play(s, 0, 'DECISIVE_BATTLE', { attacks: [atk('I0', 'I1')] })), 'I1'),
    ).toBe(3);
    expect(
      reject(s, play(s, 0, 'DECISIVE_BATTLE', { attacks: [...all.attacks, atk('A0', 'I1')] })),
    ).toBe('INVALID_CARD_PARAMS');
    expect(
      reject(s, play(s, 0, 'DECISIVE_BATTLE', { attacks: [atk('I0', 'I1'), atk('I0', 'I1')] })),
    ).toBe('DUPLICATE_UNIT');
    const poor = advScene(units, ['DECISIVE_BATTLE'], 5);
    expect(reject(poor, play(poor, 0, 'DECISIVE_BATTLE', { attacks: [atk('I0', 'I1')] }))).toBe(
      'INSUFFICIENT_AP',
    );
  });

  it('DECISIVE_BATTLE: early death cancels later steps on that target; a kill of the king stops', () => {
    const units = [
      unit('K0', 0, 'KING', 2, 4),
      { ...unit('K1', 1, 'KING', 4, 3), hp: 1 },
      unit('I0', 0, 'INFANTRY', 3, 3),
      unit('C0', 0, 'CAVALRY', 4, 4),
      unit('I1', 1, 'INFANTRY', 3, 4, 2),
    ];
    const s = advScene(units, ['DECISIVE_BATTLE']);
    const a = play(s, 0, 'DECISIVE_BATTLE', {
      attacks: [atk('K0', 'I1'), atk('I0', 'I1'), atk('C0', 'I1')],
    });
    expect(stepsOf(s, a)).toEqual(['ATTACK:EXECUTED', 'ATTACK:EXECUTED', 'ATTACK:CANCELLED']);
    expect(attacked(run(s, a).events)).toEqual(['I1', 'I1']);
    expect(
      reject(s, play(s, 0, 'DECISIVE_BATTLE', { attacks: [atk('I0', 'K1'), atk('C0', 'I1')] })),
    ).toBe('TRAILING_AFTER_VICTORY');
    const won = apply(
      s,
      play(s, 0, 'DECISIVE_BATTLE', { attacks: [atk('C0', 'I1'), atk('I0', 'K1')] }),
    );
    expect(won.result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
  });
});

describe('V2-C.1 chained turn', () => {
  it('several cards in one turn: the same unit acts again, AP accounting, LAST_STAND', () => {
    const units = [
      ...kingsAt(),
      unit('I0', 0, 'INFANTRY', 3, 2),
      unit('I2', 0, 'INFANTRY', 2, 2),
      unit('C0', 0, 'CAVALRY', 4, 4),
      unit('I1', 1, 'INFANTRY', 3, 4),
      unit('A1', 1, 'ARCHER', 2, 4),
    ];
    let s = advScene(units, ['MARCH', 'SWEEP', 'LAST_STAND', 'DECISIVE_BATTLE']);
    s = apply(s, play(s, 0, 'MARCH', { moves: [mv('I0', 3, 3), mv('I2', 2, 3)] }));
    expect(s.players[0].currentAP).toBe(8);
    s = apply(s, play(s, 0, 'SWEEP', { unitId: 'I0' })); // front I1 only (left is own I2)
    expect([s.players[0].currentAP, hpOf(s, 'I1')]).toEqual([4, 3]);
    s = apply(s, play(s, 0, 'LAST_STAND', {}));
    expect(s.players[0].currentAP).toBe(6);
    s = apply(
      s,
      play(s, 0, 'DECISIVE_BATTLE', {
        attacks: [atk('I0', 'I1'), atk('I2', 'A1'), atk('C0', 'I1')],
      }),
    );
    expect([s.players[0].currentAP, hpOf(s, 'I1'), hpOf(s, 'A1')]).toEqual([0, 1, 1]);
    expect(s.players[0].hand).toHaveLength(0);
    expect(s.players[0].discardPile.slice(-4).map((c) => c.definitionId)).toEqual([
      'MARCH',
      'SWEEP',
      'LAST_STAND',
      'DECISIVE_BATTLE',
    ]);
  });
});

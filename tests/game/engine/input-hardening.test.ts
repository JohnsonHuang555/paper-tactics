/**
 * Phase 1B.1 F01 — sparse arrays and malformed runtime input.
 * Every case: no exception from validateAction / applyAction, an explicit
 * error code, the SAME state reference back, and nothing consumed.
 */
import { describe, expect, it } from 'vitest';
import { applyAction, parseAction, validateAction, type GameState } from '../../../src/game';
import { P, RULES, cardBattle, cardId, snapshot } from '../helpers';

type Spec = Parameters<typeof cardBattle>[0][number];
const U = (id: string, owner: 0 | 1, type: Spec['type'], x: number, y: number): Spec => ({
  id,
  owner,
  type,
  x,
  y,
});

const STATE = cardBattle(
  [
    U('I1', 0, 'INFANTRY', 1, 1),
    U('I2', 0, 'INFANTRY', 2, 1),
    U('A1', 0, 'ARCHER', 3, 1),
    U('A2', 0, 'ARCHER', 4, 1),
    U('C1', 0, 'CAVALRY', 5, 2),
    U('t', 1, 'INFANTRY', 3, 3),
  ],
  ['MARCH', 'REPOSITION', 'ARROW_VOLLEY', 'PINCER'],
);
const DISCARD_STATE = cardBattle(
  [],
  ['ASSAULT', 'ASSAULT', 'MARCH', 'MARCH', 'FORTIFY', 'FORTIFY', 'PINCER'],
  {
    turnPhase: 'DISCARD',
    actionPoints: 0,
  },
);

const move = (unitId: string, x: number, y: number) => ({ unitId, destination: P(x, y) });
const attack = (attackerId: string, targetId: string) => ({ attackerId, targetId });
function holes<T>(length: number, entries: Record<number, T>): T[] {
  const a = new Array<T>(length);
  for (const [k, v] of Object.entries(entries)) a[Number(k)] = v;
  return a;
}
const play = (s: GameState, def: Parameters<typeof cardId>[2], params: unknown) => ({
  type: 'PLAY_CARD',
  seat: 0,
  cardInstanceId: cardId(s, 0, def),
  mode: 'EXCLUSIVE',
  params,
});

/** Applies and validates; asserts no throw, the expected code, and zero side effects. */
function expectSafeRejection(state: GameState, action: unknown, code: string) {
  const before = snapshot(state);
  const payload = snapshot(action);
  let v: ReturnType<typeof validateAction> | undefined;
  let r: ReturnType<typeof applyAction> | undefined;
  expect(() => {
    v = validateAction(state, RULES, action);
  }).not.toThrow();
  expect(() => {
    r = applyAction(state, RULES, action);
  }).not.toThrow();
  if (v === undefined || r === undefined) throw new Error('unreachable');
  expect(v.ok ? 'OK' : v.error.code).toBe(code);
  expect(r.ok ? 'OK' : r.error.code).toBe(code);
  expect(r.state).toBe(state);
  expect(r.events).toEqual([]);
  // RNG, AP, hand, board, per-turn records and version: unchanged
  expect(snapshot(state)).toBe(before);
  expect(snapshot(action)).toBe(payload);
}

describe('F01: sparse arrays in card params', () => {
  it.each<[string, Parameters<typeof cardId>[2], unknown]>([
    ['1. MARCH new Array(1)', 'MARCH', { moves: new Array(1) }],
    ['2. REPOSITION new Array(2)', 'REPOSITION', { moves: new Array(2) }],
    ['3. ARROW_VOLLEY sparse', 'ARROW_VOLLEY', { attacks: holes(2, { 1: attack('A1', 't') }) }],
    ['4. first ok, second hole', 'MARCH', { moves: holes(2, { 0: move('I1', 1, 2) }) }],
    ['5. first hole, second ok', 'MARCH', { moves: holes(2, { 1: move('I1', 1, 2) }) }],
    ['6. undefined item', 'MARCH', { moves: [move('I1', 1, 2), undefined] }],
    ['7. null item', 'ARROW_VOLLEY', { attacks: [null] }],
    ['8. number item', 'REPOSITION', { moves: [7] }],
    ['9. string item', 'ARROW_VOLLEY', { attacks: ['A1'] }],
    ['10. unknown field in item', 'MARCH', { moves: [{ ...move('I1', 1, 2), bonus: 3 }] }],
    ['10b. nested bad destination', 'MARCH', { moves: [{ unitId: 'I1', destination: [1, 2] }] }],
    [
      '10c. destination with extra key',
      'MARCH',
      { moves: [{ unitId: 'I1', destination: { x: 1, y: 2, z: 0 } }] },
    ],
    [
      '10d. too many items',
      'MARCH',
      { moves: [move('I1', 1, 2), move('I2', 2, 2), move('I1', 1, 2)] },
    ],
    [
      '11. PINCER attackerIds hole',
      'PINCER',
      { attackerIds: holes(2, { 0: 'I1' }), targetId: 't' },
    ],
    [
      '11b. PINCER attackerIds hole first',
      'PINCER',
      { attackerIds: holes(2, { 1: 'I1' }), targetId: 't' },
    ],
    [
      '11c. PINCER attackerIds not array',
      'PINCER',
      { attackerIds: { 0: 'I1', 1: 'I2', length: 2 }, targetId: 't' },
    ],
    ['symbol key', 'MARCH', { moves: [move('I1', 1, 2)], [Symbol('x')]: 1 }],
  ])('%s → INVALID_CARD_PARAMS', (_n, def, params) => {
    expectSafeRejection(STATE, play(STATE, def, params), 'INVALID_CARD_PARAMS');
  });

  it('a non-plain params object (class instance) is an outer-shape error', () => {
    const params = new (class {
      moves = [move('I1', 1, 2)];
    })();
    expectSafeRejection(STATE, play(STATE, 'MARCH', params), 'MALFORMED_ACTION');
  });

  it('hole-free equivalents still succeed (the guard does not over-reject)', () => {
    const ok = applyAction(STATE, RULES, play(STATE, 'MARCH', { moves: [move('I1', 1, 2)] }));
    expect(ok.ok).toBe(true);
    const v = applyAction(
      STATE,
      RULES,
      play(STATE, 'ARROW_VOLLEY', { attacks: [attack('A1', 't')] }),
    );
    expect(v.ok).toBe(true);
    const nullProto = Object.assign(Object.create(null) as object, { moves: [move('I1', 1, 2)] });
    expect(applyAction(STATE, RULES, play(STATE, 'MARCH', nullProto)).ok).toBe(true);
  });
});

describe('F01: SELECT_DISCARDS and other public arrays', () => {
  const sel = (cardInstanceIds: unknown) => ({ type: 'SELECT_DISCARDS', seat: 0, cardInstanceIds });
  const ids = DISCARD_STATE.players[0].hand.map((c) => c.id);

  it('12. sparse array → MALFORMED_ACTION', () => {
    expectSafeRejection(DISCARD_STATE, sel(new Array(1)), 'MALFORMED_ACTION');
  });
  it.each<[string, unknown]>([
    ['undefined', [undefined]],
    ['null', [null]],
    ['number', [1]],
    ['empty string', ['']],
    ['object', [{ id: ids[0] }]],
    ['not an array', ids[0]],
    ['array-like', { 0: ids[0], length: 1 }],
  ])('13. illegal item (%s) → MALFORMED_ACTION', (_n, value) => {
    expectSafeRejection(DISCARD_STATE, sel(value), 'MALFORMED_ACTION');
  });
  it('14. duplicate ids → INVALID_DISCARD_SELECTION', () => {
    expectSafeRejection(DISCARD_STATE, sel([ids[0], ids[0]]), 'INVALID_DISCARD_SELECTION');
  });
  it('legal selection still works', () => {
    const r = applyAction(DISCARD_STATE, RULES, sel([ids[0]]));
    expect(r.ok).toBe(true);
  });
  it('parseAction never throws on odd top-level input', () => {
    for (const input of [
      null,
      undefined,
      7,
      'END_TURN',
      [],
      new Array(3),
      Object.create(null),
      new Date(),
      { type: 'END_TURN', seat: 0, [Symbol('s')]: 1 },
      { type: 'PLAY_CARD', seat: 0, cardInstanceId: 'x', mode: 'EXCLUSIVE', params: new Array(2) },
      { type: 'BASIC_MOVE', seat: 0, unitId: 'I1', destination: new Array(2) },
    ]) {
      expect(() => parseAction(input)).not.toThrow();
      expect('code' in parseAction(input)).toBe(true);
    }
  });
  it('15/16/17. malformed outer actions are safely rejected on a real state', () => {
    expectSafeRejection(
      STATE,
      { type: 'END_TURN', seat: 0, extra: new Array(1) },
      'MALFORMED_ACTION',
    );
    expectSafeRejection(
      STATE,
      { type: 'TACTICAL_CONVERSION', seat: 0, cardInstanceId: ['x'] },
      'MALFORMED_ACTION',
    );
    expectSafeRejection(STATE, new Array(4), 'MALFORMED_ACTION');
  });
});

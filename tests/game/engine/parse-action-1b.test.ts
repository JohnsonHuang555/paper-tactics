/**
 * Strict parsing of the Phase 1B player actions: no injected rule values.
 */
import { describe, expect, it } from 'vitest';
import { parseAction } from '../../../src/game';

const code = (input: unknown) => {
  const r = parseAction(input);
  return 'code' in r ? r.code : 'OK';
};

describe('parseAction (Phase 1B shapes)', () => {
  it.each<[string, unknown]>([
    [
      'PLAY_CARD',
      { type: 'PLAY_CARD', seat: 0, cardInstanceId: 's0-01', mode: 'EXCLUSIVE', params: {} },
    ],
    ['TACTICAL_CONVERSION', { type: 'TACTICAL_CONVERSION', seat: 1, cardInstanceId: 's1-03' }],
    ['END_TURN', { type: 'END_TURN', seat: 0 }],
    ['SELECT_DISCARDS', { type: 'SELECT_DISCARDS', seat: 0, cardInstanceIds: ['s0-01'] }],
    ['SELECT_DISCARDS (empty list)', { type: 'SELECT_DISCARDS', seat: 0, cardInstanceIds: [] }],
    ['SURRENDER', { type: 'SURRENDER', seat: 1 }],
  ])('accepts %s', (_n, input) => {
    expect(code(input)).toBe('OK');
    expect(parseAction(input)).toEqual(input);
  });

  it.each<[string, unknown]>([
    [
      'card: extra apCost',
      {
        type: 'PLAY_CARD',
        seat: 0,
        cardInstanceId: 's0-01',
        mode: 'EXCLUSIVE',
        params: {},
        apCost: 0,
      },
    ],
    [
      'card: bad mode',
      { type: 'PLAY_CARD', seat: 0, cardInstanceId: 's0-01', mode: 'X', params: {} },
    ],
    [
      'card: empty id',
      { type: 'PLAY_CARD', seat: 0, cardInstanceId: '', mode: 'EXCLUSIVE', params: {} },
    ],
    [
      'card: params null',
      { type: 'PLAY_CARD', seat: 0, cardInstanceId: 's0-01', mode: 'EXCLUSIVE', params: null },
    ],
    [
      'conversion: extra draw',
      { type: 'TACTICAL_CONVERSION', seat: 0, cardInstanceId: 's0-01', draw: 3 },
    ],
    ['conversion: no id', { type: 'TACTICAL_CONVERSION', seat: 0, cardInstanceId: 7 }],
    ['end turn: ap', { type: 'END_TURN', seat: 0, actionPoints: 2 }],
    ['discards: not array', { type: 'SELECT_DISCARDS', seat: 0, cardInstanceIds: 's0-01' }],
    ['discards: bad entry', { type: 'SELECT_DISCARDS', seat: 0, cardInstanceIds: [1] }],
    ['discards: extra', { type: 'SELECT_DISCARDS', seat: 0, cardInstanceIds: [], hand: [] }],
    ['surrender: extra', { type: 'SURRENDER', seat: 0, winner: 0 }],
    ['timeout via player API', { type: 'TIMEOUT', matchId: 'm', turnNumber: 1, seat: 0 }],
    ['rng injection', { type: 'END_TURN', seat: 0, rngState: 1 }],
    ['bad seat', { type: 'END_TURN', seat: 2 }],
    [
      'basic move: bad destination',
      { type: 'BASIC_MOVE', seat: 0, unitId: 'u', destination: [1, 2] },
    ],
    ['basic attack: no target', { type: 'BASIC_ATTACK', seat: 0, unitId: 'u', targetId: '' }],
  ])('rejects %s', (_n, input) => {
    expect(code(input)).toBe('MALFORMED_ACTION');
  });
});

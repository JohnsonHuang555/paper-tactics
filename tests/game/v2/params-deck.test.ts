import { describe, expect, it } from 'vitest';
import {
  parseMoveThenAttack,
  parseNoParams,
  parsePincer,
  parseUnitAttack,
  parseUnitMove,
  parseUnitTarget,
} from '../../../src/game/v2/cards/params';
import { CARD_CATALOG_V2, isCardValidForArmy } from '../../../src/game/v2/config/catalog';
import { isCardIdV2, isImplementedCardIdV2 } from '../../../src/game/v2/config/card-ids';
import {
  deckCardIds,
  V2_BALANCED,
  V2_CORE_TEST,
  validateDeckV2,
} from '../../../src/game/v2/config/decks';
import { validateStateV2 } from '../../../src/game/v2/engine/validate';
import { R, battle, must } from './helpers';

describe('V2-B strict parameter parsing', () => {
  it('exact keys, dense arrays, integer cells, null only where allowed', () => {
    expect(parseUnitMove({ unitId: 'a', destination: { x: 1, y: 2 } })).not.toBeNull();
    expect(parseUnitMove({ unitId: 'a', destination: { x: 1, y: '2' } })).toBeNull(); // cell validity: rules
    expect(parseUnitMove({ unitId: 'a', destination: { x: 1, y: 2 }, extra: 1 })).toBeNull();
    expect(parseUnitMove('x')).toBeNull();
    expect(parseUnitAttack({ attackerId: 'a', targetId: '' })).toBeNull();
    expect(parsePincer({ attackerIds: ['a'], targetId: 't' })).toEqual({
      attackerIds: ['a'],
      targetId: 't',
    });
    expect(parsePincer({ attackerIds: ['a', 'b', 'c'], targetId: 't' })).toBeNull();
    // eslint-disable-next-line no-sparse-arrays
    expect(parsePincer({ attackerIds: ['a', , 'b'], targetId: 't' })).toBeNull();
    expect(parsePincer({ attackerIds: ['a', 7], targetId: 't' })).toBeNull();
    expect(parsePincer({ attackerIds: [], targetId: 't' })).toBeNull();
    expect(parsePincer({ attackerIds: 'a', targetId: 't' })).toBeNull();
    expect(
      parseMoveThenAttack({ unitId: 'a', destination: { x: 0, y: 0 }, targetId: null }),
    ).not.toBeNull();
    expect(
      parseMoveThenAttack({ unitId: 'a', destination: { x: 0, y: 0 }, targetId: 3 }),
    ).toBeNull();
    expect(parseMoveThenAttack({ unitId: 'a', destination: { x: 0, y: 0 } })).toBeNull();
    expect(
      parseMoveThenAttack({ unitId: '', destination: { x: 0, y: 0 }, targetId: null }),
    ).toBeNull();
    expect(parseUnitTarget({ unitId: null })).toBeNull();
    expect(parseNoParams({})).toEqual({});
    expect(parseNoParams({ draw: 9 })).toBeNull(); // cannot inject a draw count
  });
});

describe('V2-B catalogue and decks', () => {
  it('36 approved entries; draw validity only by named unit types (STRONGHOLD = any non-king)', () => {
    expect(Object.keys(CARD_CATALOG_V2)).toHaveLength(36);
    expect(CARD_CATALOG_V2.LAST_STAND.ap).toBe(0);
    expect(CARD_CATALOG_V2.SUPPLY.ap).toBe(4);
    const kingOnly = new Set(['KING'] as const);
    expect(isCardValidForArmy('STRONGHOLD', kingOnly)).toBe(false);
    expect(isCardValidForArmy('STRONGHOLD', new Set(['KING', 'ARCHER'] as const))).toBe(true);
    expect(isCardValidForArmy('HEAVY_STRIKE', kingOnly)).toBe(true);
    expect(isCardValidForArmy('PINCER', kingOnly)).toBe(true);
    expect(isCardIdV2('BASIC_MOVE')).toBe(false);
    expect(isImplementedCardIdV2('MARCH')).toBe(true); // V2-C.1
    expect(isImplementedCardIdV2('RESCUE')).toBe(true); // V2-C.2
    expect(isImplementedCardIdV2('SCOUT')).toBe(false);
  });

  it('deck validation: V2_CORE_TEST is valid; balanced / unknown / bad counts / size are reported', () => {
    expect(validateDeckV2(V2_CORE_TEST, 30)).toEqual([]);
    expect(deckCardIds(V2_CORE_TEST)).toHaveLength(30);
    expect(new Set(deckCardIds(V2_CORE_TEST))).toEqual(new Set(Object.keys(V2_CORE_TEST.cards)));
    const balanced = validateDeckV2(V2_BALANCED, 30);
    expect(balanced.every((i) => i.code === 'DECK_HAS_UNIMPLEMENTED_CARD')).toBe(true);
    expect(balanced.map((i) => ('cardId' in i ? i.cardId : i.code))).toEqual([
      'SCOUT',
      'REGROUP',
      'LIGHTNING',
    ]); // 21 kinds, 18 implemented after V2-C.2
    const odd = validateDeckV2({ id: 'x', cards: { NOPE: 1, ATTACK: 0, ASSAULT: 2 } as never }, 30);
    expect(odd.map((i) => i.code).sort()).toEqual([
      'DECK_INVALID_COUNT',
      'DECK_UNKNOWN_CARD',
      'DECK_WRONG_SIZE',
    ]);
  });

  it('state validation reports broken conservation, duplicate ids, AP and board errors', () => {
    const s = battle();
    const p0 = s.players[0];
    const dup = { ...p0, hand: [...p0.hand, must(p0.hand[0])], currentAP: 99, maxAP: 7 };
    const bad = {
      ...s,
      players: [dup, s.players[1]] as const,
      units: [...s.units, { ...must(s.units[0]) }, { ...must(s.units[1]), id: 'Z', hp: 0 }],
    };
    const issues = validateStateV2(bad, R, 30).join(' | ');
    for (const k of [
      'holds 31 cards',
      'duplicate card id',
      'maxAP mismatch',
      'currentAP out of bounds',
      'duplicate unit',
      'two units on',
      'hp/shield',
    ]) {
      expect(issues).toContain(k);
    }
    const foreign = {
      ...s,
      players: [
        s.players[0],
        { ...s.players[1], hand: [...s.players[1].hand.slice(1), must(s.players[0].deck[0])] },
      ] as const,
    };
    expect(validateStateV2(foreign, R, 30).join(' ')).toContain("is not seat 1's");
  });
});

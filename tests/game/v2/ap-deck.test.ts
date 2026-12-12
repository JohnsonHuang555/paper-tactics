import { describe, expect, it } from 'vitest';
import { drawBatchV2 } from '../../../src/game/v2/deck/draw';
import type { GameStateV2 } from '../../../src/game/v2/domain/state';
import { createBattleV2 } from '../../../src/game/v2/engine/apply';
import { validateStateV2 } from '../../../src/game/v2/engine/validate';
import { V2_BALANCED, V2_CORE_TEST } from '../../../src/game/v2/config/decks';
import {
  R,
  apply,
  arrange,
  battle,
  endTurn,
  play,
  reject,
  standardSetup,
  unit,
  withAP,
  withUnits,
  must,
} from './helpers';

const kinds = (cards: readonly { definitionId: string }[]) => cards.map((c) => c.definitionId);

describe('V2-B battle start', () => {
  it('5 opening cards each, the first seat draws 1 more; first own turn has 1 AP', () => {
    const s = battle();
    expect(s.players[0].hand).toHaveLength(6);
    expect(s.players[1].hand).toHaveLength(5);
    expect(s.players[0]).toMatchObject({ ownTurnNumber: 1, maxAP: 1, currentAP: 1 });
    expect(s.players[1]).toMatchObject({ ownTurnNumber: 0, maxAP: 0, currentAP: 0 });
    expect(validateStateV2(s, R, 30)).toEqual([]);
  });

  it('is deterministic for a fixed seed and differs for another seed', () => {
    expect(JSON.stringify(battle(standardSetup(7)))).toBe(JSON.stringify(battle(standardSetup(7))));
    expect(JSON.stringify(battle(standardSetup(7)))).not.toBe(
      JSON.stringify(battle(standardSetup(8))),
    );
  });

  it('V2_BALANCED cannot start a match in V2-B; bad decks are rejected', () => {
    const r = createBattleV2(R, standardSetup(), { deck: V2_BALANCED });
    expect(r.ok ? null : r.error.code).toBe('DECK_HAS_UNIMPLEMENTED_CARD');
    const d = createBattleV2(R, standardSetup()); // ruleset default deck = V2_BALANCED
    expect(d.ok ? null : d.error.code).toBe('DECK_HAS_UNIMPLEMENTED_CARD');
    const small = createBattleV2(R, standardSetup(), { deck: { id: 'X', cards: { ATTACK: 3 } } });
    expect(small.ok ? null : small.error.code).toBe('INVALID_DECK');
    const bad = createBattleV2(R, { ...standardSetup(), seed: -1 }, { deck: V2_CORE_TEST });
    expect(bad.ok ? null : bad.error.code).toBe('INVALID_SETUP');
  });
});

describe('V2-B AP', () => {
  it('grows independently per seat to the cap of 10; unused AP is not carried', () => {
    let s = battle();
    const seen: [number, number, number][] = [];
    for (let t = 1; t <= 24; t += 1) {
      const seat = s.turn.activeSeat;
      seen.push([t, seat, s.players[seat].maxAP]);
      expect(s.players[seat].currentAP).toBe(s.players[seat].maxAP); // restored, nothing carried
      s = endTurn(s);
      if (s.result !== null) break;
    }
    // seat 0 plays odd global turns, seat 1 even ones; both start at 1
    expect(seen.slice(0, 4)).toEqual([
      [1, 0, 1],
      [2, 1, 1],
      [3, 0, 2],
      [4, 1, 2],
    ]);
    expect(seen.at(-1)?.[2]).toBe(10);
    expect(seen.find(([t]) => t === 19)?.[2]).toBe(10);
    expect(seen.find(([t]) => t === 17)?.[2]).toBe(9);
  });

  it('LAST_STAND: 0 AP card, +2 temporary AP above the cap, once per own turn, gone next turn', () => {
    let s = arrange(battle(), 0, { hand: ['LAST_STAND', 'LAST_STAND', 'ASSAULT'] });
    s = withAP(s, 0, 0, 1);
    s = apply(s, play(s, 0, 'LAST_STAND', {}));
    expect(s.players[0]).toMatchObject({ currentAP: 2, maxAP: 1, lastStandUsedThisTurn: true });
    expect(reject(s, play(s, 0, 'LAST_STAND', {}))).toBe('LAST_STAND_ALREADY_USED');
    s = endTurn(endTurn(s));
    expect(s.players[0]).toMatchObject({ maxAP: 2, currentAP: 2, lastStandUsedThisTurn: false });
  });

  it('pays the card cost once; AP 0 does not end the turn', () => {
    let s = arrange(battle(), 0, { hand: ['ATTACK', 'MOBILIZE'] });
    s = withAP(s, 0, 1, 1);
    s = apply(s, play(s, 0, 'MOBILIZE', { unitId: 'I0', destination: { x: 3, y: 2 } }));
    expect(s.players[0].currentAP).toBe(0);
    expect(s.turn.activeSeat).toBe(0);
    expect(reject(s, play(s, 0, 'ATTACK', { attackerId: 'I0', targetId: 'I1' }))).toBe(
      'INSUFFICIENT_AP',
    );
  });
});

describe('V2-B draw batches', () => {
  const noCavalry = (s: GameStateV2) =>
    withUnits(
      s,
      s.units.filter((u) => u.id !== 'C0'),
    );

  it('natural draw: invalid cards are auto-discarded and not counted; full hand burns (counted)', () => {
    let s = noCavalry(battle());
    s = arrange(s, 1, { hand: [], deckTop: ['ATTACK'] });
    s = arrange(s, 0, { hand: ['ATTACK'], deckTop: ['GALLOP', 'GALLOP', 'MOBILIZE'] });
    const p = drawBatchV2(s.players[0], 0, 1, new Set(['KING', 'INFANTRY', 'ARCHER']), 8);
    expect(p.drawn).toBe(1);
    expect(kinds(p.player.hand)).toEqual(['ATTACK', 'MOBILIZE']);
    expect(kinds(p.player.discardPile)).toEqual(['GALLOP', 'GALLOP']);
    expect(p.events.map((e) => e.type)).toEqual([
      'CARD_AUTO_DISCARDED',
      'CARD_AUTO_DISCARDED',
      'CARDS_DRAWN',
    ]);
    const full = arrange(s, 0, {
      hand: ['ATTACK', 'ATTACK', 'ATTACK', 'ATTACK', 'ASSAULT', 'ASSAULT', 'ASSAULT', 'MOBILIZE'],
      deckTop: ['GALLOP', 'RETREAT'],
    });
    const b = drawBatchV2(full.players[0], 0, 1, new Set(['KING', 'INFANTRY']), 8);
    expect(b.drawn).toBe(1);
    expect(b.player.hand).toHaveLength(8);
    expect(kinds(b.player.discardPile)).toEqual(['GALLOP', 'RETREAT']);
    expect(b.events.map((e) => e.type)).toEqual(['CARD_AUTO_DISCARDED', 'CARD_BURNED']);
  });

  it('never redraws for AP, range or missing targets: only the named unit types count', () => {
    let s = battle();
    // only the king left on seat 0: PINCER (needs 2 units) and ATTACK stay valid, FORTIFY / GALLOP do not
    s = withUnits(s, [
      ...s.units.filter((u) => u.owner === 1),
      must(s.units.find((u) => u.id === 'K0')),
    ]);
    s = arrange(s, 0, { hand: [], deckTop: ['FORTIFY', 'PINCER', 'GALLOP', 'ASSAULT'] });
    const b = drawBatchV2(s.players[0], 0, 2, new Set(['KING']), 8);
    expect(kinds(b.player.hand)).toEqual(['PINCER', 'ASSAULT']);
    expect(kinds(b.player.discardPile)).toEqual(['FORTIFY', 'GALLOP']);
  });

  it('a card that becomes invalid in hand is not replaced', () => {
    let s = arrange(battle(), 0, { hand: ['GALLOP'] });
    s = withUnits(
      s,
      s.units.filter((u) => u.id !== 'C0'),
    );
    s = endTurn(endTurn(s));
    expect(kinds(s.players[0].hand)).toContain('GALLOP');
  });

  it('reshuffles the discard pile at most once per batch; each instance is checked once', () => {
    let s = battle();
    s = arrange(s, 0, { hand: [], deckOnly: ['ATTACK'] }); // the other 29 cards are in the discard pile
    const b = drawBatchV2(
      s.players[0],
      0,
      3,
      new Set(['KING', 'INFANTRY', 'ARCHER', 'CAVALRY']),
      8,
    );
    expect(b.drawn).toBe(3);
    expect(b.events.filter((e) => e.type === 'DECK_SHUFFLED')).toHaveLength(1);
    expect(new Set(b.checked).size).toBe(b.checked.length);
  });

  it('stops normally when no valid card is left (all invalid)', () => {
    let s = battle();
    s = withUnits(
      s,
      s.units.filter((u) => u.owner === 1 || u.type === 'KING'),
    );
    s = arrange(s, 0, { hand: [], deckOnly: ['GALLOP', 'FORTIFY'] });
    // keep only invalid cards in the discard pile too
    const p = s.players[0];
    const invalid = p.discardPile.filter(
      (c) => c.definitionId === 'GALLOP' || c.definitionId === 'FORTIFY',
    );
    const b = drawBatchV2({ ...p, discardPile: invalid }, 0, 3, new Set(['KING']), 8);
    expect(b.drawn).toBe(0);
    expect(b.player.hand).toEqual([]);
    expect(b.player.discardPile).toHaveLength(2 + invalid.length);
    expect(b.checked).toHaveLength(2 + invalid.length);
  });

  it('MILITARY_ORDER: auto-discards first, the source card enters the discard pile last', () => {
    let s = withUnits(
      battle(),
      battle().units.filter((u) => u.id !== 'C0'),
    );
    s = arrange(s, 0, {
      hand: ['MILITARY_ORDER'],
      deckTop: ['GALLOP', 'ATTACK', 'ASSAULT'],
      discard: [],
    });
    s = withAP(s, 0, 2, 2);
    const before = s.players[0].discardPile.length;
    s = apply(s, play(s, 0, 'MILITARY_ORDER', {}));
    expect(kinds(s.players[0].hand)).toEqual(['ATTACK', 'ASSAULT']);
    expect(kinds(s.players[0].discardPile.slice(before))).toEqual(['GALLOP', 'MILITARY_ORDER']);
  });

  it('SUPPLY with burns: isolated cards (check order) then SUPPLY', () => {
    let s = battle();
    s = arrange(s, 0, {
      hand: ['SUPPLY', 'ATTACK', 'ATTACK', 'ATTACK', 'ATTACK', 'ASSAULT', 'ASSAULT', 'ASSAULT'],
      deckTop: ['MOBILIZE', 'RETREAT', 'PINCER'],
    });
    s = withAP(s, 0, 4, 4);
    const before = s.players[0].discardPile.length;
    s = apply(s, play(s, 0, 'SUPPLY', {}));
    expect(s.players[0].hand).toHaveLength(8);
    expect(kinds(s.players[0].discardPile.slice(before))).toEqual(['RETREAT', 'PINCER', 'SUPPLY']);
  });

  it('a drawing card never draws itself, even when the batch reshuffles the discard pile', () => {
    let s = arrange(battle(), 0, { hand: ['MILITARY_ORDER'], deckOnly: [] }); // 29 cards discarded
    s = withAP(s, 0, 2, 2);
    const mo = must(s.players[0].hand[0]);
    s = apply(s, play(s, 0, 'MILITARY_ORDER', {}));
    expect(s.players[0].hand).toHaveLength(2);
    expect(s.players[0].hand.some((c) => c.id === mo.id)).toBe(false);
    expect(s.players[0].discardPile.at(-1)?.id).toBe(mo.id);
    expect(s.players[0].deck).toHaveLength(27);
  });
});

describe('V2-B conservation', () => {
  it('every committed transaction keeps 30 cards per seat with unique ids', () => {
    let s = battle(standardSetup(99));
    for (let i = 0; i < 40 && s.result === null; i += 1) {
      s = endTurn(s);
      expect(validateStateV2(s, R, 30)).toEqual([]);
    }
    expect(
      s.players[0].deck.length + s.players[0].hand.length + s.players[0].discardPile.length,
    ).toBe(30);
  });

  it('kills of units with the units helper keep the board valid', () => {
    const s = withUnits(battle(), [unit('K0', 0, 'KING', 3, 0), unit('K1', 1, 'KING', 3, 6)]);
    expect(validateStateV2(s, R, 30)).toEqual([]);
  });
});

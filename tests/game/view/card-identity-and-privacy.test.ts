/**
 * Phase 1B.1 F05 — opaque card identity and the player-facing event boundary.
 */
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createBattle,
  projectEventsForPlayer,
  type BattleSetup,
  type GameEvent,
  type GameState,
} from '../../../src/game';
import {
  createDeck,
  deckDefinitions,
  drawCards,
  generateCardIds,
  validateCardConservation,
} from '../../../src/game/cards/deck-manager';
import type { CardId } from '../../../src/game/config/ruleset';
import {
  ENGINE_RANDOM_VERSION,
  deriveSeatCardIdRngState,
  deriveSeatRngState,
} from '../../../src/game/random/prng';
import { shuffle } from '../../../src/game/random/shuffle';
import { makePlayer, makeUnit } from '../../../src/game/testing/fixtures';
import { P, RULES, battle, cardId, snapshot } from '../helpers';

const SETUP: BattleSetup = {
  matchId: 'privacy',
  seed: 424242,
  firstSeat: 0,
  units: [
    makeUnit({ id: 'K0', owner: 0, type: 'KING', x: 3, y: 0 }),
    makeUnit({ id: 'K1', owner: 1, type: 'KING', x: 3, y: 6 }),
  ],
  bases: [P(3, 0), P(3, 6)],
};
function start(seed = SETUP.seed) {
  const r = createBattle(RULES, { ...SETUP, seed });
  if (!r.ok) throw new Error(r.error.message);
  return r;
}
const allCards = (s: GameState, seat: 0 | 1) => [
  ...s.players[seat].deck,
  ...s.players[seat].hand,
  ...s.players[seat].discardPile,
];

describe('F05: card instance identity', () => {
  it('ids are opaque, unique per seat and disjoint between seats', () => {
    const { state } = start();
    expect(state.engineRandomVersion).toBe(ENGINE_RANDOM_VERSION);
    const ids0 = allCards(state, 0).map((c) => c.id);
    const ids1 = allCards(state, 1).map((c) => c.id);
    expect(new Set(ids0).size).toBe(30);
    expect(new Set(ids1).size).toBe(30);
    expect(ids0.filter((id) => ids1.includes(id))).toEqual([]);
    for (const id of ids0) expect(id).toMatch(/^s0-[0-9a-f]{8}$/);
    for (const id of ids1) expect(id).toMatch(/^s1-[0-9a-f]{8}$/);
  });

  it('ids do not follow the deck order (no s0-01..30 by position, not sorted)', () => {
    const { state } = start();
    const order = [...state.players[0].hand, ...state.players[0].deck].map((c) => c.id);
    expect(order).not.toEqual([...order].sort());
    expect(order).not.toEqual([...order].sort().reverse());
    expect(order.some((id) => /^s0-\d{2}$/.test(id))).toBe(false);
  });

  it('ids do not encode the definition: the id rank says nothing stable about the card type', () => {
    // Over many seeds, the card with the lexicographically smallest id of seat 0
    // must not always be the same definition, and ids never contain definition names.
    const defsOfSmallest = new Set<CardId>();
    for (let seed = 1; seed <= 40; seed += 1) {
      const cards = allCards(start(seed).state, 0);
      const smallest = [...cards].sort((a, b) => (a.id < b.id ? -1 : 1))[0];
      if (smallest !== undefined) defsOfSmallest.add(smallest.definitionId);
      for (const c of cards) expect(c.id.includes(c.definitionId)).toBe(false);
    }
    expect(defsOfSmallest.size).toBeGreaterThan(3);
  });

  it('same seed → same ids and decks; different seeds → different ids', () => {
    expect(snapshot(start().state)).toBe(snapshot(start().state));
    const a = allCards(start(1).state, 0).map((c) => c.id);
    const b = allCards(start(2).state, 0).map((c) => c.id);
    expect(a).not.toEqual(b);
  });

  it('the id stream is separate from the deck stream: v1 card ORDER is preserved for the same seed', () => {
    const v2 = createDeck(RULES, 0, deriveSeatRngState(99, 0), deriveSeatCardIdRngState(99, 0));
    const v1Order = shuffle(deckDefinitions(RULES), deriveSeatRngState(99, 0));
    expect(v2.deck.map((c) => c.definitionId)).toEqual(v1Order.items);
    expect(v2.rngState).toBe(v1Order.state);
  });

  it('reshuffling never changes ids; conservation holds', () => {
    const p = makePlayer(RULES, 0, [], [], 1, 0, 7, true);
    const before = allIds(p);
    const r = drawCards(p, 0, 3); // crosses a reshuffle
    expect(r.events.map((e) => e.type)).toContain('DECK_SHUFFLED');
    expect(allIds(r.player)).toEqual(before);
    expect(validateCardConservation(r.player, RULES, 0)).toEqual([]);
  });

  it('collisions are resolved deterministically by drawing the next value', () => {
    const values = [5, 5, 7, 5, 9];
    let i = 0;
    const stub = (s: number) => ({ value: values[i++] ?? 0, state: s + 1 });
    const r = generateCardIds(1, 3, 0, stub);
    expect(r.ids).toEqual(['s1-00000005', 's1-00000007', 's1-00000009']);
    expect(r.rngState).toBe(5);
    i = 0;
    expect(generateCardIds(1, 3, 0, stub)).toEqual(r);
  });
});

function allIds(p: {
  deck: readonly { id: string }[];
  hand: readonly { id: string }[];
  discardPile: readonly { id: string }[];
}) {
  return [...p.deck, ...p.hand, ...p.discardPile].map((c) => c.id).sort();
}

/** Every card id of `seat` that the viewer must NOT see (hand + deck at the time). */
function hiddenIds(s: GameState, seat: 0 | 1): string[] {
  return allCards(s, seat).map((c) => c.id);
}

describe('F05: player-facing event projection', () => {
  it('initial draws: owner sees ids + definitions, the opponent only counts', () => {
    const { state, events } = start();
    const p0 = projectEventsForPlayer(events, 0);
    const p1 = projectEventsForPlayer(events, 1);
    const own = p0.filter((e) => e.type === 'CARDS_DRAWN');
    expect(own.map((e) => e.seat)).toEqual([0, 0]);
    expect(p0.filter((e) => e.type === 'CARDS_DRAWN_COUNT')).toEqual([
      { type: 'CARDS_DRAWN_COUNT', seat: 1, count: 4 },
    ]);
    expect(p1.filter((e) => e.type === 'CARDS_DRAWN_COUNT')).toEqual([
      { type: 'CARDS_DRAWN_COUNT', seat: 0, count: 4 },
      { type: 'CARDS_DRAWN_COUNT', seat: 0, count: 2 },
    ]);
    const json1 = JSON.stringify(p1);
    for (const id of hiddenIds(state, 0)) expect(json1).not.toContain(id);
    const json0 = JSON.stringify(p0);
    for (const id of hiddenIds(state, 1)) expect(json0).not.toContain(id);
    expect(json0).not.toMatch(/rng/i);
  });

  it('invalid viewers get the spectator view (no private data at all)', () => {
    const { state, events } = start();
    for (const viewer of [2, -1, '0', null, undefined, 'SPECTATOR', { seat: 0 }]) {
      const view = projectEventsForPlayer(events, viewer);
      expect(view.some((e) => e.type === 'CARDS_DRAWN')).toBe(false);
      const json = JSON.stringify(view);
      for (const id of [...hiddenIds(state, 0), ...hiddenIds(state, 1)])
        expect(json).not.toContain(id);
    }
  });

  it('played card, conversion and discards: definitions public, ids and replacement hidden', () => {
    const s = battle([{ id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 2 }], {
      hands: [
        ['FORTIFY', 'ARROW_VOLLEY', 'ASSAULT', 'ASSAULT', 'MARCH', 'MARCH', 'PINCER', 'GALLOP'],
        [],
      ],
      opaqueIds: true,
    });
    const log: GameEvent[] = [];
    const step = (st: GameState, a: unknown) => {
      const r = applyAction(st, RULES, a);
      if (!r.ok) throw new Error(r.error.code);
      log.push(...r.events);
      return r.state;
    };
    let st = step(s, {
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: cardId(s, 0, 'FORTIFY'),
      mode: 'EXCLUSIVE',
      params: { unitId: 'I' },
    });
    const converted = cardId(st, 0, 'ARROW_VOLLEY');
    st = step(st, { type: 'TACTICAL_CONVERSION', seat: 0, cardInstanceId: converted });
    const replacement = st.players[0].hand.at(-1);
    st = step(st, { type: 'END_TURN', seat: 0 }); // 7 cards → DISCARD
    const discardIds = st.players[0].hand.slice(0, 1).map((c) => c.id);
    st = step(st, { type: 'SELECT_DISCARDS', seat: 0, cardInstanceIds: discardIds });

    const opp = projectEventsForPlayer(log, 1);
    const own = projectEventsForPlayer(log, 0);
    expect(opp.find((e) => e.type === 'CARD_PLAYED')).toEqual({
      type: 'CARD_PLAYED',
      seat: 0,
      definitionId: 'FORTIFY',
      mode: 'EXCLUSIVE',
      cardInstanceId: null,
    });
    expect(own.find((e) => e.type === 'CARD_PLAYED')).toMatchObject({
      cardInstanceId: cardId(s, 0, 'FORTIFY'),
    });
    expect(opp.find((e) => e.type === 'TACTICAL_CONVERTED')).toEqual({
      type: 'TACTICAL_CONVERTED',
      seat: 0,
      sourceDefinitionId: 'ARROW_VOLLEY',
      sourceCardInstanceId: null,
    });
    const oppDiscard = opp.find((e) => e.type === 'CARDS_DISCARDED');
    expect(oppDiscard).toMatchObject({ seat: 0, reason: 'HAND_LIMIT', cardInstanceIds: null });
    expect(own.find((e) => e.type === 'CARDS_DISCARDED')).toMatchObject({
      cardInstanceIds: discardIds,
    });
    // the replacement drawn by the conversion is invisible to the opponent
    const oppJson = JSON.stringify(opp);
    expect(replacement).toBeDefined();
    expect(oppJson).not.toContain(replacement?.id ?? '???');
    for (const id of hiddenIds(st, 0)) expect(oppJson).not.toContain(id);
    // but the opponent still learns how many cards were drawn
    expect(
      opp.filter((e) => e.type === 'CARDS_DRAWN_COUNT' && e.seat === 0).length,
    ).toBeGreaterThan(0);
  });

  it('projection is pure: no mutation, deterministic, no shared objects', () => {
    const { events } = start();
    const before = snapshot(events);
    const a = projectEventsForPlayer(events, 0);
    const b = projectEventsForPlayer(events, 0);
    expect(a).toEqual(b);
    expect(snapshot(events)).toBe(before);
    const drawn = a.find((e) => e.type === 'CARDS_DRAWN');
    const src = events.find((e) => e.type === 'CARDS_DRAWN' && e.seat === 0);
    if (drawn?.type !== 'CARDS_DRAWN' || src?.type !== 'CARDS_DRAWN') throw new Error('missing');
    expect(drawn.cards[0]).not.toBe(src.cards[0]);
    expect(drawn.cards).toEqual(src.cards);
  });

  it('fields outside the allowlist are never forwarded (future-proofing)', () => {
    const internal = {
      type: 'CARD_PLAYED',
      seat: 0,
      card: { id: 's0-deadbeef', definitionId: 'ASSAULT' },
      mode: 'EXCLUSIVE',
      // a field that a future engine change might add: must not be forwarded
      ...({ rngState: 123 } as object),
    } as GameEvent;
    const [p] = projectEventsForPlayer([internal], 1);
    expect(p).toEqual({
      type: 'CARD_PLAYED',
      seat: 0,
      definitionId: 'ASSAULT',
      mode: 'EXCLUSIVE',
      cardInstanceId: null,
    });
  });
});

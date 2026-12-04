/**
 * Sections A/B — seeded PRNG, shuffle and deck operations.
 */
import { describe, expect, it } from 'vitest';
import {
  createDeck,
  deckDefinitions,
  discardCards,
  drawCards,
  reshuffleDiscardPile,
  validateCardConservation,
  validateCardOwnership,
} from '../../../src/game/cards/deck-manager';
import type { PlayerState } from '../../../src/game/domain/card';
import {
  deriveSeatCardIdRngState,
  deriveSeatRngState,
  isValidRngState,
  nextUint32,
  randomInt,
} from '../../../src/game/random/prng';
import { shuffle } from '../../../src/game/random/shuffle';
import { makePlayer } from '../../../src/game/testing/fixtures';
import { RULES, must, snapshot, types } from '../helpers';

describe('PRNG (mulberry32, not cryptographically secure)', () => {
  it('matches the reference mulberry32 sequence for seed 1 (regression)', () => {
    let s = 1;
    const out: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const r = nextUint32(s);
      out.push(r.value);
      s = r.state;
    }
    expect(out).toEqual([2693262067, 11749833, 2265367787, 4213581821, 4159151403]);
  });

  it('is pure: same state → same value and next state; state stays uint32', () => {
    for (const s of [0, 1, 0xffffffff, 123456789]) {
      expect(nextUint32(s)).toEqual(nextUint32(s));
      expect(isValidRngState(nextUint32(s).state)).toBe(true);
    }
  });

  it('isValidRngState accepts exactly uint32', () => {
    for (const v of [0, 1, 2 ** 32 - 1]) expect(isValidRngState(v)).toBe(true);
    for (const v of [-1, 2 ** 32, 1.5, Number.NaN, '1', null])
      expect(isValidRngState(v)).toBe(false);
  });

  it('randomInt stays in [0, n), rejects bad n, and is roughly uniform', () => {
    expect(() => randomInt(1, 0)).toThrow(RangeError);
    expect(() => randomInt(1, 1.5)).toThrow(RangeError);
    expect(() => randomInt(1, 2 ** 33)).toThrow(RangeError);
    expect(randomInt(7, 1).value).toBe(0);
    const n = 7;
    const counts = new Array<number>(n).fill(0);
    let s = 42;
    const draws = 70_000;
    for (let i = 0; i < draws; i += 1) {
      const r = randomInt(s, n);
      expect(r.value).toBeGreaterThanOrEqual(0);
      expect(r.value).toBeLessThan(n);
      counts[r.value] = (counts[r.value] ?? 0) + 1;
      s = r.state;
    }
    const expected = draws / n;
    const chi2 = counts.reduce((acc, c) => acc + (c - expected) ** 2 / expected, 0);
    expect(chi2).toBeLessThan(30); // df = 6; p ≈ 4e-5 — fixed seed, so deterministic
  });

  it('per-seat streams differ and reject non-uint32 seeds', () => {
    expect(deriveSeatRngState(5, 0)).not.toBe(deriveSeatRngState(5, 1));
    expect(deriveSeatRngState(5, 0)).toBe(deriveSeatRngState(5, 0));
    expect(() => deriveSeatRngState(-1, 0)).toThrow(RangeError);
  });

  it('shuffle returns a permutation, never mutates its input, and is seed-deterministic', () => {
    const items = Object.freeze(Array.from({ length: 30 }, (_, i) => i));
    const a = shuffle(items, 99);
    expect([...a.items].sort((x, y) => x - y)).toEqual([...items]);
    expect(a.items).not.toEqual([...items]);
    expect(shuffle(items, 99)).toEqual(a);
    expect(shuffle(items, 100).items).not.toEqual(a.items);
    expect(shuffle([], 3)).toEqual({ items: [], state: 3 });
  });
});

describe('deck manager', () => {
  it('createDeck: 30 cards, ruleset counts, opaque unique ids with the seat prefix', () => {
    const { deck, rngState } = createDeck(
      RULES,
      1,
      deriveSeatRngState(7, 1),
      deriveSeatCardIdRngState(7, 1),
    );
    expect(deck).toHaveLength(30);
    expect(deck.every((c) => /^s1-[0-9a-f]{8}$/.test(c.id))).toBe(true);
    expect(new Set(deck.map((c) => c.id)).size).toBe(30);
    expect(deck.map((c) => c.definitionId).sort()).toEqual(deckDefinitions(RULES).sort());
    expect(deck.map((c) => c.definitionId)).not.toEqual(deckDefinitions(RULES));
    expect(isValidRngState(rngState)).toBe(true);
    const p: PlayerState = { deck, hand: [], discardPile: [], consecutiveAfkTimeouts: 0, rngState };
    expect(validateCardConservation(p, RULES, 1)).toEqual([]);
  });

  it('drawCards: top first, appended in acquisition order; reshuffle mid-draw; partial when empty', () => {
    const p = makePlayer(RULES, 0, [], [], 1);
    expect(p.deck).toHaveLength(1);
    const before = snapshot(p);
    const r = drawCards(p, 0, 2);
    expect(snapshot(p)).toBe(before);
    expect(types(r.events)).toEqual(['CARDS_DRAWN', 'DECK_SHUFFLED', 'CARDS_DRAWN']);
    expect(r.drawn[0]).toEqual(p.deck[0]);
    expect(r.player.hand).toEqual(r.drawn);
    expect(r.player.discardPile).toEqual([]);
    expect(r.player.rngState).not.toBe(p.rngState);
    expect(validateCardConservation(r.player, RULES, 0)).toEqual([]);
    const empty: PlayerState = { ...p, deck: [], discardPile: [] };
    expect(drawCards(empty, 0, 2)).toEqual({ player: empty, events: [], drawn: [] });
  });

  it('reshuffleDiscardPile moves every discard into the deck', () => {
    const p = makePlayer(RULES, 0, [], [], 0);
    const r = reshuffleDiscardPile(p);
    expect(r.deck).toHaveLength(30);
    expect(r.discardPile).toEqual([]);
  });

  it('discardCards keeps the given order; invalid ids throw; ownership is hand-only', () => {
    const p = makePlayer(RULES, 0, ['ASSAULT', 'MARCH', 'FORTIFY'], []);
    const [a, b] = [must(p.hand[0]).id, must(p.hand[2]).id];
    const r = discardCards(p, [b, a]);
    expect(r.discardPile.map((c) => c.id)).toEqual([b, a]);
    expect(() => discardCards(p, [a, a])).toThrow(RangeError);
    expect(() => discardCards(p, ['nope'])).toThrow(RangeError);
    expect(validateCardOwnership(p, a)?.id).toBe(a);
    expect(validateCardOwnership(p, must(p.deck[0]).id)).toBeUndefined();
  });

  it('validateCardConservation reports every kind of violation', () => {
    const p = makePlayer(RULES, 0, undefined, []);
    const c0 = must(p.deck[0]);
    const issues = (q: PlayerState) => validateCardConservation(q, RULES, 0).join(' | ');
    expect(issues({ ...p, deck: p.deck.slice(1) })).toMatch(/29 cards/);
    expect(issues({ ...p, deck: [{ ...c0 }, ...p.deck] })).toMatch(/more than one place/);
    expect(issues({ ...p, deck: [{ ...c0, id: 's1-99' }, ...p.deck.slice(1)] })).toMatch(
      /foreign card id/,
    );
    expect(
      issues({ ...p, deck: [{ ...c0, definitionId: 'NUKE' as 'ASSAULT' }, ...p.deck.slice(1)] }),
    ).toMatch(/unknown definition/);
    expect(
      issues({ ...p, deck: [{ ...c0, definitionId: 'FORTIFY' }, ...p.deck.slice(1)] }),
    ).toMatch(/has 5 ASSAULT \(expected 6\)/);
  });
});

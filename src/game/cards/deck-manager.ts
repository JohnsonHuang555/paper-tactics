import type { CardId, Ruleset } from '../config/ruleset';
import type { CardInstance, PlayerState } from '../domain/card';
import type { GameEvent } from '../domain/event';
import type { Seat } from '../domain/unit';
import { nextUint32, type RngState } from '../random/prng';
import { shuffle } from '../random/shuffle';

/**
 * Pure deck operations. Every function returns new values; inputs are never
 * mutated. No function can create or destroy a card: card conservation
 * (deck + hand + discard = deck size) holds before and after every call.
 */

/** Definition ids in ruleset order, repeated by count (the unshuffled deck). */
export function deckDefinitions(rules: Ruleset): CardId[] {
  const out: CardId[] = [];
  for (const [id, def] of Object.entries(rules.cards) as [CardId, Ruleset['cards'][CardId]][]) {
    for (let k = 0; k < def.count; k += 1) out.push(id);
  }
  return out;
}

/** TEST-FIXTURE ids only (`s{seat}-01..`). Real decks use `generateCardIds`. */
export const cardInstanceId = (seat: Seat, index: number): string =>
  `s${seat}-${String(index + 1).padStart(2, '0')}`;

/** Every card id of seat `seat` starts with this (non-sensitive) prefix. */
export const cardIdPrefix = (seat: Seat): string => `s${seat}-`;

/**
 * Opaque, deterministic card ids: `s{seat}-` + 8 hex digits drawn from the
 * seat's CARD-ID stream (separate from the deck stream). Collisions are
 * resolved deterministically by drawing the next value. The seat prefix keeps
 * ids of the two seats disjoint. NOT a security mechanism: anyone holding the
 * seed can recompute them.
 */
export function generateCardIds(
  seat: Seat,
  count: number,
  idRng: RngState,
  next: (s: RngState) => { value: number; state: RngState } = nextUint32,
): { readonly ids: string[]; readonly rngState: RngState } {
  const ids: string[] = [];
  const used = new Set<string>();
  let state = idRng;
  while (ids.length < count) {
    const r = next(state);
    state = r.state;
    const id = `${cardIdPrefix(seat)}${r.value.toString(16).padStart(8, '0')}`;
    if (used.has(id)) continue;
    used.add(id);
    ids.push(id);
  }
  return { ids, rngState: state };
}

/**
 * Create and shuffle a seat's deck.
 * 1. Opaque ids (card-id stream) are attached to the cards in ruleset order;
 *    the id VALUES are random, so they encode neither definition nor position.
 * 2. The deck stream shuffles the cards (same Fisher–Yates as version 1, so the
 *    definition order for a given seed is unchanged).
 */
export function createDeck(
  rules: Ruleset,
  seat: Seat,
  deckRng: RngState,
  idRng: RngState,
): { readonly deck: CardInstance[]; readonly rngState: RngState } {
  const defs = deckDefinitions(rules);
  const { ids } = generateCardIds(seat, defs.length, idRng);
  const cards = defs.map((definitionId, i): CardInstance => ({ id: ids[i] ?? '', definitionId }));
  const shuffled = shuffle(cards, deckRng);
  return { deck: shuffled.items, rngState: shuffled.state };
}

/** Shuffle a deck with the player's RNG (used for reshuffles). */
export function shuffleDeck(
  cards: readonly CardInstance[],
  rng: RngState,
): { readonly deck: CardInstance[]; readonly rngState: RngState } {
  const r = shuffle(cards, rng);
  return { deck: r.items, rngState: r.state };
}

/** Discard pile → new shuffled deck (discard becomes empty). */
export function reshuffleDiscardPile(player: PlayerState): PlayerState {
  const r = shuffleDeck(player.discardPile, player.rngState);
  return { ...player, deck: [...player.deck, ...r.deck], discardPile: [], rngState: r.rngState };
}

/**
 * Draw up to `count` cards from the top of the deck into the hand (appended:
 * acquisition order). When the deck runs out mid-draw the discard pile is
 * reshuffled into the deck and drawing continues. If both are empty, fewer
 * cards are drawn. Event order for a draw that crosses a reshuffle:
 *   CARDS_DRAWN (cards before the reshuffle) → DECK_SHUFFLED(RESHUFFLE) → CARDS_DRAWN (rest)
 */
export function drawCards(
  player: PlayerState,
  seat: Seat,
  count: number,
): { readonly player: PlayerState; readonly events: GameEvent[]; readonly drawn: CardInstance[] } {
  let p = player;
  const events: GameEvent[] = [];
  const drawn: CardInstance[] = [];
  let batch: CardInstance[] = [];
  const flush = () => {
    if (batch.length > 0)
      events.push({ type: 'CARDS_DRAWN', seat, cards: batch, visibility: 'OWNER_ONLY' });
    batch = [];
  };
  for (let k = 0; k < count; k += 1) {
    if (p.deck.length === 0) {
      if (p.discardPile.length === 0) break;
      flush();
      const size = p.discardPile.length;
      p = reshuffleDiscardPile(p);
      events.push({ type: 'DECK_SHUFFLED', seat, reason: 'RESHUFFLE', size });
    }
    const [top, ...rest] = p.deck;
    if (top === undefined) break;
    p = { ...p, deck: rest, hand: [...p.hand, top] };
    batch.push(top);
    drawn.push(top);
  }
  flush();
  return { player: p, events, drawn };
}

/** Move the given hand cards (by id) to the discard pile, in the given order. */
export function discardCards(player: PlayerState, ids: readonly string[]): PlayerState {
  const set = new Set(ids);
  const moved = ids.map((id) => player.hand.find((c) => c.id === id));
  if (moved.some((c) => c === undefined) || set.size !== ids.length) {
    throw new RangeError('discardCards: ids must be distinct cards in hand');
  }
  return {
    ...player,
    hand: player.hand.filter((c) => !set.has(c.id)),
    discardPile: [...player.discardPile, ...(moved as CardInstance[])],
  };
}

/** Is the card currently in this player's hand? (The only zone cards can be played from.) */
export function validateCardOwnership(
  player: PlayerState,
  cardInstanceId: string,
): CardInstance | undefined {
  return player.hand.find((c) => c.id === cardInstanceId);
}

/**
 * Card conservation of one seat: total = deck size, per-definition counts match
 * the ruleset, ids unique and owned by the seat. Returns issues (empty = ok).
 */
export function validateCardConservation(
  player: PlayerState,
  rules: Ruleset,
  seat: Seat,
): string[] {
  const issues: string[] = [];
  const zones: unknown[] = [player.deck, player.hand, player.discardPile];
  const all: CardInstance[] = [];
  for (const zone of zones) {
    if (!Array.isArray(zone)) {
      issues.push(`seat ${seat} has a card zone that is not an array`);
      continue;
    }
    const z: readonly unknown[] = zone;
    for (let i = 0; i < z.length; i += 1) {
      const c = Object.hasOwn(z, i) ? z[i] : undefined;
      if (c === null || typeof c !== 'object') {
        issues.push(`seat ${seat} has a malformed card entry`);
        continue;
      }
      all.push(c as CardInstance);
    }
  }
  if (issues.length > 0) return issues;
  const expected = deckDefinitions(rules);
  if (all.length !== expected.length) {
    issues.push(`seat ${seat} has ${all.length} cards (expected ${expected.length})`);
  }
  const ids = new Set<string>();
  const counts = new Map<string, number>();
  const prefix = cardIdPrefix(seat);
  for (const c of all) {
    const id: unknown = c.id;
    const def: unknown = c.definitionId;
    if (typeof id !== 'string' || !id.startsWith(prefix) || id.length === prefix.length) {
      issues.push(`seat ${seat} holds foreign card id ${String(id)}`);
      continue;
    }
    if (ids.has(id)) issues.push(`card ${id} appears in more than one place`);
    ids.add(id);
    if (typeof def !== 'string' || !Object.hasOwn(rules.cards, def)) {
      issues.push(`card ${id} has unknown definition ${String(def)}`);
      continue;
    }
    counts.set(def, (counts.get(def) ?? 0) + 1);
  }
  for (const [id, def] of Object.entries(rules.cards)) {
    if ((counts.get(id) ?? 0) !== def.count) {
      issues.push(`seat ${seat} has ${counts.get(id) ?? 0} ${id} (expected ${def.count})`);
    }
  }
  return issues;
}

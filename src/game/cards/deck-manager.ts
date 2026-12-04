import type { CardId, Ruleset } from '../config/ruleset';
import type { CardInstance, PlayerState } from '../domain/card';
import type { GameEvent } from '../domain/event';
import type { Seat } from '../domain/unit';
import type { RngState } from '../random/prng';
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

export const cardInstanceId = (seat: Seat, index: number): string =>
  `s${seat}-${String(index + 1).padStart(2, '0')}`;

/**
 * Create and shuffle a seat's deck. Ids are assigned AFTER shuffling, so an id
 * says nothing about the card definition.
 */
export function createDeck(
  rules: Ruleset,
  seat: Seat,
  rng: RngState,
): { readonly deck: CardInstance[]; readonly rngState: RngState } {
  const shuffled = shuffle(deckDefinitions(rules), rng);
  return {
    deck: shuffled.items.map((definitionId, i) => ({ id: cardInstanceId(seat, i), definitionId })),
    rngState: shuffled.state,
  };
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
  const all = [...player.deck, ...player.hand, ...player.discardPile];
  const expected = deckDefinitions(rules);
  if (all.length !== expected.length) {
    issues.push(`seat ${seat} has ${all.length} cards (expected ${expected.length})`);
  }
  const ids = new Set<string>();
  const counts = new Map<string, number>();
  for (const c of all) {
    const id: unknown = c.id;
    if (typeof id !== 'string' || !c.id.startsWith(`s${seat}-`))
      issues.push(`seat ${seat} holds foreign card id ${c.id}`);
    if (ids.has(c.id)) issues.push(`card ${c.id} appears in more than one place`);
    ids.add(c.id);
    if (!(c.definitionId in rules.cards))
      issues.push(`card ${c.id} has unknown definition ${c.definitionId}`);
    counts.set(c.definitionId, (counts.get(c.definitionId) ?? 0) + 1);
  }
  for (const [id, def] of Object.entries(rules.cards)) {
    if ((counts.get(id) ?? 0) !== def.count) {
      issues.push(`seat ${seat} has ${counts.get(id) ?? 0} ${id} (expected ${def.count})`);
    }
  }
  return issues;
}

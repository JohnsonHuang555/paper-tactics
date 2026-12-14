import { isCardIdV2, isImplementedCardIdV2, type CardIdV2 } from './card-ids';

/** A deck definition: card id → copies (docs/v2/DEFAULT_DECKS_V2.md). */
export interface DeckDefinitionV2 {
  readonly id: string;
  readonly cards: Readonly<Partial<Record<CardIdV2, number>>>;
}

/** Approved initial balance PROPOSAL (not validated). Playable in the V2-C.3c engine. */
export const V2_BALANCED: DeckDefinitionV2 = Object.freeze({
  id: 'V2_BALANCED',
  cards: Object.freeze({
    MOBILIZE: 3,
    MARCH: 2,
    GALLOP: 2,
    REPOSITION: 1,
    RETREAT: 1,
    ATTACK: 3,
    ASSAULT: 2,
    PINCER: 1,
    ARROW_VOLLEY: 1,
    CAVALRY_CHARGE: 1,
    PRECISE_SHOT: 1,
    FORTIFY: 1,
    PROTECT_KING: 1,
    RESCUE: 1,
    FIRST_STRIKE: 2,
    HIT_AND_RUN: 1,
    MILITARY_ORDER: 2,
    SCOUT: 1,
    REGROUP: 1,
    SUPPLY: 1,
    LIGHTNING: 1,
  }),
});

/** V2-B functional test deck: only the 12 implemented core cards. Not a balance deck. */
export const V2_CORE_TEST: DeckDefinitionV2 = Object.freeze({
  id: 'V2_CORE_TEST',
  cards: Object.freeze({
    MOBILIZE: 4,
    GALLOP: 3,
    RETREAT: 2,
    ATTACK: 4,
    ASSAULT: 3,
    PINCER: 2,
    FIRST_STRIKE: 2,
    FORTIFY: 2,
    PROTECT_KING: 2,
    MILITARY_ORDER: 2,
    SUPPLY: 2,
    LAST_STAND: 2,
  }),
});

/**
 * V2-C.1 functional test deck (dev / test only, not a balance deck): the 11 advanced movement /
 * attack cards ×2 + the core cards their tests need (moves, attacks, draw, temporary AP).
 */
export const V2_ADVANCED_TEST: DeckDefinitionV2 = Object.freeze({
  id: 'V2_ADVANCED_TEST',
  cards: Object.freeze({
    MOBILIZE: 2,
    MARCH: 2,
    REPOSITION: 2,
    FORCED_MARCH: 2,
    SWAP_POSITIONS: 2,
    FULL_ADVANCE: 2,
    ATTACK: 2,
    HEAVY_STRIKE: 2,
    ARROW_VOLLEY: 2,
    CAVALRY_CHARGE: 2,
    PRECISE_SHOT: 2,
    SWEEP: 2,
    DECISIVE_BATTLE: 2,
    MILITARY_ORDER: 2,
    LAST_STAND: 2,
  }),
});

/**
 * V2-C.2 functional test deck (dev / test only, not a balance deck): the 6 defense / tactics
 * cards + the attack cards VALOR interacts with (single, multi-step, sweep, precise shot).
 */
export const V2_DEFENSE_TEST: DeckDefinitionV2 = Object.freeze({
  id: 'V2_DEFENSE_TEST',
  cards: Object.freeze({
    MOBILIZE: 2,
    ATTACK: 2,
    ASSAULT: 1,
    HEAVY_STRIKE: 2,
    PINCER: 2,
    ARROW_VOLLEY: 2,
    PRECISE_SHOT: 2,
    SWEEP: 2,
    DECISIVE_BATTLE: 2,
    RESCUE: 2,
    IRON_WALL: 2,
    STRONGHOLD: 2,
    HIT_AND_RUN: 2,
    VALOR: 3,
    CHAIN_ATTACK: 2,
  }),
});

/** Deck definitions a V2 state may reference by `deckId` (public, rules-level data). */
export const KNOWN_DECKS_V2: Readonly<Record<string, DeckDefinitionV2>> = Object.freeze({
  [V2_BALANCED.id]: V2_BALANCED,
  [V2_CORE_TEST.id]: V2_CORE_TEST,
  [V2_ADVANCED_TEST.id]: V2_ADVANCED_TEST,
  [V2_DEFENSE_TEST.id]: V2_DEFENSE_TEST,
});
export const getDeckDefinitionV2 = (id: string): DeckDefinitionV2 | null =>
  KNOWN_DECKS_V2[id] ?? null;

const contentKey = (deck: DeckDefinitionV2): string =>
  Object.entries(deck.cards)
    .map(([id, count]) => `${id}:${String(count)}`)
    .sort()
    .join(',');

/**
 * V2-C.1 F08 — deck identity. A deck whose `id` is REGISTERED in KNOWN_DECKS_V2 must have exactly
 * the registered contents: the state stores only `deckId`, and public data derived from it (the
 * hidden-draw preview's `mayReshuffle`) reads the REGISTERED definition, so a different deck
 * under a registered id would make that public data wrong. Unregistered ids (engine tests) are
 * allowed: `getDeckDefinitionV2` returns null for them and the preview stays conservative.
 */
export function deckIdentityIssue(deck: DeckDefinitionV2): string | null {
  const registered = getDeckDefinitionV2(deck.id);
  if (registered === null || registered === deck) return null;
  return contentKey(registered) === contentKey(deck)
    ? null
    : `deck id ${deck.id} is registered with different contents`;
}

export type DeckIssueV2 =
  | { readonly code: 'DECK_UNKNOWN_CARD'; readonly cardId: string }
  | { readonly code: 'DECK_HAS_UNIMPLEMENTED_CARD'; readonly cardId: CardIdV2 }
  | { readonly code: 'DECK_INVALID_COUNT'; readonly cardId: string }
  | { readonly code: 'DECK_WRONG_SIZE'; readonly size: number };

/** Deck validation: known ids, positive integer counts, exact size, every card implemented. */
export function validateDeckV2(deck: DeckDefinitionV2, size: number): DeckIssueV2[] {
  const issues: DeckIssueV2[] = [];
  let total = 0;
  for (const [id, count] of Object.entries(deck.cards)) {
    if (!isCardIdV2(id)) {
      issues.push({ code: 'DECK_UNKNOWN_CARD', cardId: id });
      continue;
    }
    if (!Number.isSafeInteger(count) || count < 1) {
      issues.push({ code: 'DECK_INVALID_COUNT', cardId: id });
      continue;
    }
    if (!isImplementedCardIdV2(id))
      issues.push({ code: 'DECK_HAS_UNIMPLEMENTED_CARD', cardId: id });
    total += count;
  }
  if (total !== size) issues.push({ code: 'DECK_WRONG_SIZE', size: total });
  return issues;
}

/** Card ids in definition order, repeated by count (the unshuffled deck). */
export function deckCardIds(deck: DeckDefinitionV2): CardIdV2[] {
  const out: CardIdV2[] = [];
  for (const [id, count] of Object.entries(deck.cards)) {
    if (!isCardIdV2(id)) continue;
    for (let k = 0; k < count; k += 1) out.push(id);
  }
  return out;
}

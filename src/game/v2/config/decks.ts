import { isCardIdV2, isImplementedCardIdV2, type CardIdV2 } from './card-ids';

/** A deck definition: card id → copies (docs/v2/DEFAULT_DECKS_V2.md). */
export interface DeckDefinitionV2 {
  readonly id: string;
  readonly cards: Readonly<Partial<Record<CardIdV2, number>>>;
}

/** Approved initial balance PROPOSAL (not validated). Cannot start a match in V2-B. */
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

/** Deck definitions a V2 state may reference by `deckId` (public, rules-level data). */
export const KNOWN_DECKS_V2: Readonly<Record<string, DeckDefinitionV2>> = Object.freeze({
  [V2_BALANCED.id]: V2_BALANCED,
  [V2_CORE_TEST.id]: V2_CORE_TEST,
});
export const getDeckDefinitionV2 = (id: string): DeckDefinitionV2 | null =>
  KNOWN_DECKS_V2[id] ?? null;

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

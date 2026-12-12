import type { Seat, UnitType } from '../../domain/unit';
import { nextUint32, type RngState } from '../../random/prng';
import { shuffle } from '../../random/shuffle';
import type { CardIdV2 } from '../config/card-ids';
import { isCardValidForArmy } from '../config/catalog';
import { deckCardIds, type DeckDefinitionV2 } from '../config/decks';
import type { GameEventV2 } from '../domain/event';
import type { CardInstanceV2, PlayerStateV2 } from '../domain/state';

/** Card ids `s{seat}-{8 hex}` assigned AFTER the shuffle (the id reveals nothing about the kind). */
function generateIds(seat: Seat, count: number, idRng: RngState): string[] {
  const ids: string[] = [];
  const used = new Set<string>();
  let s = idRng;
  while (ids.length < count) {
    const r = nextUint32(s);
    s = r.state;
    const id = `s${seat}-${r.value.toString(16).padStart(8, '0')}`;
    if (used.has(id)) continue;
    used.add(id);
    ids.push(id);
  }
  return ids;
}

/** A seat's shuffled deck. Returns the advanced deck RNG (kept as the seat's rngState). */
export function createDeckV2(
  deck: DeckDefinitionV2,
  seat: Seat,
  deckRng: RngState,
  idRng: RngState,
): { readonly deck: CardInstanceV2[]; readonly rngState: RngState } {
  const kinds = shuffle(deckCardIds(deck), deckRng);
  const ids = generateIds(seat, kinds.items.length, idRng);
  return {
    deck: kinds.items.map((definitionId: CardIdV2, i) => ({ id: ids[i] ?? '', definitionId })),
    rngState: kinds.state,
  };
}

export interface DrawBatchResult {
  readonly player: PlayerStateV2;
  readonly events: GameEventV2[];
  /** Valid cards drawn (burned ones included). */
  readonly drawn: number;
  /** Card instances examined in this batch, in order (each at most once). */
  readonly checked: readonly string[];
}

/**
 * One draw batch (AP_AND_DECK_SPEC_V2 §3.2): draw `n` VALID cards.
 * - invalid (required own unit type missing, OD-02) → isolated, not counted;
 * - valid with a full hand → burned (isolated), counted;
 * - `preIsolated` (future REGROUP discards, declared order) start the isolation area;
 * - the deck is refilled from the discard pile at most once; isolated cards never take part;
 * - the isolation area enters the discard pile when the batch ends (after `preIsolated`, in
 *   check order). The resolving SOURCE card is not here: the caller discards it afterwards.
 */
export function drawBatchV2(
  player: PlayerStateV2,
  seat: Seat,
  n: number,
  aliveOwnTypes: ReadonlySet<UnitType>,
  handLimit: number,
  preIsolated: readonly CardInstanceV2[] = [],
): DrawBatchResult {
  let deck = [...player.deck];
  let discard = [...player.discardPile];
  const hand = [...player.hand];
  let rng = player.rngState;
  const isolated = [...preIsolated];
  const events: GameEventV2[] = [];
  const checked: string[] = [];
  let pending: CardInstanceV2[] = [];
  const flush = () => {
    if (pending.length > 0) events.push({ type: 'CARDS_DRAWN', seat, cards: pending });
    pending = [];
  };
  let drawn = 0;
  let reshuffled = false;
  while (drawn < n) {
    if (deck.length === 0) {
      if (discard.length === 0 || reshuffled) break;
      flush();
      const s = shuffle(discard, rng);
      deck = s.items;
      rng = s.state;
      discard = [];
      reshuffled = true;
      events.push({ type: 'DECK_SHUFFLED', seat, reason: 'RESHUFFLE', size: deck.length });
    }
    const card = deck.shift() as CardInstanceV2;
    checked.push(card.id);
    if (!isCardValidForArmy(card.definitionId, aliveOwnTypes)) {
      flush();
      isolated.push(card);
      events.push({
        type: 'CARD_AUTO_DISCARDED',
        seat,
        card,
        reason: 'REQUIRED_UNIT_TYPE_MISSING',
      });
      continue;
    }
    drawn += 1;
    if (hand.length >= handLimit) {
      flush();
      isolated.push(card);
      events.push({ type: 'CARD_BURNED', seat, card });
    } else {
      hand.push(card);
      pending.push(card);
    }
  }
  flush();
  discard.push(...isolated);
  return {
    player: { ...player, deck, hand, discardPile: discard, rngState: rng },
    events,
    drawn,
    checked,
  };
}

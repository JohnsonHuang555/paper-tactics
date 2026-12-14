import type { GameResult } from '../../domain/game-state';
import type { Position } from '../../domain/position';
import type { Seat } from '../../domain/unit';
import type { CardIdV2 } from '../config/card-ids';
import type { CardInstanceV2 } from './state';

/**
 * V2 events. `OWNER_ONLY` events are projected for other viewers by `projectEventV2`
 * (card ids are never public; drawn card kinds are private). OD-03 (approved): auto-discarded
 * and burned cards are public by KIND and REASON.
 */
export type GameEventV2 =
  | { readonly type: 'SCOUT_RESOLVED'; readonly seat: Seat; readonly looked: number }
  | {
      readonly type: 'CARD_CHOSEN';
      readonly seat: Seat;
      readonly picked: 0 | 1;
      readonly returnedToBottom: number;
    }
  | { readonly type: 'CARD_TAKEN'; readonly seat: Seat; readonly card: CardInstanceV2 }
  | { readonly type: 'DECK_INITIALIZED'; readonly seat: Seat; readonly size: number }
  | {
      readonly type: 'DECK_SHUFFLED';
      readonly seat: Seat;
      readonly reason: 'INITIAL' | 'RESHUFFLE';
      readonly size: number;
    }
  | { readonly type: 'CARDS_DRAWN'; readonly seat: Seat; readonly cards: readonly CardInstanceV2[] }
  | {
      readonly type: 'CARDS_DISCARDED';
      readonly seat: Seat;
      readonly cards: readonly CardInstanceV2[];
    }
  | {
      readonly type: 'CARD_AUTO_DISCARDED';
      readonly seat: Seat;
      readonly card: CardInstanceV2;
      readonly reason: 'REQUIRED_UNIT_TYPE_MISSING';
    }
  | { readonly type: 'CARD_BURNED'; readonly seat: Seat; readonly card: CardInstanceV2 }
  | {
      readonly type: 'TURN_STARTED';
      readonly seat: Seat;
      readonly turnNumber: number;
      readonly ownTurnNumber: number;
      readonly maxAP: number;
    }
  | { readonly type: 'SHIELDS_EXPIRED'; readonly seat: Seat; readonly unitIds: readonly string[] }
  | {
      readonly type: 'CARD_PLAYED';
      readonly seat: Seat;
      readonly card: CardInstanceV2;
      readonly apCost: number;
      readonly currentAP: number;
    }
  | { readonly type: 'CARD_RESOLVED'; readonly seat: Seat; readonly card: CardInstanceV2 }
  | {
      readonly type: 'UNIT_MOVED';
      readonly unitId: string;
      readonly from: Position;
      readonly to: Position;
      readonly path: readonly Position[];
      readonly stoppedByZoneOfControl: boolean;
    }
  | {
      readonly type: 'UNIT_ATTACKED';
      readonly attackerId: string;
      readonly targetId: string;
      readonly rawDamage: number;
      readonly absorbedDamage: number;
      readonly hpLoss: number;
      readonly remainingHp: number;
      readonly remainingShield: number;
      readonly killed: boolean;
    }
  | {
      readonly type: 'ATTACK_CANCELLED';
      readonly attackerId: string;
      readonly targetId: string;
      readonly reason: 'TARGET_REMOVED';
    }
  | {
      /** SWAP_POSITIONS (OD-18): one atomic exchange; `positions[i]` = unitIds[i]'s new cell. */
      readonly type: 'UNITS_SWAPPED';
      readonly unitIds: readonly [string, string];
      readonly positions: readonly [Position, Position];
    }
  | { readonly type: 'SHIELD_GAINED'; readonly unitId: string; readonly shield: number }
  /** RESCUE: `amount` = HP actually restored (≤ rescueHeal, capped at max HP); `hp` = new HP. */
  | {
      readonly type: 'UNIT_HEALED';
      readonly unitId: string;
      readonly amount: number;
      readonly hp: number;
    }
  | { readonly type: 'FOG_APPLIED' | 'FOG_EXPIRED'; readonly seat: Seat }
  | {
      readonly type: 'FROST_APPLIED' | 'FROST_EXPIRED';
      readonly seat: Seat;
      readonly unitId: string;
    }
  | { readonly type: 'KING_IMMUNE'; readonly targetId: string }
  | {
      readonly type: 'FIXED_DAMAGE';
      readonly targetId: string;
      readonly rawDamage: number;
      readonly absorbedDamage: number;
      readonly hpLoss: number;
      readonly remainingHp: number;
      readonly remainingShield: number;
      readonly killed: boolean;
    }
  | { readonly type: 'VALOR_GAINED'; readonly unitId: string }
  /** Emitted right after the UNIT_ATTACKED whose damage carried the VALOR bonus. */
  | {
      readonly type: 'VALOR_CONSUMED';
      readonly unitId: string;
      readonly targetId: string;
      readonly bonus: number;
    }
  /** Unused VALOR removed at the holder seat's TURN_END. */
  | { readonly type: 'VALOR_EXPIRED'; readonly seat: Seat; readonly unitIds: readonly string[] }
  | {
      readonly type: 'TEMP_AP_GAINED';
      readonly seat: Seat;
      readonly amount: number;
      readonly currentAP: number;
    }
  | { readonly type: 'LONE_KING_COUNTDOWN'; readonly seat: Seat; readonly deadline: number }
  | {
      readonly type: 'TURN_ENDED';
      readonly seat: Seat;
      readonly turnNumber: number;
      readonly reason: 'END_TURN' | 'TIMEOUT' | 'AFK_TIMEOUT';
    }
  | { readonly type: 'GAME_FINISHED'; readonly result: GameResult };

/** What a viewer may see of one event (card ids hidden from others; draws reduced to counts). */
export type ProjectedEventV2 =
  | Exclude<
      GameEventV2,
      {
        type:
          | 'CARDS_DRAWN'
          | 'CARDS_DISCARDED'
          | 'CARD_AUTO_DISCARDED'
          | 'CARD_BURNED'
          | 'CARD_PLAYED'
          | 'CARD_RESOLVED'
          | 'CARD_TAKEN';
      }
    >
  | { readonly type: 'CARD_TAKEN'; readonly seat: Seat; readonly card?: CardInstanceV2 }
  | {
      readonly type: 'CARDS_DRAWN';
      readonly seat: Seat;
      readonly count: number;
      readonly cards?: readonly CardInstanceV2[];
    }
  | {
      readonly type: 'CARDS_DISCARDED';
      readonly seat: Seat;
      readonly definitionIds: readonly CardIdV2[];
      readonly cards?: readonly CardInstanceV2[];
    }
  | {
      readonly type: 'CARD_AUTO_DISCARDED';
      readonly seat: Seat;
      readonly definitionId: CardIdV2;
      readonly reason: 'REQUIRED_UNIT_TYPE_MISSING';
      readonly cardId?: string;
    }
  | {
      readonly type: 'CARD_BURNED';
      readonly seat: Seat;
      readonly definitionId: CardIdV2;
      readonly cardId?: string;
    }
  | {
      readonly type: 'CARD_PLAYED';
      readonly seat: Seat;
      readonly definitionId: CardIdV2;
      readonly apCost: number;
      readonly currentAP: number;
      readonly cardId?: string;
    }
  | {
      readonly type: 'CARD_RESOLVED';
      readonly seat: Seat;
      readonly definitionId: CardIdV2;
      readonly cardId?: string;
    };

/** Project one event for `viewer` ('SPECTATOR' sees only public data). */
export function projectEventV2(e: GameEventV2, viewer: Seat | 'SPECTATOR'): ProjectedEventV2 {
  switch (e.type) {
    case 'SCOUT_RESOLVED':
    case 'CARD_CHOSEN':
      return e;
    case 'CARD_TAKEN':
      return e.seat === viewer ? e : { type: 'CARD_TAKEN', seat: e.seat };
    case 'CARDS_DRAWN':
      return e.seat === viewer
        ? { type: 'CARDS_DRAWN', seat: e.seat, count: e.cards.length, cards: e.cards }
        : { type: 'CARDS_DRAWN', seat: e.seat, count: e.cards.length };
    case 'CARDS_DISCARDED': {
      const definitionIds = e.cards.map((card) => card.definitionId);
      const own = e.seat === viewer ? { cards: e.cards } : {};
      return { type: 'CARDS_DISCARDED', seat: e.seat, definitionIds, ...own };
    }
    case 'CARD_AUTO_DISCARDED':
    case 'CARD_BURNED':
    case 'CARD_PLAYED':
    case 'CARD_RESOLVED': {
      const { card, ...rest } = e;
      const own = e.seat === viewer ? { cardId: card.id } : {};
      return { ...rest, definitionId: card.definitionId, ...own };
    }
    case 'DECK_INITIALIZED':
    case 'DECK_SHUFFLED':
    case 'TURN_STARTED':
    case 'SHIELDS_EXPIRED':
    case 'UNIT_MOVED':
    case 'UNIT_ATTACKED':
    case 'ATTACK_CANCELLED':
    case 'UNITS_SWAPPED':
    case 'SHIELD_GAINED':
    case 'UNIT_HEALED':
    case 'FOG_APPLIED':
    case 'FOG_EXPIRED':
    case 'FROST_APPLIED':
    case 'FROST_EXPIRED':
    case 'KING_IMMUNE':
    case 'FIXED_DAMAGE':
    case 'VALOR_GAINED':
    case 'VALOR_CONSUMED':
    case 'VALOR_EXPIRED':
    case 'TEMP_AP_GAINED':
    case 'LONE_KING_COUNTDOWN':
    case 'TURN_ENDED':
    case 'GAME_FINISHED':
      return e;
  }
}

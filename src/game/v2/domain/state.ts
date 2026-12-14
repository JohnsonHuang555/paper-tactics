import type { GameResult, LoneKingState } from '../../domain/game-state';
import type { Position } from '../../domain/position';
import type { Seat, Unit } from '../../domain/unit';
import type { CardIdV2 } from '../config/card-ids';
import type { StatusV2 } from './status';

/** One physical card (ids are unique per match, assigned after the initial shuffle). */
export interface CardInstanceV2 {
  readonly id: string;
  readonly definitionId: CardIdV2;
}

/**
 * Per-seat state (AP_AND_DECK_SPEC_V2 §1). Persistent invariant:
 * deck + hand + discardPile = deck size, every id exactly once. There is no persistent
 * "resolving" zone or batch isolation area: both exist only inside one transaction.
 */
export interface PlayerStateV2 {
  readonly ownTurnNumber: number;
  readonly maxAP: number;
  readonly currentAP: number;
  readonly lastStandUsedThisTurn: boolean;
  /** index 0 = top */
  readonly deck: readonly CardInstanceV2[];
  /** acquisition order */
  readonly hand: readonly CardInstanceV2[];
  /** index 0 = earliest; public */
  readonly discardPile: readonly CardInstanceV2[];
  readonly consecutiveAfkTimeouts: number;
  /** mulberry32 state; authoritative secret */
  readonly rngState: number;
}

export interface PendingCardChoiceV2 {
  readonly choiceId: string;
  readonly seat: Seat;
  readonly source: 'SCOUT';
  readonly sourceCardId: string;
  readonly options: readonly CardInstanceV2[];
  readonly selectable: readonly string[];
  readonly pickCount: 1;
}

export interface TurnStateV2 {
  readonly activeSeat: Seat;
  /** Global player-turn counter (both seats), starts at 1. */
  readonly turnNumber: number;
  readonly phase: 'ACTION' | 'CARD_CHOICE';
  readonly hadProgressThisTurn: boolean;
  readonly hadPlayerActionThisTurn: boolean;
}

export interface GameStateV2 {
  readonly family: 'V2';
  readonly matchId: string;
  readonly rulesetVersion: 'v2.0';
  readonly engineRandomVersion: number;
  readonly deckId: string;
  /** +1 per applied action / system command; unchanged by rejected ones. */
  readonly stateVersion: number;
  readonly phase: 'BATTLE' | 'FINISHED';
  readonly turn: TurnStateV2;
  readonly pendingChoice: PendingCardChoiceV2 | null;
  readonly units: readonly Unit[];
  /** Public status effects other than SHIELD (VALOR, FOG, FROST). Order = grant order. */
  readonly statuses: readonly StatusV2[];
  readonly bases: readonly [Position, Position];
  readonly firstSeat: Seat;
  readonly players: readonly [PlayerStateV2, PlayerStateV2];
  readonly noProgressTurnCount: number;
  readonly result: GameResult | null;
  readonly loneKing: LoneKingState;
}

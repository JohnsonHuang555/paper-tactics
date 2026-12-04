import type { CardInstance, CardMode } from './card';
import type { GameResult } from './game-state';
import type { Position } from './position';
import type { Seat, UnitType } from './unit';

/**
 * Event order (tested; full table in docs/CARD_ENGINE_IMPLEMENTATION.md and
 * docs/TURN_ENGINE_IMPLEMENTATION.md):
 *   BASIC_MOVE:   AP_SPENT → UNIT_MOVED → [GAME_FINISHED]
 *   BASIC_ATTACK: AP_SPENT → UNIT_ATTACKED → DAMAGE_RESOLVED → [UNIT_REMOVED] → [GAME_FINISHED]
 *   PLAY_CARD:    CARD_PLAYED → AP_SPENT → atomic effect events in declared order → [GAME_FINISHED]
 * GAME_FINISHED, when present, is always last.
 *
 * Privacy: every event is public EXCEPT `CARDS_DRAWN` (visibility 'OWNER_ONLY'),
 * whose card list is private to `seat`. No event ever contains RNG state or
 * deck order. Use `isPrivateEvent` before broadcasting.
 */
export interface ApSpentEvent {
  readonly type: 'AP_SPENT';
  readonly seat: Seat;
  readonly amount: number;
  readonly remaining: number;
}

export interface UnitMovedEvent {
  readonly type: 'UNIT_MOVED';
  readonly unitId: string;
  readonly seat: Seat;
  readonly from: Position;
  readonly to: Position;
  /** Cells entered, in order, excluding `from`, ending with `to`. */
  readonly path: readonly Position[];
  /** True when `to` is an enemy Zone-of-Control cell (cavalry only). */
  readonly stoppedByZoneOfControl: boolean;
}

export interface UnitAttackedEvent {
  readonly type: 'UNIT_ATTACKED';
  readonly seat: Seat;
  readonly attackerId: string;
  readonly targetId: string;
}

export interface DamageResolvedEvent {
  readonly type: 'DAMAGE_RESOLVED';
  readonly attackerId: string;
  readonly targetId: string;
  readonly baseDamage: number;
  readonly counterBonus: number;
  readonly cardBonus: number;
  readonly rawDamage: number;
  readonly absorbedDamage: number;
  readonly hpLoss: number;
  readonly remainingHp: number;
  readonly remainingShield: number;
  readonly killed: boolean;
}

export interface UnitRemovedEvent {
  readonly type: 'UNIT_REMOVED';
  readonly unitId: string;
  readonly owner: Seat;
  readonly unitType: UnitType;
  readonly position: Position;
  readonly reason: 'KILLED';
}

export interface GameFinishedEvent {
  readonly type: 'GAME_FINISHED';
  readonly result: GameResult;
}

export interface ShieldGrantedEvent {
  readonly type: 'SHIELD_GRANTED';
  readonly unitId: string;
  readonly previousShield: number;
  readonly shield: number;
}

export interface ShieldExpiredEvent {
  readonly type: 'SHIELD_EXPIRED';
  readonly unitId: string;
  readonly expiredShield: number;
}

export interface DeckInitializedEvent {
  readonly type: 'DECK_INITIALIZED';
  readonly seat: Seat;
  readonly size: number;
}

export interface DeckShuffledEvent {
  readonly type: 'DECK_SHUFFLED';
  readonly seat: Seat;
  /** INITIAL = battle start; RESHUFFLE = discard pile became the new deck. Order is never included. */
  readonly reason: 'INITIAL' | 'RESHUFFLE';
  readonly size: number;
}

export interface CardsDrawnEvent {
  readonly type: 'CARDS_DRAWN';
  readonly seat: Seat;
  /** PRIVATE to `seat`. */
  readonly cards: readonly CardInstance[];
  readonly visibility: 'OWNER_ONLY';
}

export interface CardPlayedEvent {
  readonly type: 'CARD_PLAYED';
  readonly seat: Seat;
  /** Public: a played card is revealed and moves from hand to the discard pile. */
  readonly card: CardInstance;
  readonly mode: CardMode;
}

export interface CardsDiscardedEvent {
  readonly type: 'CARDS_DISCARDED';
  readonly seat: Seat;
  readonly cards: readonly CardInstance[];
  readonly reason: 'HAND_LIMIT' | 'TIMEOUT_HAND_LIMIT';
}

export interface TacticalConvertedEvent {
  readonly type: 'TACTICAL_CONVERTED';
  readonly seat: Seat;
  /** Public: the converted card goes to the discard pile. The replacement is in a preceding CARDS_DRAWN. */
  readonly source: CardInstance;
}

export interface TurnStartedEvent {
  readonly type: 'TURN_STARTED';
  readonly seat: Seat;
  readonly turnNumber: number;
  readonly actionPoints: number;
}

export interface TurnEndedEvent {
  readonly type: 'TURN_ENDED';
  readonly seat: Seat;
  readonly turnNumber: number;
  readonly endedBy: 'PLAYER' | 'TIMEOUT';
  readonly hadProgress: boolean;
  readonly noProgressTurnCount: number;
}

export interface DiscardRequiredEvent {
  readonly type: 'DISCARD_REQUIRED';
  readonly seat: Seat;
  readonly count: number;
}

export interface TurnTimedOutEvent {
  readonly type: 'TURN_TIMED_OUT';
  readonly seat: Seat;
  readonly turnNumber: number;
  /** true = no valid player action this turn (AFK timeout); false = ordinary turn timeout. */
  readonly afk: boolean;
}

export interface AfkCountUpdatedEvent {
  readonly type: 'AFK_COUNT_UPDATED';
  readonly seat: Seat;
  readonly consecutiveAfkTimeouts: number;
}

export interface PlayerSurrenderedEvent {
  readonly type: 'PLAYER_SURRENDERED';
  readonly seat: Seat;
}

export type GameEvent =
  | ApSpentEvent
  | UnitMovedEvent
  | UnitAttackedEvent
  | DamageResolvedEvent
  | UnitRemovedEvent
  | GameFinishedEvent
  | ShieldGrantedEvent
  | ShieldExpiredEvent
  | DeckInitializedEvent
  | DeckShuffledEvent
  | CardsDrawnEvent
  | CardPlayedEvent
  | CardsDiscardedEvent
  | TacticalConvertedEvent
  | TurnStartedEvent
  | TurnEndedEvent
  | DiscardRequiredEvent
  | TurnTimedOutEvent
  | AfkCountUpdatedEvent
  | PlayerSurrenderedEvent;

/**
 * True for events whose whole payload is private to one seat (CARDS_DRAWN).
 * NOT an information-isolation mechanism: public events still carry internal
 * fields (card instance ids) that must be filtered per viewer. Anything sent
 * to a player must go through `projectEventsForPlayer` (view/event-projection.ts).
 */
export function isPrivateEvent(e: GameEvent): boolean {
  return e.type === 'CARDS_DRAWN';
}

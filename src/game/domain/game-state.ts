import type { Position } from './position';
import type { Seat, Unit } from './unit';

export type GamePhase = 'DEPLOYMENT' | 'REVEAL' | 'BATTLE' | 'FINISHED';

/** GAME_RULES §5.2. Phase 1A only executes actions in ACTION. */
export type TurnPhase = 'TURN_START' | 'ACTION' | 'DISCARD' | 'TURN_END';

/**
 * Every reason the rules define. Phase 1A can only PRODUCE `KING_KILLED` and
 * `BASE_CAPTURED`; the others are reserved for Phase 1B/1C and are never set
 * by any code path in this phase.
 */
export type WinReason = 'KING_KILLED' | 'BASE_CAPTURED' | 'SURRENDER' | 'AFK';
export type DrawReason = 'DRAW_NO_PROGRESS' | 'DRAW_TURN_LIMIT';

export type GameResult =
  | { readonly kind: 'WIN'; readonly winner: Seat; readonly reason: WinReason }
  | { readonly kind: 'DRAW'; readonly reason: DrawReason };

/** State of the CURRENT turn (the active seat's). Single source of truth for per-turn usage. */
export interface TurnState {
  readonly activeSeat: Seat;
  /** Global player-turn counter, starting at 1 (both seats counted). */
  readonly turnNumber: number;
  readonly phase: TurnPhase;
  readonly actionPoints: number;
  /** Ids of the active seat's units that already moved this turn (sorted, unique). */
  readonly movedUnitIds: readonly string[];
  /** Ids of the active seat's units that already attacked this turn (sorted, unique). */
  readonly attackedUnitIds: readonly string[];
  /** hpOnly draw rule: true once any unit lost >= 1 real HP this turn. */
  readonly hadProgressThisTurn: boolean;
}

export interface GameState {
  readonly matchId: string;
  readonly rulesetVersion: string;
  /** +1 per successfully applied public action; unchanged by rejected actions. */
  readonly stateVersion: number;
  readonly phase: GamePhase;
  readonly turn: TurnState;
  /** The only authoritative board data: living units with their positions. */
  readonly units: readonly Unit[];
  /** Fixed bases, index = seat. Locked at deployment; never follow the king. */
  readonly bases: readonly [Position, Position];
  readonly result: GameResult | null;
}

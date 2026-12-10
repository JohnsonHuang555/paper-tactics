import type { PlayerState } from './card';
import type { Position } from './position';
import type { Seat, Unit } from './unit';

export type GamePhase = 'DEPLOYMENT' | 'REVEAL' | 'BATTLE' | 'FINISHED';

/**
 * GAME_RULES §5.2. TURN_START and TURN_END are transient steps inside a
 * single engine transition and are never persisted: a stored BATTLE state is
 * always in ACTION or DISCARD.
 */
export type TurnPhase = 'TURN_START' | 'ACTION' | 'DISCARD' | 'TURN_END';

/**
 * Every reason the rules define. For WIN results the loser is always
 * `otherSeat(winner)`: SURRENDER = the loser surrendered, AFK = the loser
 * reached the consecutive AFK-timeout limit.
 */
export type WinReason =
  | 'KING_KILLED'
  | 'BASE_CAPTURED'
  | 'SURRENDER'
  | 'AFK'
  /** Lone-king rules: experimental exp-lk-* (Phase 1D.3b); LONE_KING_TIMEOUT is formal since v1.3. Never produced under v1.2-baseline. */
  | 'ARMY_ELIMINATED'
  | 'LONE_KING_TIMEOUT';

/**
 * Phase 1D.3b experimental lone-king state (present iff the ruleset has
 * `experimental.loneKing`, or the formal `loneKing` of v1.3+). Public information.
 *   exempt   — the seat had no non-king unit when the battle started (initial
 *              King-only army): the rule never triggers for it.
 *   deadline — COUNTDOWN only: global turn number at whose TURN_END the seat
 *              loses (LONE_KING_TIMEOUT) if the game is still running; null =
 *              not counting down.
 */
export interface LoneKingState {
  readonly exempt: readonly [boolean, boolean];
  readonly deadline: readonly [number | null, number | null];
}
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
  /** Tactical Conversion used this turn (limit: ruleset.tacticalConversion.perTurn = 1). */
  readonly tacticalConversionUsed: boolean;
  /** Any successful player action this turn (AFK rule: GAME_RULES §7.3). */
  readonly hadPlayerActionThisTurn: boolean;
}

export interface GameState {
  readonly matchId: string;
  readonly rulesetVersion: string;
  /** ENGINE_RANDOM_VERSION the decks / ids were generated with (replay compatibility). */
  readonly engineRandomVersion: number;
  /** +1 per successfully applied public action; unchanged by rejected actions. */
  readonly stateVersion: number;
  readonly phase: GamePhase;
  readonly turn: TurnState;
  /** The only authoritative board data: living units with their positions. */
  readonly units: readonly Unit[];
  /** Fixed bases, index = seat. Locked at deployment; never follow the king. */
  readonly bases: readonly [Position, Position];
  /** Seat that took global turn 1. Active seat = firstSeat on odd turns, the other on even turns. */
  readonly firstSeat: Seat;
  /** Card zones, AFK counter and RNG per seat (index = seat). */
  readonly players: readonly [PlayerState, PlayerState];
  /** Consecutive completed player turns without real HP loss (hpOnly). */
  readonly noProgressTurnCount: number;
  readonly result: GameResult | null;
  /** Phase 1D.3b: only under an experimental lone-king ruleset. */
  readonly loneKing?: LoneKingState;
}

/** Turn identity used by TIMEOUT commands: a stale identity never affects a newer turn. */
export interface TurnIdentity {
  readonly matchId: string;
  readonly turnNumber: number;
  readonly seat: Seat;
}

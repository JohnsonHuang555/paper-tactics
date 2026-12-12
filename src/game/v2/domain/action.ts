import type { Position } from '../../domain/position';
import type { Seat } from '../../domain/unit';

/**
 * V2 player actions. There is NO BASIC_MOVE / BASIC_ATTACK / TACTICAL_CONVERSION /
 * SELECT_DISCARDS and no card `mode`: every battle action is a card (GAME_RULES_V2 §1).
 * `expectedStateVersion` (optional, F12): when present the action is accepted only at exactly
 * that state version (future Runtime OperationOrigin / ViewVersion support).
 */
export interface PlayCardV2 {
  readonly type: 'PLAY_CARD';
  readonly seat: Seat;
  readonly cardInstanceId: string;
  readonly params: CardParamsV2;
  readonly expectedStateVersion?: number;
}
export interface EndTurnV2 {
  readonly type: 'END_TURN';
  readonly seat: Seat;
  readonly expectedStateVersion?: number;
}
export interface SurrenderV2 {
  readonly type: 'SURRENDER';
  readonly seat: Seat;
  readonly expectedStateVersion?: number;
}
export type GameActionV2 = PlayCardV2 | EndTurnV2 | SurrenderV2;

/** Trusted system command (same identity rule as V1 TIMEOUT). */
export interface TimeoutCommandV2 {
  readonly type: 'TIMEOUT';
  readonly matchId: string;
  readonly turnNumber: number;
  readonly seat: Seat;
}

// ---- parameter schemas (CARD_CATALOG_V2 §2.1) used by the 12 core cards
export interface UnitMoveParams {
  readonly unitId: string;
  readonly destination: Position;
}
export interface UnitAttackParams {
  readonly attackerId: string;
  readonly targetId: string;
}
/** `[a1]` only as a terminal prefix (a1 kills the enemy king). */
export interface PincerParams {
  readonly attackerIds: readonly [string] | readonly [string, string];
  readonly targetId: string;
}
/** `targetId: null` only as a terminal prefix (the move captures the enemy base). */
export interface MoveThenAttackParams {
  readonly unitId: string;
  readonly destination: Position;
  readonly targetId: string | null;
}
export interface UnitTargetParams {
  readonly unitId: string;
}
export type NoParams = Readonly<Record<string, never>>;

export type CardParamsV2 =
  | UnitMoveParams
  | UnitAttackParams
  | PincerParams
  | MoveThenAttackParams
  | UnitTargetParams
  | NoParams;

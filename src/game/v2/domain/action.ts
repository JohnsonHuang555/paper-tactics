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
export interface ChooseCardV2 {
  readonly type: 'CHOOSE_CARD';
  readonly seat: Seat;
  readonly choiceId: string;
  readonly cardInstanceId: string;
  readonly expectedStateVersion?: number;
}
export type GameActionV2 = PlayCardV2 | EndTurnV2 | SurrenderV2 | ChooseCardV2;

/** Trusted system command (same identity rule as V1 TIMEOUT). */
export interface TimeoutCommandV2 {
  readonly type: 'TIMEOUT';
  readonly matchId: string;
  readonly turnNumber: number;
  readonly seat: Seat;
}

// ---- parameter schemas (CARD_CATALOG_V2 §2.1) of the V2-B core cards (reused by V2-C.1)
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

// ---- V2-C.1 schemas (CARD_CATALOG_V2 §2.1)
/** MARCH / REPOSITION (1..2), FULL_ADVANCE (1..3): distinct own units, resolved in order. */
export interface MultiMoveParams {
  readonly moves: readonly UnitMoveParams[];
}
/** FORCED_MARCH: one unit, two standard moves; `[p1]` only as a terminal prefix (p1 wins). */
export interface DoubleMoveParams {
  readonly unitId: string;
  readonly path: readonly [Position] | readonly [Position, Position];
}
/** SWAP_POSITIONS (OD-18). */
export interface SwapParams {
  readonly unitIds: readonly [string, string];
}
/** ARROW_VOLLEY (1..2), DECISIVE_BATTLE (1..3): distinct attackers, same or different targets. */
export interface MultiAttackParams {
  readonly attacks: readonly UnitAttackParams[];
}

// ---- V2-C.2 schemas (CARD_CATALOG_V2 §2.1)
/** HIT_AND_RUN: attack, then a standard move; `destination: null` only after a decapitation. */
export interface AttackThenMoveParams {
  readonly unitId: string;
  readonly targetId: string;
  readonly destination: Position | null;
}
/** CHAIN_ATTACK (OD-10): two targets (may be equal); `[t1]` only when t1's hit decapitates. */
export interface DoubleAttackParams {
  readonly unitId: string;
  readonly targetIds: readonly [string] | readonly [string, string];
}

/** REGROUP: discard one or two distinct other hand-card instances, in declared order. */
export interface DiscardsParams {
  readonly cardInstanceIds: readonly string[];
}

export interface AreaParams {
  readonly center: Position;
}
export interface LineParams {
  readonly axis: 'ROW' | 'COLUMN';
  readonly index: number;
}
export interface MultiUnitParams {
  readonly unitIds: readonly string[];
}
export type CardParamsV2 =
  | AreaParams
  | LineParams
  | MultiUnitParams
  | UnitMoveParams
  | UnitAttackParams
  | PincerParams
  | MoveThenAttackParams
  | UnitTargetParams
  | NoParams
  | MultiMoveParams
  | DoubleMoveParams
  | SwapParams
  | MultiAttackParams
  | AttackThenMoveParams
  | DoubleAttackParams
  | DiscardsParams;

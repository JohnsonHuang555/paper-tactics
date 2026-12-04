import type { CardMode } from './card';
import type { Position } from './position';
import type { Seat } from './unit';

/**
 * Public PLAYER actions. Every payload is parsed strictly: unknown keys are
 * rejected, so clients can never inject damage, bonuses, AP costs, movement
 * profiles/distances, shield values or rule overrides. All numbers come from
 * the ruleset and the card definition.
 */
export interface BasicMoveAction {
  readonly type: 'BASIC_MOVE';
  readonly seat: Seat;
  readonly unitId: string;
  readonly destination: Position;
}

export interface BasicAttackAction {
  readonly type: 'BASIC_ATTACK';
  readonly seat: Seat;
  readonly unitId: string;
  readonly targetId: string;
}

// ---- card parameters (schema chosen by the card definition + mode, see cards/card-registry.ts)
export interface MoveStep {
  readonly unitId: string;
  readonly destination: Position;
}
export interface AttackStep {
  readonly attackerId: string;
  readonly targetId: string;
}
/** ASSAULT, HEAVY_STRIKE */
export interface TargetedAttackParams {
  readonly attackerId: string;
  readonly targetId: string;
}
/** PINCER: two different attackers, same target, resolved in the given order. */
export interface PincerParams {
  readonly attackerIds: readonly [string, string];
  readonly targetId: string;
}
/** MOBILIZE, GALLOP (exclusive) and every GENERIC move mode. */
export interface UnitMoveParams {
  readonly unitId: string;
  readonly destination: Position;
}
/** MARCH / REPOSITION exclusive: 1–2 different units, resolved in order. */
export interface MultiMoveParams {
  readonly moves: readonly MoveStep[];
}
/** ARROW_VOLLEY exclusive: 1–2 different archers, resolved in order. */
export interface VolleyParams {
  readonly attacks: readonly AttackStep[];
}
/** CAVALRY_CHARGE exclusive: one declaration. `targetId` may be null only when destination is the enemy base. */
export interface ChargeParams {
  readonly unitId: string;
  readonly destination: Position;
  readonly targetId: string | null;
}
/** FORTIFY (both modes) */
export interface UnitParams {
  readonly unitId: string;
}

export type CardParams =
  | TargetedAttackParams
  | PincerParams
  | UnitMoveParams
  | MultiMoveParams
  | VolleyParams
  | ChargeParams
  | UnitParams;

export interface PlayCardAction {
  readonly type: 'PLAY_CARD';
  readonly seat: Seat;
  readonly cardInstanceId: string;
  readonly mode: CardMode;
  readonly params: CardParams;
}

export interface TacticalConversionAction {
  readonly type: 'TACTICAL_CONVERSION';
  readonly seat: Seat;
  readonly cardInstanceId: string;
}

export interface EndTurnAction {
  readonly type: 'END_TURN';
  readonly seat: Seat;
}

/** Only in the DISCARD turn phase: exactly `hand − handLimit` distinct own hand cards. */
export interface SelectDiscardsAction {
  readonly type: 'SELECT_DISCARDS';
  readonly seat: Seat;
  readonly cardInstanceIds: readonly string[];
}

export interface SurrenderAction {
  readonly type: 'SURRENDER';
  readonly seat: Seat;
}

export type GameAction =
  | BasicMoveAction
  | BasicAttackAction
  | PlayCardAction
  | TacticalConversionAction
  | EndTurnAction
  | SelectDiscardsAction
  | SurrenderAction;

/**
 * TRUSTED system command (never accepted by `applyAction`). Issued by a
 * trusted controller (server / simulator) that decided `serverTime >= deadline`.
 * The identity must match the current turn, otherwise it is stale and ignored.
 */
export interface TimeoutCommand {
  readonly type: 'TIMEOUT';
  readonly matchId: string;
  readonly turnNumber: number;
  readonly seat: Seat;
}

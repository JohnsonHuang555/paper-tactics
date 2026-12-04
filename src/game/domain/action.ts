import type { CardMode } from './card';
import type { Position } from './position';
import type { Seat, UnitType } from './unit';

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

// ---------------------------------------------------------------- Phase 1C: deployment

/** Player deployment actions (DEPLOYMENT phase only; never cost AP). */
export interface PlaceUnitAction {
  readonly type: 'PLACE_UNIT';
  readonly seat: Seat;
  /** Id, HP, shield and cost are derived by the engine; the player only picks type and cell. */
  readonly unitType: UnitType;
  readonly position: Position;
}
export interface MoveDeployedUnitAction {
  readonly type: 'MOVE_DEPLOYED_UNIT';
  readonly seat: Seat;
  readonly unitId: string;
  readonly position: Position;
}
export interface RemoveDeployedUnitAction {
  readonly type: 'REMOVE_DEPLOYED_UNIT';
  readonly seat: Seat;
  readonly unitId: string;
}
export interface ClearDeploymentAction {
  readonly type: 'CLEAR_DEPLOYMENT';
  readonly seat: Seat;
}
export interface ApplyFormationPresetAction {
  readonly type: 'APPLY_FORMATION_PRESET';
  readonly seat: Seat;
  readonly presetId: 'BALANCED' | 'DEFENSIVE' | 'CAVALRY_RUSH' | 'ARCHER_PRESSURE';
}
export interface AutoCompleteDeploymentAction {
  readonly type: 'AUTO_COMPLETE_DEPLOYMENT';
  readonly seat: Seat;
}
export interface LockDeploymentAction {
  readonly type: 'LOCK_DEPLOYMENT';
  readonly seat: Seat;
}

export type DeploymentAction =
  | PlaceUnitAction
  | MoveDeployedUnitAction
  | RemoveDeployedUnitAction
  | ClearDeploymentAction
  | ApplyFormationPresetAction
  | AutoCompleteDeploymentAction
  | LockDeploymentAction;

/** Any player action accepted by `applyMatchAction`. */
export type MatchAction = GameAction | DeploymentAction;

/** TRUSTED: the 60 s deployment deadline passed (one per match). */
export interface DeploymentTimeoutCommand {
  readonly type: 'DEPLOYMENT_TIMEOUT';
  readonly matchId: string;
  readonly phase: 'DEPLOYMENT';
}
/** TRUSTED: the 3 s reveal is over; start the battle (one per match). */
export interface RevealCompleteCommand {
  readonly type: 'REVEAL_COMPLETE';
  readonly matchId: string;
  readonly phase: 'REVEAL';
}
/** Trusted system commands accepted by `applyMatchSystemCommand`. */
export type MatchSystemCommand = DeploymentTimeoutCommand | RevealCompleteCommand | TimeoutCommand;

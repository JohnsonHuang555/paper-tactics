/**
 * Public API of the Paper Tactics core engine (Phase 1A).
 *
 * Deliberately NOT exported (internal / trusted primitives):
 *   computeDamage (arbitrary card bonus), resolveDamage (direct HP write),
 *   grantShield (direct shield write), planMovement (arbitrary profile),
 *   testing/fixtures (state construction, turn reset).
 * tests/game/engine/public-api.test.ts locks this list.
 */

// Domain types
export type { GameAction, BasicAttackAction, BasicMoveAction } from './domain/action';
export type { GameError, GameErrorCode } from './domain/error';
export type { GameEvent } from './domain/event';
export type {
  DrawReason,
  GamePhase,
  GameResult,
  GameState,
  TurnPhase,
  TurnState,
  WinReason,
} from './domain/game-state';
export type { Position } from './domain/position';
export type { ActionResult } from './domain/result';
export type { Seat, Unit, UnitType } from './domain/unit';
export { comparePositions } from './domain/position';

// Ruleset
export type { AttackProfile, CardId, MovementProfile, Ruleset, UnitDefinition } from './config';
export { DEFAULT_RULESET, V1_2_BASELINE } from './config';

// Board
export {
  getDiagonalNeighbors,
  getEightDirectionNeighbors,
  getOrthogonalNeighbors,
  isInsideBoard,
  isSamePosition,
} from './board/coordinates';
export { chebyshevDistance, manhattanDistance } from './board/distance';
export { getUnitAt, getUnitById, isOccupied } from './board/occupancy';
export { getStraightLinePath } from './board/path';

// Movement (queries only)
export type { MoveMode } from './movement/movement-profile';
export { resolveMovementProfile } from './movement/movement-profile';
export type { MovementPathResult } from './movement/legal-moves';
export { getLegalMoves, getMovementPath, validateMovementPath } from './movement/legal-moves';
export {
  getFirstZoneOfControlStop,
  getZoneOfControlCells,
  isInEnemyZoneOfControl,
} from './movement/zone-of-control';

// Combat (queries + preview only)
export {
  getAttackProfile,
  getLegalAttackTargets,
  getThreatenedCells,
  isTargetInAttackRange,
} from './combat/attack';
export type { DamageResult } from './combat/damage';
export { calculateDamage, getCounterBonus } from './combat/damage';

// Engine
export { applyAction } from './engine/apply-action';
export { getExecutableAttackTargets, getExecutableMoves } from './engine/executable-actions';
export { parseAction, validateAction } from './engine/validate-action';
export type { ValidationResult } from './engine/validate-action';
export { resolveVictory } from './engine/victory-resolver';
export { validateGameState } from './engine/state-validation';

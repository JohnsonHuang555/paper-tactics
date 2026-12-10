/**
 * Public API of the Paper Tactics core engine (Phase 1A + 1B).
 *
 * Deliberately NOT exported (internal / trusted primitives):
 *   computeDamage (arbitrary card bonus), resolveDamage (direct HP write),
 *   grantShield (direct shield write), planMovement (arbitrary profile),
 *   atomic effects (move/attack/shield without AP), deck operations
 *   (arbitrary draw / hand replacement / reshuffle), startTurn / completeTurn
 *   (arbitrary turn reset, AP refill), PRNG primitives (arbitrary RNG results),
 *   testing/fixtures (state construction, turn reset).
 * Trusted-only (server / simulator, never reachable from player input):
 *   createBattle (holds the secret seed), applyTimeout (deadline decided by the server).
 * tests/game/engine/public-api.test.ts locks this list.
 */

// Domain types
export type {
  AttackStep,
  BasicAttackAction,
  BasicMoveAction,
  CardParams,
  ChargeParams,
  EndTurnAction,
  GameAction,
  MoveStep,
  MultiMoveParams,
  PincerParams,
  PlayCardAction,
  SelectDiscardsAction,
  SurrenderAction,
  TacticalConversionAction,
  TargetedAttackParams,
  TimeoutCommand,
  UnitMoveParams,
  UnitParams,
  VolleyParams,
} from './domain/action';
export type { CardInstance, CardMode, PlayerState } from './domain/card';
export type { GameError, GameErrorCode } from './domain/error';
export type { GameEvent } from './domain/event';
export { isPrivateEvent } from './domain/event';
export type { PlayerEvent, ViewerSeat } from './view/event-projection';
export { projectEventsForPlayer } from './view/event-projection';
export type {
  DrawReason,
  GamePhase,
  GameResult,
  GameState,
  TurnIdentity,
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
export {
  DEFAULT_RULESET,
  FORMAL_RULESETS,
  getFormalRuleset,
  getPlaytestRuleset,
  getShippedRuleset,
  PLAYTEST_RULESETS,
  V1_2_BASELINE,
  V1_3,
  V1_4_PLAYTEST,
} from './config';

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

// Cards (queries only)
export type { CardChoice, CardPlayOption } from './cards/legal-card-actions';
export {
  getAvailableCardModes,
  getLegalCardDestinations,
  getLegalCardTargets,
  getNextCardChoices,
  getPlayableCards,
} from './cards/legal-card-actions';
export { validateCardAction } from './engine/validate-action';

// Engine
export type { BattleResult, BattleSetup } from './engine/apply-action';
export { applyAction, applyTimeout, createBattle } from './engine/apply-action';
export { getExecutableAttackTargets, getExecutableMoves } from './engine/executable-actions';
export { parseAction, validateAction } from './engine/validate-action';
export type { ValidationResult } from './engine/validate-action';
export { resolveVictory } from './engine/victory-resolver';
export { validateGameState } from './engine/state-validation';

// Phase 1C — match lifecycle (deployment → reveal → battle → finished)
export type {
  ApplyFormationPresetAction,
  AutoCompleteDeploymentAction,
  ClearDeploymentAction,
  DeploymentAction,
  DeploymentTimeoutCommand,
  LockDeploymentAction,
  MatchAction,
  MatchSystemCommand,
  MoveDeployedUnitAction,
  PlaceUnitAction,
  RemoveDeployedUnitAction,
  RevealCompleteCommand,
} from './domain/action';
export type {
  BattleMatchState,
  DeploymentMatchState,
  MatchPhase,
  MatchState,
  RevealMatchState,
  SeatDeployment,
} from './domain/match';
export { getMatchStateVersion } from './domain/match';
export type { DeploymentEvent, MatchEvent } from './domain/match-event';
export type { CreateMatchInput, MatchResult } from './match/match-engine';
export { applyMatchAction, applyMatchSystemCommand, createMatch } from './match/match-engine';
export { validateMatchState } from './match/match-validation';

// Phase 1C — army builder / deployment (pure queries)
export type { ArmyComposition } from './deployment/army';
export {
  enumerateLegalArmies,
  validateCompleteDeployment,
  validatePartialDeployment,
} from './deployment/army';
export type { FormationPresetId } from './deployment/presets';
export { FORMATION_PRESET_IDS, FORMATION_PRESETS } from './deployment/presets';

// Phase 1C — player projection (the only data a player may receive)
export type {
  BattleView,
  DeploymentView,
  OwnCardsView,
  OwnDeploymentView,
  PlayerView,
  RevealView,
  SeatCardsPublicView,
  UnitCounts,
  ViewUnit,
} from './view/player-view';
export { projectPlayerState } from './view/player-view';
// Phase 1E.1 — lone-king countdown display contract (public data only)
export type {
  LoneKingCountdown,
  LoneKingCountdownSource,
  LoneKingCountdownStatus,
} from './view/lone-king-countdown';
export { getLoneKingCountdowns } from './view/lone-king-countdown';

// Phase 1C — AI information boundary (trusted host only)
export type { AgentContext, AgentContextResult } from './ai/agent-context';
export { createAgentContext } from './ai/agent-context';

// ---- Phase 1D.1: AI strategy engine (information-safe; decisions from AgentContext only)
export type { AgentRandomState } from './ai/agent-random';
export { createAgentRandomState } from './ai/agent-random';
export type {
  CardPreference,
  DeploymentPolicy,
  EvaluationModel,
  EvaluationWeights,
  SearchBudget,
  StrategyConfig,
  StrategyId,
} from './ai/ai-config';
export {
  AI_POLICY_VERSION,
  createStrategyConfig,
  STRATEGY_IDS,
  validateStrategyConfigForRules,
} from './ai/ai-config';
export type {
  CandidateTrace,
  DecisionDiagnostics,
  EndTurnReason,
} from './ai/diagnostics/decision-trace';
export type { BudgetExhaustionReason, SearchWorkMetrics } from './ai/search/search-work';
export type { EvaluationBreakdown, ThreatClass } from './ai/evaluation/board-evaluation';
export type {
  AgentDecisionFailure,
  AgentDecisionInput,
  AgentDecisionResult,
  AgentStrategy,
} from './ai/strategy';
export { chooseAgentAction, createStrategy, getStrategyConfig } from './ai/strategy';

// Phase 1C — replay (INTERNAL authoritative data: contains the seed and secrets)
export type {
  ReplayEntry,
  ReplayError,
  ReplayFinal,
  ReplayLimits,
  ReplayRecord,
  ReplayResult,
  ReplaySession,
} from './replay/replay';
export {
  DEFAULT_REPLAY_LIMITS,
  ENGINE_VERSION,
  REPLAY_SCHEMA_VERSION,
  parseReplay,
  recordStep,
  replayGame,
  serializeReplay,
  startReplay,
} from './replay/replay';

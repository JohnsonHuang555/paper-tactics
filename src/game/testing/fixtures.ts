/**
 * TEST-ONLY helpers. Not exported from `src/game/index.ts`.
 *
 * Phase 1A has no deployment or turn lifecycle, so tests construct BATTLE
 * states directly. `nextOwnTurnForTesting` simulates "the opponent passed"
 * by resetting the per-turn record; it is NOT a game rule and must never be
 * exposed to players (Phase 1B implements the real TURN_START/TURN_END).
 */
import { deepFreeze, type Ruleset } from '../config/ruleset';
import { V1_2_BASELINE } from '../config/v1.2-baseline';
import type { GameState, TurnState } from '../domain/game-state';
import type { Position } from '../domain/position';
import type { Seat, Unit, UnitType } from '../domain/unit';
import { validateGameState } from '../engine/state-validation';

export interface UnitSpec {
  readonly id: string;
  readonly owner: Seat;
  readonly type: UnitType;
  readonly x: number;
  readonly y: number;
  readonly hp?: number;
  readonly shield?: number;
}

export interface BattleSpec {
  readonly units: readonly UnitSpec[];
  readonly bases?: readonly [Position, Position];
  readonly activeSeat?: Seat;
  readonly turnNumber?: number;
  readonly actionPoints?: number;
  readonly movedUnitIds?: readonly string[];
  readonly attackedUnitIds?: readonly string[];
  readonly rules?: Ruleset;
  readonly validate?: boolean;
}

export function makeUnit(spec: UnitSpec, rules: Ruleset = V1_2_BASELINE): Unit {
  const maxHp = rules.units[spec.type].hp;
  return {
    id: spec.id,
    owner: spec.owner,
    type: spec.type,
    position: { x: spec.x, y: spec.y },
    hp: spec.hp ?? maxHp,
    maxHp,
    shield: spec.shield ?? 0,
  };
}

/** Bases default to each seat's king position. Throws if the result violates invariants (unless validate:false). */
export function createBattleState(spec: BattleSpec): GameState {
  const rules = spec.rules ?? V1_2_BASELINE;
  const units = spec.units.map((u) => makeUnit(u, rules));
  const kingPos = (seat: Seat): Position => {
    const k = spec.units.find((u) => u.owner === seat && u.type === 'KING');
    return k ? { x: k.x, y: k.y } : { x: 3, y: rules.deployment.kingRow[seat] };
  };
  const activeSeat = spec.activeSeat ?? 0;
  const turnNumber = spec.turnNumber ?? 2;
  const turn: TurnState = {
    activeSeat,
    turnNumber,
    phase: 'ACTION',
    actionPoints:
      spec.actionPoints ??
      (turnNumber === 1 ? rules.turn.firstTurnActionPoints : rules.turn.actionPoints),
    movedUnitIds: [...(spec.movedUnitIds ?? [])].sort(),
    attackedUnitIds: [...(spec.attackedUnitIds ?? [])].sort(),
    hadProgressThisTurn: false,
  };
  const state: GameState = {
    matchId: 'test-match',
    rulesetVersion: rules.version,
    stateVersion: 0,
    phase: 'BATTLE',
    turn,
    units,
    bases: spec.bases ?? [kingPos(0), kingPos(1)],
    result: null,
  };
  if (spec.validate !== false) {
    const issues = validateGameState(state, rules);
    if (issues.length > 0) throw new Error(`invalid fixture: ${issues.join('; ')}`);
  }
  return deepFreeze(state);
}

/** TEST-ONLY: same seat acts again after an assumed passive opponent turn. */
export function nextOwnTurnForTesting(state: GameState, rules: Ruleset = V1_2_BASELINE): GameState {
  return deepFreeze({
    ...state,
    turn: {
      ...state.turn,
      turnNumber: state.turn.turnNumber + 2,
      actionPoints: rules.turn.actionPoints,
      movedUnitIds: [],
      attackedUnitIds: [],
      hadProgressThisTurn: false,
    },
  });
}

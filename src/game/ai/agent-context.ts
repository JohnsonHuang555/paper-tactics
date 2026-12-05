import { legalCardPlaysInContext } from '../cards/legal-card-actions';
import { checkTacticalConversionInContext } from '../cards/tactical-conversion';
import type { Ruleset } from '../config/ruleset';
import type { GameAction, MatchAction } from '../domain/action';
import type { GameState } from '../domain/game-state';
import { gameError, type GameError } from '../domain/error';
import {
  getMatchStateVersion,
  type BattleMatchState,
  type DeploymentMatchState,
  type MatchState,
} from '../domain/match';
import { UNIT_TYPES, type Seat } from '../domain/unit';
import { deploymentCells } from '../deployment/geometry';
import { FORMATION_PRESET_IDS } from '../deployment/presets';
import { checkTurnContext } from '../engine/eligibility';
import {
  executableAttackTargetsInContext,
  executableMovesInContext,
} from '../engine/executable-actions';
import {
  checkAutoComplete,
  checkLock,
  checkMove,
  checkPlacement,
  checkPreset,
} from '../match/deployment-actions';
import { validateMatchState } from '../match/match-validation';
import { projectPlayerState, type PlayerView } from '../view/player-view';

/**
 * AI hidden-information boundary + legal-action host (Phase 1C / 1C.1).
 *
 * Three layers (AI_INTEGRATION_SPEC.md §3):
 *  1. Query context (TRUSTED HOST, internal): the seat is checked, the whole
 *     MatchState (structure + invariants) is validated EXACTLY ONCE, and the
 *     version must still be incrementable.
 *  2. Legal-action enumeration: per phase, using the SAME eligibility checks
 *     as the real resolvers (deployment `check*`, battle `checkTurnContext`,
 *     executable move / attack queries, card transaction dry-runs, conversion
 *     check) — never a full `applyMatchAction` transaction, never a second
 *     full-state validation, nothing created (no unit id, no RNG, no events).
 *  3. Agent-facing context: `{seat, observation, legalActions}` only — plain
 *     data, no MatchState / GameState / seed / RNG / hidden cards / closures.
 *
 * Contract (tested against the Phase 1C oracle = candidates filtered by the
 * real `applyMatchAction`): sound (every action is accepted), complete for
 * the listed families, deterministic order, no mutation.
 */
export interface AgentContext {
  readonly seat: Seat;
  readonly observation: PlayerView;
  readonly legalActions: readonly MatchAction[];
}

export type AgentContextResult =
  | { readonly ok: true; readonly context: AgentContext }
  | { readonly ok: false; readonly error: GameError };

function deploymentActions(state: DeploymentMatchState, rules: Ruleset, seat: Seat): MatchAction[] {
  const d = state.deployments[seat];
  if (d.locked) return [];
  const out: MatchAction[] = [];
  if (checkLock(rules, seat, d) === null) out.push({ type: 'LOCK_DEPLOYMENT', seat });
  if (!('code' in checkAutoComplete(rules, seat, d))) {
    out.push({ type: 'AUTO_COMPLETE_DEPLOYMENT', seat });
  }
  out.push({ type: 'CLEAR_DEPLOYMENT', seat });
  for (const presetId of FORMATION_PRESET_IDS) {
    if (checkPreset(rules, seat, d, presetId) === null) {
      out.push({ type: 'APPLY_FORMATION_PRESET', seat, presetId });
    }
  }
  const cells = deploymentCells(rules, seat);
  for (const unitType of UNIT_TYPES) {
    for (const position of cells) {
      if (checkPlacement(rules, seat, d, unitType, position) === null) {
        out.push({ type: 'PLACE_UNIT', seat, unitType, position });
      }
    }
  }
  for (const u of d.units) {
    out.push({ type: 'REMOVE_DEPLOYED_UNIT', seat, unitId: u.id });
    for (const position of cells) {
      if (!('code' in checkMove(rules, seat, d, u.id, position))) {
        out.push({ type: 'MOVE_DEPLOYED_UNIT', seat, unitId: u.id, position });
      }
    }
  }
  return out;
}

function battleActions(state: BattleMatchState, rules: Ruleset, seat: Seat): MatchAction[] {
  if (state.kind !== 'BATTLE') return [];
  return enumerateBattleActions(state.battle, rules, seat);
}

/**
 * INTERNAL (trusted query host / AI search sandbox): the legal battle actions
 * of `seat` in a GameState that was ALREADY validated once (or was produced
 * from a validated state by the engine). Never exported publicly.
 */
export function enumerateBattleActions(b: GameState, rules: Ruleset, seat: Seat): GameAction[] {
  if (b.phase !== 'BATTLE' || b.result !== null) return [];
  // Surrender: either seat, any time in BATTLE (Q19).
  const out: GameAction[] = [{ type: 'SURRENDER', seat }];
  const hand = b.players[seat].hand;
  if (checkTurnContext(b, seat, 'DISCARD') === null) {
    const k = hand.length - rules.turn.handLimit;
    for (const ids of combinations(
      hand.map((c) => c.id),
      k,
    )) {
      out.push({ type: 'SELECT_DISCARDS', seat, cardInstanceIds: ids });
    }
    return out;
  }
  if (checkTurnContext(b, seat, 'ACTION') !== null) return out;
  out.push({ type: 'END_TURN', seat });
  for (const u of b.units.filter((x) => x.owner === seat)) {
    for (const destination of executableMovesInContext(b, rules, seat, u.id)) {
      out.push({ type: 'BASIC_MOVE', seat, unitId: u.id, destination });
    }
    for (const t of executableAttackTargetsInContext(b, rules, seat, u.id)) {
      out.push({ type: 'BASIC_ATTACK', seat, unitId: u.id, targetId: t.id });
    }
  }
  for (const c of hand) {
    for (const mode of ['EXCLUSIVE', 'GENERIC'] as const) {
      out.push(...legalCardPlaysInContext(b, rules, seat, c.id, mode));
    }
    const conv = checkTacticalConversionInContext(b, rules, {
      type: 'TACTICAL_CONVERSION',
      seat,
      cardInstanceId: c.id,
    });
    if (!('code' in conv)) out.push({ type: 'TACTICAL_CONVERSION', seat, cardInstanceId: c.id });
  }
  return out;
}

/** k-combinations in lexicographic index order (hand order). */
function combinations<T>(items: readonly T[], k: number): T[][] {
  if (k <= 0) return [[]];
  const out: T[][] = [];
  const rec = (start: number, acc: T[]) => {
    if (acc.length === k) {
      out.push([...acc]);
      return;
    }
    for (let i = start; i < items.length; i += 1) rec(i + 1, [...acc, items[i] as T]);
  };
  rec(0, []);
  return out;
}

/**
 * TRUSTED HOST ONLY: build the information-safe decision context of `seat`.
 * Errors: INVALID_SEAT (seat is not 0 / 1 — nothing private is returned),
 * INVALID_STATE (the match state is malformed or violates invariants).
 * A valid state whose version can no longer grow yields no legal action.
 */
export function createAgentContext(
  state: MatchState,
  rules: Ruleset,
  seat: Seat,
): AgentContextResult {
  const s: unknown = seat;
  if (s !== 0 && s !== 1) {
    return { ok: false, error: gameError('INVALID_SEAT', 'agent seat must be 0 or 1') };
  }
  if (validateMatchState(state, rules).length > 0) {
    return { ok: false, error: gameError('INVALID_STATE', 'match state violates invariants') };
  }
  let legalActions: MatchAction[] = [];
  if (getMatchStateVersion(state) < Number.MAX_SAFE_INTEGER) {
    switch (state.kind) {
      case 'DEPLOYMENT':
        legalActions = deploymentActions(state, rules, seat);
        break;
      case 'BATTLE':
      case 'FINISHED':
        legalActions = battleActions(state, rules, seat);
        break;
      case 'REVEAL':
        break;
      default: {
        const unreachable: never = state;
        return unreachable;
      }
    }
  }
  return {
    ok: true,
    context: { seat, observation: projectPlayerState(state, rules, seat), legalActions },
  };
}

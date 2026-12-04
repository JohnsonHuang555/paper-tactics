import { deepFreeze, type Ruleset } from '../config/ruleset';
import type { DeploymentTimeoutCommand, RevealCompleteCommand } from '../domain/action';
import { gameError, type GameError } from '../domain/error';
import {
  getMatchStateVersion,
  type BattleMatchState,
  type DeploymentMatchState,
  type MatchState,
  type RevealMatchState,
  type SeatDeployment,
} from '../domain/match';
import type { MatchEvent } from '../domain/match-event';
import type { Position } from '../domain/position';
import { SEATS, type Seat, type Unit } from '../domain/unit';
import { applyAction, applyTimeout, createBattleAtVersion } from '../engine/apply-action';
import { ENGINE_RANDOM_VERSION, deriveFirstSeat, isValidRngState } from '../random/prng';
import { autoCompleteSeat, resolveDeploymentAction } from './deployment-actions';
import { validateMatchState } from './match-validation';
import { isDeploymentAction, parseMatchAction, parseMatchSystemCommand } from './parse-match-input';

/**
 * Match lifecycle driver (Phase 1C). Pure and deterministic: no clock, no
 * timers, no Math.random. Real deadlines (60 s deployment, 3 s reveal, 30 s
 * turns) are enforced by a trusted controller that submits system commands.
 *
 * Every successful player action or system command increments the match
 * version exactly once (also when one LOCK triggers the reveal, or one
 * timeout completes both seats); a rejected one returns the SAME state object,
 * no events, and consumes nothing (no unit id, no revision, no RNG).
 */
export type MatchResult =
  | { readonly ok: true; readonly state: MatchState; readonly events: readonly MatchEvent[] }
  | {
      readonly ok: false;
      readonly error: GameError;
      readonly state: MatchState;
      readonly events: readonly [];
    };

export interface CreateMatchInput {
  readonly matchId: string;
  /** uint32 seed. SECRET: never sent to players (Phase 5: CSPRNG, see TECHNICAL_SPEC §9.1). */
  readonly seed: number;
}

const reject = (state: MatchState, error: GameError): MatchResult => ({
  ok: false,
  error,
  state,
  events: [],
});
const freezeCopy = <T>(v: T): T => deepFreeze(JSON.parse(JSON.stringify(v)) as T);

function commit(state: MatchState, events: readonly MatchEvent[]): MatchResult {
  return { ok: true, state: freezeCopy(state), events: freezeCopy(events) };
}

const EMPTY_SEAT: SeatDeployment = { units: [], locked: false, unitIdCounter: 0, revision: 0 };

/** Start a match in DEPLOYMENT (version 0, empty formations, no bases / first seat / decks). */
export function createMatch(
  rules: Ruleset,
  input: CreateMatchInput,
):
  | {
      readonly ok: true;
      readonly state: DeploymentMatchState;
      readonly events: readonly MatchEvent[];
    }
  | { readonly ok: false; readonly error: GameError } {
  if (typeof input.matchId !== 'string' || input.matchId.length === 0) {
    return { ok: false, error: gameError('INVALID_SETUP', 'matchId must be a non-empty string') };
  }
  if (!isValidRngState(input.seed)) {
    return { ok: false, error: gameError('INVALID_SETUP', 'seed must be a uint32') };
  }
  const state: DeploymentMatchState = {
    kind: 'DEPLOYMENT',
    matchId: input.matchId,
    rulesetVersion: rules.version,
    engineRandomVersion: ENGINE_RANDOM_VERSION,
    seed: input.seed,
    stateVersion: 0,
    deployments: [EMPTY_SEAT, EMPTY_SEAT],
  };
  return {
    ok: true,
    state: freezeCopy(state),
    events: freezeCopy<MatchEvent[]>([
      { type: 'MATCH_CREATED', matchId: input.matchId, rulesetVersion: rules.version },
      { type: 'DEPLOYMENT_STARTED', durationSeconds: rules.deployment.durationSeconds },
    ]),
  };
}

/** Shared prefix of every state-changing input. */
function checkMatchIntegrity(state: MatchState, rules: Ruleset): GameError | null {
  if (validateMatchState(state, rules).length > 0) {
    return gameError('INVALID_STATE', 'match state violates invariants');
  }
  if (getMatchStateVersion(state) >= Number.MAX_SAFE_INTEGER) {
    return gameError('STATE_VERSION_OVERFLOW', 'stateVersion cannot be incremented safely');
  }
  return null;
}

/**
 * DEPLOYMENT → REVEAL in the SAME transition that locked the second seat:
 * both formations become public at once, the bases are fixed at the kings'
 * cells, and the first seat is drawn from its own seed stream.
 */
function reveal(
  state: DeploymentMatchState,
  deployments: readonly [SeatDeployment, SeatDeployment],
  stateVersion: number,
): { readonly state: RevealMatchState; readonly events: MatchEvent[] } {
  const units: Unit[] = [...deployments[0].units, ...deployments[1].units];
  const kingAt = (seat: Seat): Position => {
    const k = deployments[seat].units.find((u) => u.type === 'KING');
    if (k === undefined) throw new RangeError('locked deployment without a king'); // validated before
    return { x: k.position.x, y: k.position.y };
  };
  const bases: readonly [Position, Position] = [kingAt(0), kingAt(1)];
  const firstSeat = deriveFirstSeat(state.seed);
  return {
    state: {
      kind: 'REVEAL',
      matchId: state.matchId,
      rulesetVersion: state.rulesetVersion,
      engineRandomVersion: state.engineRandomVersion,
      seed: state.seed,
      stateVersion,
      units,
      bases,
      firstSeat,
      revealVersion: stateVersion,
    },
    events: [
      { type: 'FORMATIONS_REVEALED', units },
      { type: 'BASES_INITIALIZED', bases },
      { type: 'FIRST_SEAT_SELECTED', firstSeat },
    ],
  };
}

function afterDeploymentChange(
  state: DeploymentMatchState,
  deployments: readonly [SeatDeployment, SeatDeployment],
  events: MatchEvent[],
): MatchResult {
  const stateVersion = state.stateVersion + 1;
  if (deployments[0].locked && deployments[1].locked) {
    const r = reveal(state, deployments, stateVersion);
    return commit(r.state, [...events, ...r.events]);
  }
  return commit({ ...state, stateVersion, deployments }, events);
}

/** The only way for a PLAYER to change a match (deployment edits and battle actions). */
export function applyMatchAction(state: MatchState, rules: Ruleset, input: unknown): MatchResult {
  const action = parseMatchAction(input);
  if ('code' in action) return reject(state, action);
  const integrity = checkMatchIntegrity(state, rules);
  if (integrity !== null) return reject(state, integrity);
  if (isDeploymentAction(action)) {
    if (state.kind === 'FINISHED')
      return reject(state, gameError('GAME_FINISHED', 'the game is over'));
    if (state.kind !== 'DEPLOYMENT') {
      return reject(
        state,
        gameError('INVALID_PHASE', `deployment actions are not allowed in ${state.kind}`),
      );
    }
    const r = resolveDeploymentAction(state, rules, action);
    if (!r.ok) return reject(state, r.error);
    const deployments: [SeatDeployment, SeatDeployment] =
      action.seat === 0
        ? [r.deployment, state.deployments[1]]
        : [state.deployments[0], r.deployment];
    return afterDeploymentChange(state, deployments, [...r.events]);
  }
  if (state.kind === 'DEPLOYMENT' || state.kind === 'REVEAL') {
    return reject(
      state,
      gameError('INVALID_PHASE', `battle actions are not allowed in ${state.kind}`),
    );
  }
  const r = applyAction(state.battle, rules, action);
  if (!r.ok) return reject(state, r.error);
  return wrapBattle(state, r.state, r.events);
}

function wrapBattle(
  state: BattleMatchState,
  battle: BattleMatchState['battle'],
  events: readonly MatchEvent[],
): MatchResult {
  const next: BattleMatchState = {
    kind: battle.phase === 'FINISHED' ? 'FINISHED' : 'BATTLE',
    matchId: state.matchId,
    rulesetVersion: state.rulesetVersion,
    engineRandomVersion: state.engineRandomVersion,
    seed: state.seed,
    revealVersion: state.revealVersion,
    battle,
  };
  return { ok: true, state: deepFreeze(next), events };
}

function deploymentTimeout(
  state: MatchState,
  rules: Ruleset,
  cmd: DeploymentTimeoutCommand,
): MatchResult {
  if (state.kind !== 'DEPLOYMENT' || cmd.matchId !== state.matchId) {
    return reject(
      state,
      gameError('STALE_COMMAND', 'deployment timeout does not match the current phase'),
    );
  }
  const events: MatchEvent[] = [{ type: 'DEPLOYMENT_TIMED_OUT' }];
  const next: SeatDeployment[] = [];
  // Each seat is completed ONLY from its own formation (seat 0's result is never an input for seat 1).
  for (const seat of SEATS) {
    const d = state.deployments[seat];
    if (d.locked) {
      next.push(d); // already locked: kept exactly as it is
      continue;
    }
    const r = autoCompleteSeat(rules, state.seed, seat, d, 'TIMEOUT');
    if ('code' in r) return reject(state, r);
    next.push({ units: r.units, locked: true, unitIdCounter: r.counter, revision: d.revision + 1 });
    events.push(r.event, { type: 'DEPLOYMENT_LOCKED', seat });
  }
  return afterDeploymentChange(
    state,
    [next[0] as SeatDeployment, next[1] as SeatDeployment],
    events,
  );
}

function revealComplete(
  state: MatchState,
  rules: Ruleset,
  cmd: RevealCompleteCommand,
): MatchResult {
  if (state.kind !== 'REVEAL' || cmd.matchId !== state.matchId) {
    return reject(
      state,
      gameError('STALE_COMMAND', 'reveal completion does not match the current phase'),
    );
  }
  const b = createBattleAtVersion(
    rules,
    {
      matchId: state.matchId,
      seed: state.seed,
      firstSeat: state.firstSeat,
      units: state.units,
      bases: state.bases,
    },
    state.stateVersion + 1,
  );
  if (!b.ok) return reject(state, b.error);
  const next: BattleMatchState = {
    kind: 'BATTLE',
    matchId: state.matchId,
    rulesetVersion: state.rulesetVersion,
    engineRandomVersion: state.engineRandomVersion,
    seed: state.seed,
    revealVersion: state.revealVersion,
    battle: b.state,
  };
  return {
    ok: true,
    state: deepFreeze(next),
    events: deepFreeze<MatchEvent[]>([
      { type: 'BATTLE_STARTED', firstSeat: state.firstSeat },
      ...b.events,
    ]),
  };
}

/**
 * TRUSTED system commands (controller / server / simulator only; players can
 * never submit them through applyMatchAction):
 *   DEPLOYMENT_TIMEOUT {matchId, phase:'DEPLOYMENT'} — auto-complete + lock every unlocked seat, reveal
 *   REVEAL_COMPLETE    {matchId, phase:'REVEAL'}     — start the battle (exactly once)
 *   TIMEOUT            {matchId, turnNumber, seat}   — Phase 1B turn timeout
 * A command whose identity does not match the current phase / match / turn is
 * STALE_COMMAND (or STALE_TIMEOUT) and changes nothing — duplicates included.
 */
export function applyMatchSystemCommand(
  state: MatchState,
  rules: Ruleset,
  input: unknown,
): MatchResult {
  const cmd = parseMatchSystemCommand(input);
  if ('code' in cmd) return reject(state, cmd);
  const integrity = checkMatchIntegrity(state, rules);
  if (integrity !== null) return reject(state, integrity);
  switch (cmd.type) {
    case 'DEPLOYMENT_TIMEOUT':
      return deploymentTimeout(state, rules, cmd);
    case 'REVEAL_COMPLETE':
      return revealComplete(state, rules, cmd);
    case 'TIMEOUT': {
      if (state.kind === 'DEPLOYMENT' || state.kind === 'REVEAL' || cmd.matchId !== state.matchId) {
        return reject(
          state,
          gameError('STALE_COMMAND', 'turn timeout does not match the current phase'),
        );
      }
      const r = applyTimeout(state.battle, rules, cmd);
      if (!r.ok) return reject(state, r.error);
      return wrapBattle(state, r.state, r.events);
    }
    default: {
      const unreachable: never = cmd;
      return unreachable;
    }
  }
}

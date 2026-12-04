/** Phase 1C.1 match fixtures for the agent-context / validation tests (TEST-ONLY). */
import { deepFreeze } from '../../../src/game/config/ruleset';
import type { GameState } from '../../../src/game/domain/game-state';
import type {
  BattleMatchState,
  DeploymentMatchState,
  MatchState,
} from '../../../src/game/domain/match';
import type { Seat } from '../../../src/game/domain/unit';
import { validateMatchState } from '../../../src/game/match/match-validation';
import { deriveFirstSeat } from '../../../src/game/random/prng';
import { RULES } from '../helpers';
import {
  MATCH_ID,
  REVEAL_COMPLETE,
  act,
  lock,
  newMatch,
  preset,
  run,
  sys,
} from '../match/match-helpers';

export const PRESETS = ['BALANCED', 'DEFENSIVE', 'CAVALRY_RUSH', 'ARCHER_PRESSURE'] as const;

/** A seed whose derived first seat is `seat` (deterministic search). */
export function seedWithFirstSeat(seat: Seat, from = 1000): number {
  let s = from;
  while (deriveFirstSeat(s) !== seat) s += 1;
  return s;
}

/** Wrap a hand-built battle `GameState` into a valid BATTLE / FINISHED MatchState. */
export function wrapBattle(g: GameState, stateVersion = 12, revealVersion = 3): BattleMatchState {
  const m: BattleMatchState = {
    kind: g.phase === 'FINISHED' ? 'FINISHED' : 'BATTLE',
    matchId: MATCH_ID,
    rulesetVersion: g.rulesetVersion,
    engineRandomVersion: g.engineRandomVersion,
    seed: seedWithFirstSeat(g.firstSeat),
    revealVersion,
    battle: { ...g, matchId: MATCH_ID, stateVersion },
  };
  const issues = validateMatchState(m, RULES);
  if (issues.length > 0) throw new Error(`invalid wrapped battle: ${issues.join('; ')}`);
  return deepFreeze(m);
}

/** A real match: both seats apply a preset and lock → REVEAL → BATTLE. */
export function realBattle(seed = 20261205, p0: string = 'BALANCED', p1: string = 'DEFENSIVE') {
  const m = newMatch(seed);
  const revealed = run(m.state, [preset(0, p0), preset(1, p1), lock(0), lock(1)]).state;
  return sys(revealed, REVEAL_COMPLETE()).state;
}

/** A real REVEAL state. */
export function realReveal(seed = 20261205) {
  const m = newMatch(seed);
  return run(m.state, [preset(0, 'BALANCED'), preset(1, 'DEFENSIVE'), lock(0), lock(1)]).state;
}

/** Override a DEPLOYMENT seat while keeping r0 + r1 = stateVersion. */
export function withDeployment(
  state: MatchState,
  seat: Seat,
  patch: Partial<DeploymentMatchState['deployments'][0]>,
): DeploymentMatchState {
  if (state.kind !== 'DEPLOYMENT') throw new Error('not DEPLOYMENT');
  const deployments = state.deployments.map((d, i) => (i === seat ? { ...d, ...patch } : d)) as [
    DeploymentMatchState['deployments'][0],
    DeploymentMatchState['deployments'][1],
  ];
  return deepFreeze({
    ...state,
    deployments,
    stateVersion: deployments[0].revision + deployments[1].revision,
  });
}

export { act };

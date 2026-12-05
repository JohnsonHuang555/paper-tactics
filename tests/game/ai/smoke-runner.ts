/**
 * TEST-ONLY minimal headless smoke runner (Phase 1D.1). It is NOT the Phase
 * 1D.2 simulator: no batching, no workers, no statistics framework. The host
 * loop is the trusted one: authoritative state → createAgentContext →
 * chooseAgentAction → applyMatchAction. A safety cap on operations marks
 * ENGINE_OR_AGENT_FAILURE (never a draw).
 */
import {
  applyMatchAction,
  applyMatchSystemCommand,
  createAgentContext,
  createMatch,
  validateMatchState,
  type MatchState,
} from '../../../src/game';
import { createAgentRandomState, type AgentRandomState } from '../../../src/game/ai/agent-random';
import type { StrategyConfig } from '../../../src/game/ai/ai-config';
import { exactActionKey } from '../../../src/game/ai/canonical-action';
import { chooseAgentAction } from '../../../src/game/ai/strategy';
import type { Ruleset } from '../../../src/game/config/ruleset';
import type { GameResult } from '../../../src/game/domain/game-state';

export interface SmokeInput {
  readonly matchId: string;
  readonly matchSeed: number;
  readonly agentSeed: number;
  readonly configs: readonly [StrategyConfig, StrategyConfig];
  readonly rules: Ruleset;
  readonly maxOperations?: number;
  /** Re-validate every committed state (slower; on in the CI subset). */
  readonly validateEveryState?: boolean;
  /** Called with every state an agent decides on (property tests sample these). */
  readonly visit?: (state: MatchState, seat: 0 | 1) => void;
  /** Start from this state instead of a new match (endgame tests). */
  readonly startState?: MatchState;
}

export interface SmokeResult {
  readonly status: 'COMPLETED' | 'ENGINE_OR_AGENT_FAILURE';
  readonly failure: string | null;
  readonly result: GameResult | null;
  readonly playerTurns: number;
  readonly firstSeat: 0 | 1 | null;
  readonly decisions: readonly [number, number];
  readonly searchNodes: number;
  readonly evaluated: number;
  readonly budgetExhaustions: number;
  readonly invalidActions: number;
  readonly unexpectedSurrenders: number;
  readonly safetyCapExceeded: boolean;
  readonly operations: number;
  readonly cardPlays: number;
  readonly conversions: number;
  readonly discards: number;
  readonly fallbacks: number;
  readonly actionKeys: readonly string[];
  /** PLAY_CARD count per card definition (both seats). */
  readonly cardDefinitions: Readonly<Record<string, number>>;
  readonly repro: {
    readonly matchSeed: number;
    readonly agentSeed: number;
    readonly strategies: readonly [string, string];
  };
}

export function runSmokeMatch(input: SmokeInput): SmokeResult {
  const max = input.maxOperations ?? 2000;
  const rules = input.rules;
  const created = createMatch(rules, { matchId: input.matchId, seed: input.matchSeed });
  if (!created.ok) throw new Error(created.error.message);
  let state: MatchState = input.startState ?? created.state;
  const rng: [AgentRandomState, AgentRandomState] = [
    createAgentRandomState(input.agentSeed, 0),
    createAgentRandomState(input.agentSeed, 1),
  ];
  const decisions: [number, number] = [0, 0];
  let ops = 0;
  let searchNodes = 0;
  let evaluated = 0;
  let budgetExhaustions = 0;
  let invalid = 0;
  let surrenders = 0;
  let cardPlays = 0;
  let conversions = 0;
  let discards = 0;
  let fallbacks = 0;
  const keys: string[] = [];
  const defs: Record<string, number> = {};
  let failure: string | null = null;
  const finish = (status: SmokeResult['status']): SmokeResult => ({
    status,
    failure,
    result: state.kind === 'FINISHED' ? state.battle.result : null,
    playerTurns:
      state.kind === 'BATTLE' || state.kind === 'FINISHED' ? state.battle.turn.turnNumber : 0,
    firstSeat: state.kind === 'BATTLE' || state.kind === 'FINISHED' ? state.battle.firstSeat : null,
    decisions,
    searchNodes,
    evaluated,
    budgetExhaustions,
    invalidActions: invalid,
    unexpectedSurrenders: surrenders,
    safetyCapExceeded: ops >= max && state.kind !== 'FINISHED',
    operations: ops,
    cardPlays,
    conversions,
    discards,
    fallbacks,
    actionKeys: keys,
    cardDefinitions: defs,
    repro: {
      matchSeed: input.matchSeed,
      agentSeed: input.agentSeed,
      strategies: [input.configs[0].strategyId, input.configs[1].strategyId],
    },
  });

  while (ops < max) {
    if (state.kind === 'FINISHED') return finish('COMPLETED');
    if (state.kind === 'REVEAL') {
      const r = applyMatchSystemCommand(state, rules, {
        type: 'REVEAL_COMPLETE',
        matchId: state.matchId,
        phase: 'REVEAL',
      });
      if (!r.ok) {
        failure = `REVEAL_COMPLETE rejected: ${r.error.code}`;
        return finish('ENGINE_OR_AGENT_FAILURE');
      }
      state = r.state;
      ops += 1;
      continue;
    }
    const seats: (0 | 1)[] =
      state.kind === 'DEPLOYMENT'
        ? ([0, 1] as const).filter(
            (s) => state.kind === 'DEPLOYMENT' && !state.deployments[s].locked,
          )
        : [state.battle.turn.activeSeat];
    for (const seat of seats) {
      if (state.kind === 'FINISHED' || state.kind === 'REVEAL') break;
      input.visit?.(state, seat);
      const c = createAgentContext(state, rules, seat);
      if (!c.ok) {
        failure = `context ${c.error.code}`;
        return finish('ENGINE_OR_AGENT_FAILURE');
      }
      const d = chooseAgentAction({
        context: c.context,
        rules,
        randomState: rng[seat],
        config: input.configs[seat],
      });
      rng[seat] = d.nextRandomState;
      if (!d.ok) {
        failure = `seat ${seat} agent ${d.reason} in ${state.kind}`;
        return finish('ENGINE_OR_AGENT_FAILURE');
      }
      decisions[seat] += 1;
      const diag = d.diagnostics;
      if (diag !== undefined) {
        searchNodes += diag.expandedNodeCount;
        evaluated += diag.evaluatedCandidateCount;
        if (diag.budgetExhausted) budgetExhaustions += 1;
        if (diag.reason.includes('FALLBACK') && !diag.reason.startsWith('NO_CAVALRY'))
          fallbacks += 1;
        if (diag.reason.includes('fallback')) fallbacks += 1;
      }
      const key = exactActionKey(d.action);
      if (!c.context.legalActions.some((a) => exactActionKey(a) === key)) {
        invalid += 1;
        failure = `seat ${seat} chose a non-listed action ${key}`;
        return finish('ENGINE_OR_AGENT_FAILURE');
      }
      if (d.action.type === 'SURRENDER') surrenders += 1;
      if (d.action.type === 'PLAY_CARD') {
        cardPlays += 1;
        const obs = c.context.observation;
        const id = d.action.cardInstanceId;
        const def =
          obs.phase === 'BATTLE' ? obs.own?.hand.find((h) => h.id === id)?.definitionId : undefined;
        if (def !== undefined) defs[def] = (defs[def] ?? 0) + 1;
      }
      if (d.action.type === 'TACTICAL_CONVERSION') conversions += 1;
      if (d.action.type === 'SELECT_DISCARDS') discards += 1;
      const r = applyMatchAction(state, rules, d.action);
      ops += 1;
      if (!r.ok) {
        invalid += 1;
        failure = `seat ${seat} action rejected ${r.error.code}: ${key}`;
        return finish('ENGINE_OR_AGENT_FAILURE');
      }
      keys.push(key);
      state = r.state;
      if (input.validateEveryState === true && validateMatchState(state, rules).length > 0) {
        failure = 'invalid committed state';
        return finish('ENGINE_OR_AGENT_FAILURE');
      }
    }
  }
  if (state.kind === 'FINISHED') return finish('COMPLETED');
  failure = `safety cap ${max} operations exceeded`;
  return finish('ENGINE_OR_AGENT_FAILURE');
}

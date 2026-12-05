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
import { MatchAnalytics, type MatchReport } from '../../../src/game/experiment/match-analytics';
import {
  verifyFormation,
  type FormationCheck,
} from '../../../src/game/experiment/formation-verification';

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
  /** Trusted-host analytics flags (draw-signal context only). */
  readonly extremeLineup?: boolean;
}

export interface SmokeResult {
  /**
   * COMPLETED = a valid sample. EXPERIMENT_CONFIGURATION_MISMATCH = the revealed
   * army differs from a host-specified FIXED_* formation: NOT a win / loss / draw
   * sample (stopped at REVEAL). ENGINE_OR_AGENT_FAILURE = anything else abnormal.
   */
  readonly status: 'COMPLETED' | 'ENGINE_OR_AGENT_FAILURE' | 'EXPERIMENT_CONFIGURATION_MISMATCH';
  readonly failure: string | null;
  readonly result: GameResult | null;
  readonly playerTurns: number;
  readonly firstSeat: 0 | 1 | null;
  readonly decisions: readonly [number, number];
  readonly searchNodes: number;
  readonly evaluated: number;
  readonly budgetExhaustions: number;
  readonly invalidActions: number;
  /**
   * Phase 1D.1b: decisions whose reported work EXCEEDED the seat's configured
   * search budget (any counter). Distinct from `budgetExhaustions` (normally
   * reaching a limit). Must be 0. Only measurable when diagnostics are on.
   */
  readonly budgetViolations: number;
  /** Largest per-decision work counters observed (both seats). */
  readonly maxWork: {
    readonly generated: number;
    readonly dryRuns: number;
    readonly evaluated: number;
    readonly expanded: number;
    readonly depth: number;
  };
  /** Decisions that carried work metrics (violations are only checked on these). */
  readonly workCheckedDecisions: number;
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
  /** Trusted-host match analytics (authoritative data, never shown to the agents). */
  readonly report: MatchReport;
  /** Host formation verification at REVEAL (null if REVEAL was never reached). */
  readonly formation: readonly [FormationCheck, FormationCheck] | null;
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
  let budgetViolations = 0;
  let workChecked = 0;
  const maxWork = { generated: 0, dryRuns: 0, evaluated: 0, expanded: 0, depth: 0 };
  let invalid = 0;
  let surrenders = 0;
  let cardPlays = 0;
  let conversions = 0;
  let discards = 0;
  let fallbacks = 0;
  const keys: string[] = [];
  const analytics = new MatchAnalytics(rules, {
    extremeLineup: input.extremeLineup === true,
    includesRandom: input.configs.some((c) => c.strategyId === 'RANDOM'),
  });
  let formation: readonly [FormationCheck, FormationCheck] | null = null;
  const defs: Record<string, number> = {};
  let failure: string | null = null;
  const finish = (status: SmokeResult['status']): SmokeResult => ({
    status,
    failure,
    result: status === 'COMPLETED' && state.kind === 'FINISHED' ? state.battle.result : null,
    report: analytics.report(state),
    formation,
    playerTurns:
      state.kind === 'BATTLE' || state.kind === 'FINISHED' ? state.battle.turn.turnNumber : 0,
    firstSeat: state.kind === 'BATTLE' || state.kind === 'FINISHED' ? state.battle.firstSeat : null,
    decisions,
    searchNodes,
    evaluated,
    budgetExhaustions,
    invalidActions: invalid,
    budgetViolations,
    maxWork: { ...maxWork },
    workCheckedDecisions: workChecked,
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
      // Host formation verification BEFORE the battle starts.
      const revealed = state.units;
      formation = [
        verifyFormation(rules, 0, input.configs[0].deployment, revealed),
        verifyFormation(rules, 1, input.configs[1].deployment, revealed),
      ];
      if (!formation[0].verified || !formation[1].verified) {
        failure = `formation mismatch: ${formation.flatMap((f) => f.issues).join('; ')}`;
        return finish('EXPERIMENT_CONFIGURATION_MISMATCH');
      }
      const r = applyMatchSystemCommand(state, rules, {
        type: 'REVEAL_COMPLETE',
        matchId: state.matchId,
        phase: 'REVEAL',
      });
      if (!r.ok) {
        failure = `REVEAL_COMPLETE rejected: ${r.error.code}`;
        return finish('ENGINE_OR_AGENT_FAILURE');
      }
      analytics.onTransition(state, r.state, r.events, null);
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
        const w = diag.work;
        if (w !== undefined) {
          const b = input.configs[seat].search;
          workChecked += 1;
          maxWork.generated = Math.max(maxWork.generated, w.generatedCandidateCount);
          maxWork.dryRuns = Math.max(maxWork.dryRuns, w.cardDryRunCount);
          maxWork.evaluated = Math.max(maxWork.evaluated, w.evaluatedCandidateCount);
          maxWork.expanded = Math.max(maxWork.expanded, w.expandedNodeCount);
          maxWork.depth = Math.max(maxWork.depth, w.maxDepthReached);
          if (
            w.generatedCandidateCount > b.maxGeneratedCandidates ||
            w.cardDryRunCount > b.maxCardDryRuns ||
            w.evaluatedCandidateCount > b.maxEvaluatedCandidates ||
            w.expandedNodeCount > b.maxExpandedNodes ||
            w.maxDepthReached > b.maxDepth ||
            w.legalCandidateCount > w.generatedCandidateCount
          ) {
            budgetViolations += 1;
          }
        }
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
      analytics.onDecision(state, seat, c.context, d.action, d.diagnostics);
      const r = applyMatchAction(state, rules, d.action);
      ops += 1;
      if (!r.ok) {
        invalid += 1;
        failure = `seat ${seat} action rejected ${r.error.code}: ${key}`;
        return finish('ENGINE_OR_AGENT_FAILURE');
      }
      keys.push(key);
      analytics.onTransition(state, r.state, r.events, d.action);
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

import type { Ruleset } from '../config/ruleset';
import type { GameAction, MatchAction } from '../domain/action';
import type { Seat } from '../domain/unit';
import type { AgentContext } from './agent-context';
import { isAgentRandomState, type AgentRandomState } from './agent-random';
import {
  createStrategyConfig,
  DEFAULT_CARD_PREFERENCE,
  DEFAULT_WEIGHTS,
  defaultStrategyConfig,
  type StrategyConfig,
  type StrategyId,
} from './ai-config';
import { policyCandidates, randomPick } from './action-policy';
import { decideDeployment } from './deployment/deployment-strategy';
import { isWellFormedAgentContext } from './context-guard';
import type { DecisionDiagnostics, EndTurnReason } from './diagnostics/decision-trace';
import { TERMINAL_WIN } from './evaluation/board-evaluation';
import { aliveOf, handUtility } from './evaluation/card-value';
import { ATTACK_CARDS, MOVE_CARDS } from './search/belief';
import { decideBeam } from './search/beam-search';
import { findImmediateWinningAction } from './search/immediate-win';
import { SearchWork } from './search/search-work';
import { buildBattleEnv } from './strategies/battle-context';
import { decideOnePly, type Choice } from './strategies/heuristic';

/**
 * AI Strategy API (Phase 1D.1, AI_STRATEGY_SPEC.md §2).
 *
 * TRUSTED HOST LOOP:
 *   authoritative MatchState → createAgentContext() → AgentContext
 *   → chooseAgentAction({context, rules, randomState, config})
 *   → Host submits the action with applyMatchAction() (formal validation again).
 *
 * A decision is a PURE function of (context, rules, randomState, config):
 * no strategy instance state, no global RNG, no clock. It returns an element
 * of `context.legalActions` (never a system command, never a constructed
 * action) or an explicit failure; the AI random state is returned, never
 * mutated.
 */
export interface AgentDecisionInput {
  readonly context: AgentContext;
  readonly rules: Ruleset;
  readonly randomState: AgentRandomState;
  readonly config: StrategyConfig;
}

export type AgentDecisionFailure =
  | 'NO_LEGAL_ACTION'
  | 'INVALID_CONTEXT'
  | 'INVALID_CONFIG'
  /** A host-specified FIXED_* formation cannot be completed: nothing is locked instead. */
  | 'DEPLOYMENT_TARGET_UNREACHABLE';

export type AgentDecisionResult =
  | {
      readonly ok: true;
      readonly action: MatchAction;
      readonly nextRandomState: AgentRandomState;
      readonly diagnostics?: DecisionDiagnostics;
    }
  | {
      readonly ok: false;
      readonly reason: AgentDecisionFailure;
      readonly nextRandomState: AgentRandomState;
    };

/** A strategy is a frozen (config + pure decide) pair; it holds no mutable state. */
export interface AgentStrategy {
  readonly id: StrategyId;
  readonly config: StrategyConfig;
  decide(context: AgentContext, rules: Ruleset, randomState: AgentRandomState): AgentDecisionResult;
}

export function getStrategyConfig(id: StrategyId): StrategyConfig {
  return defaultStrategyConfig(id);
}

/** Validated strategy from an id or a (partial) config object; throws on invalid input. */
export function createStrategy(spec: StrategyId | Record<string, unknown>): AgentStrategy {
  const r = createStrategyConfig(typeof spec === 'string' ? { strategyId: spec } : spec);
  if (!r.ok) throw new RangeError(`invalid strategy config: ${r.issues.join('; ')}`);
  const config = r.config;
  return Object.freeze({
    id: config.strategyId,
    config,
    decide: (context: AgentContext, rules: Ruleset, randomState: AgentRandomState) =>
      chooseAgentAction({ context, rules, randomState, config }),
  });
}

export function chooseAgentAction(input: AgentDecisionInput): AgentDecisionResult {
  const rs = input.randomState;
  if (!isAgentRandomState(rs)) {
    return { ok: false, reason: 'INVALID_CONTEXT', nextRandomState: rs };
  }
  if (!isWellFormedAgentContext(input.context)) {
    return { ok: false, reason: 'INVALID_CONTEXT', nextRandomState: rs };
  }
  const checked = createStrategyConfig(input.config);
  if (!checked.ok) return { ok: false, reason: 'INVALID_CONFIG', nextRandomState: rs };
  let config = checked.config;
  const { context, rules } = input;
  const view = context.observation;
  const seat: Seat = context.seat;
  const legal = context.legalActions;
  const diagOn = config.diagnostics !== 'OFF';
  const detailed = config.diagnostics === 'DETAILED';
  const work = new SearchWork(config.search);
  work.rootLegalActionCount = legal.length;

  if (view.phase === 'DEPLOYMENT') {
    const d = decideDeployment(view, legal, rules, config, rs);
    if (!d.ok) return { ok: false, reason: d.reason, nextRandomState: d.next };
    work.rootCandidateCount = legal.length;
    return withDiag(d.action, d.next, diagOn, {
      strategyId: config.strategyId,
      phase: 'DEPLOYMENT',
      legalActionCount: legal.length,
      candidateCount: legal.length,
      ...EMPTY_SEARCH,
      randomDraws: d.next === rs ? 0 : 1,
      sandbox: 'NOT_USED',
      reason: d.reason,
      work: work.metrics(),
    });
  }
  if (view.phase !== 'BATTLE') return { ok: false, reason: 'NO_LEGAL_ACTION', nextRandomState: rs };

  const candidates = policyCandidates(legal, config.allowSurrender) as GameAction[];
  if (candidates.length === 0) return { ok: false, reason: 'NO_LEGAL_ACTION', nextRandomState: rs };
  work.rootCandidateCount = candidates.length;
  const hand = view.own?.hand ?? [];
  const base = {
    strategyId: config.strategyId,
    legalActionCount: legal.length,
    candidateCount: candidates.length,
  };
  const endReason = (a: MatchAction, r: EndTurnReason) =>
    a.type === 'END_TURN'
      ? {
          endTurnReason:
            r === 'END_TURN_HIGHEST_SCORE' && view.turn.actionPoints === 0 ? 'AP_EXHAUSTED' : r,
        }
      : {};

  // ---- DISCARD (SELECT_DISCARDS only)
  if (candidates.every((a) => a.type === 'SELECT_DISCARDS')) {
    if (config.strategyId === 'RANDOM') {
      const p = randomPick(candidates, hand, rs, 'UNIFORM_ACTIONS');
      if (p === null) return { ok: false, reason: 'NO_LEGAL_ACTION', nextRandomState: rs };
      return withDiag(p.action, p.next, diagOn, {
        ...base,
        ...EMPTY_SEARCH,
        phase: 'DISCARD',
        randomDraws: p.draws,
        sandbox: 'NOT_USED',
        reason: 'RANDOM_DISCARD',
        work: work.metrics(),
      });
    }
    const alive = aliveOf(view.units, seat);
    let best: { a: GameAction; s: number } | null = null;
    for (const a of candidates) {
      const kept = hand.filter((c) => !a.cardInstanceIds.includes(c.id));
      let s = handUtility(rules, kept, alive, config.cardPreference);
      if (config.strategyId === 'TACTICAL') {
        // Next-turn combinations: keep at least one attack and one move enabler.
        const defs = kept.map((c) => c.definitionId as string);
        if (defs.some((d) => ATTACK_CARDS.includes(d as never))) s += 1;
        if (defs.some((d) => MOVE_CARDS.includes(d as never))) s += 1;
      }
      if (best === null || s > best.s) best = { a, s };
    }
    if (best === null) return { ok: false, reason: 'NO_LEGAL_ACTION', nextRandomState: rs };
    return withDiag(best.a, rs, diagOn, {
      ...base,
      ...EMPTY_SEARCH,
      phase: 'DISCARD',
      selectedActionScore: best.s,
      randomDraws: 0,
      sandbox: 'NOT_USED',
      reason: 'KEEP_HIGHEST_UTILITY',
      work: work.metrics(),
    });
  }

  // ---- RANDOM baseline (unchanged sampling contract; no win check)
  if (config.strategyId === 'RANDOM') {
    const p = randomPick(candidates, hand, rs, config.randomSampling);
    if (p === null) return { ok: false, reason: 'NO_LEGAL_ACTION', nextRandomState: rs };
    return withDiag(p.action, p.next, diagOn, {
      ...base,
      ...EMPTY_SEARCH,
      phase: 'BATTLE',
      randomDraws: p.draws,
      sandbox: 'NOT_USED',
      reason: `RANDOM_${config.randomSampling}`,
      work: work.metrics(),
      ...endReason(p.action, 'RANDOM_POLICY'),
    });
  }

  // ---- CAVALRY_RUSH without cavalry: explicit fallback to the BALANCED policy
  let note = '';
  if (
    config.strategyId === 'CAVALRY_RUSH' &&
    !view.units.some((u) => u.owner === seat && u.type === 'CAVALRY')
  ) {
    config = {
      ...config,
      weights: DEFAULT_WEIGHTS[config.evaluationModel].BALANCED,
      cardPreference: DEFAULT_CARD_PREFERENCE.BALANCED,
    };
    note = 'NO_CAVALRY_FALLBACK_BALANCED;';
  }

  const env = buildBattleEnv(
    view,
    rules,
    seat,
    config.weights,
    config.cardPreference,
    config.evaluationModel,
  );
  const safeFallback = (reason: string, sandbox: 'OK' | 'UNAVAILABLE', r: EndTurnReason) => {
    const a = candidates.find((x) => x.type === 'END_TURN') ?? (candidates[0] as GameAction);
    return withDiag(a, rs, diagOn, {
      ...base,
      ...EMPTY_SEARCH,
      phase: 'BATTLE',
      randomDraws: 0,
      sandbox,
      reason,
      work: work.metrics(),
      ...endReason(a, r),
    });
  };
  if (env === null) {
    return safeFallback(
      `${note}SANDBOX_UNAVAILABLE_SAFE_FALLBACK`,
      'UNAVAILABLE',
      'SANDBOX_UNAVAILABLE',
    );
  }

  // ---- F04: guaranteed immediate-win detection, outside the heuristic budget
  const win = findImmediateWinningAction(env, candidates, work);
  if (win !== null) {
    return withDiag(win, rs, diagOn, {
      ...base,
      phase: 'BATTLE',
      mergedBySearchKey: 0,
      evaluatedCandidateCount: 0,
      expandedNodeCount: 0,
      searchDepthReached: 1,
      budgetExhausted: false,
      selectedActionScore: TERMINAL_WIN,
      randomDraws: 0,
      sandbox: 'OK',
      reason: `${note}IMMEDIATE_WIN`,
      work: { ...work.metrics(), maxDepthReached: 1 },
    });
  }

  let choice: (Choice & { expanded?: number; depthReached?: number }) | null;
  if (config.strategyId === 'TACTICAL') {
    choice = decideBeam(env, candidates, config, rs, work);
    if (choice === null) {
      choice = decideOnePly(env, candidates, config, rs, work);
      note += 'BEAM_EMPTY_FALLBACK_ONE_PLY;';
    }
  } else {
    choice = decideOnePly(env, candidates, config, rs, work);
  }
  if (choice === null) {
    return safeFallback(`${note}NOTHING_SCORED_SAFE_FALLBACK`, 'OK', 'POLICY_FALLBACK');
  }

  // END_TURN reason: only what this decision actually established.
  let endTurn = {};
  if (choice.action.type === 'END_TURN') {
    const others = choice.scored.filter((s) => s.step.action.type !== 'END_TURN');
    const runnerUp = others.reduce((m, s) => Math.max(m, s.step.score), -Infinity);
    const r: EndTurnReason =
      others.length === 0
        ? 'ONLY_END_TURN'
        : choice.evaluation?.turnEndDraw != null
          ? 'DRAW_PREFERRED'
          : choice.budgetExhausted
            ? 'SEARCH_BUDGET_EXHAUSTED'
            : 'END_TURN_HIGHEST_SCORE';
    endTurn = {
      ...endReason(choice.action, r),
      ...(Number.isFinite(runnerUp) ? { endTurnMargin: choice.score - runnerUp } : {}),
    };
  }
  return withDiag(choice.action, choice.next, diagOn, {
    ...base,
    phase: 'BATTLE',
    mergedBySearchKey: choice.merged,
    evaluatedCandidateCount: choice.evaluated,
    expandedNodeCount: choice.expanded ?? 0,
    searchDepthReached: choice.depthReached ?? 1,
    budgetExhausted: choice.budgetExhausted,
    selectedActionScore: choice.score,
    randomDraws: choice.randomDraws,
    sandbox: 'OK',
    ...(choice.evaluation === null
      ? {}
      : {
          ownKingThreat: choice.evaluation.ownKingThreat,
          ownBaseThreat: choice.evaluation.ownBaseThreat,
          turnEndDraw: choice.evaluation.turnEndDraw,
        }),
    ...(detailed && choice.evaluation !== null
      ? { evaluationBreakdown: choice.evaluation.breakdown, topCandidates: choice.top }
      : {}),
    reason: `${note}${choice.reason}`,
    work: work.metrics(),
    ...endTurn,
  });
}

const EMPTY_SEARCH = {
  mergedBySearchKey: 0,
  evaluatedCandidateCount: 0,
  expandedNodeCount: 0,
  searchDepthReached: 0,
  budgetExhausted: false,
  selectedActionScore: 0,
} as const;

function withDiag(
  action: MatchAction,
  next: AgentRandomState,
  on: boolean,
  diagnostics: DecisionDiagnostics,
): AgentDecisionResult {
  return on
    ? { ok: true, action, nextRandomState: next, diagnostics }
    : { ok: true, action, nextRandomState: next };
}

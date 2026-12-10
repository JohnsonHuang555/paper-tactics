/**
 * Production headless match runner (Phase 1D.2 §5–§8, §21). Promoted from the
 * test-only Phase 1D.1 smoke runner. One trusted host loop for EVERY mode
 * (single match, batch, any worker count):
 *
 *   createMatch → [createAgentContext → chooseAgentAction → applyMatchAction]*
 *              → REVEAL: formation verification → REVEAL_COMPLETE (system command)
 *              → … → FINISHED
 *
 * Only formal engine APIs touch the state: no HP / position / result is ever
 * written by the simulator, no validation is skipped, the engine RNG is never
 * touched. Agents only ever see their own `AgentContext`. Pure TypeScript
 * (timing is injected by the Node host and kept out of the deterministic
 * result).
 */
import { AI_POLICY_VERSION, type StrategyConfig } from '../ai/ai-config';
import { createAgentContext, type AgentContext } from '../ai/agent-context';
import { createAgentRandomState, type AgentRandomState } from '../ai/agent-random';
import { exactActionKey } from '../ai/canonical-action';
import type { DecisionDiagnostics } from '../ai/diagnostics/decision-trace';
import type { BudgetExhaustionReason } from '../ai/search/search-work';
import { chooseAgentAction, type AgentDecisionResult as AgentDecision } from '../ai/strategy';
import type { Ruleset } from '../config/ruleset';
import type { ArmyComposition } from '../deployment/army';
import type { GameResult } from '../domain/game-state';
import { getMatchStateVersion, type MatchState } from '../domain/match';
import { verifyFormation, type FormationCheck } from '../experiment/formation-verification';
import { MatchAnalytics, type MatchReport } from '../experiment/match-analytics';
import { EngagementAnalytics, type EngagementReport } from '../experiment/engagement-analytics';
import { EndgameAnalytics, type EndgameReport } from '../experiment/endgame-analytics';
import { applyMatchAction, applyMatchSystemCommand, createMatch } from '../match/match-engine';
import { validateMatchState } from '../match/match-validation';
import { ENGINE_RANDOM_VERSION } from '../random/prng';
import {
  createReplayAccumulator,
  ENGINE_VERSION,
  replayGame,
  type ReplayRecord,
} from '../replay/replay';
import type { SimulationSafetyLimits } from './experiment-config';
import { hashJson } from './hash';

export type SimulationStatus =
  | 'COMPLETED'
  | 'ENGINE_FAILURE'
  | 'AGENT_FAILURE'
  | 'INVALID_ACTION'
  | 'EXPERIMENT_CONFIGURATION_MISMATCH'
  | 'SAFETY_CAP_EXCEEDED'
  | 'BUDGET_VIOLATION'
  | 'WORKER_FAILURE';

export const SIMULATION_STATUSES: readonly SimulationStatus[] = [
  'COMPLETED',
  'ENGINE_FAILURE',
  'AGENT_FAILURE',
  'INVALID_ACTION',
  'EXPERIMENT_CONFIGURATION_MISMATCH',
  'SAFETY_CAP_EXCEEDED',
  'BUDGET_VIOLATION',
  'WORKER_FAILURE',
];

export interface SimulationSeatConfig {
  readonly strategyConfig: StrategyConfig;
  readonly agentSeed: number;
  readonly formationId: string;
  /** Host expectation verified at REVEAL (must equal the FIXED_COMPOSITION). */
  readonly expectedComposition: ArmyComposition;
}

/** Complete, serializable input of ONE match. No hidden global defaults. */
export interface SimulationMatchConfig {
  readonly caseId: string;
  readonly matchId: string;
  readonly matchSeed: number;
  readonly rulesetId: string;
  readonly rulesetHash: string;
  readonly seats: readonly [SimulationSeatConfig, SimulationSeatConfig];
  /** Engine-derived first seat the manifest planned for (null = not checked). */
  readonly expectedFirstSeat: 0 | 1 | null;
  readonly safetyLimits: SimulationSafetyLimits;
  readonly diagnostics: 'SUMMARY' | 'DETAILED';
  readonly recordReplay: boolean;
  readonly allowSurrender: boolean;
  readonly validateEveryState: boolean;
  /**
   * Collect host-side engagement diagnostics (Phase 1D.3a) into `result.engagement`.
   * Read-only: never changes a decision, the RNG or the state. Absent / false →
   * no `engagement` field (results and digests identical to earlier phases).
   */
  readonly engagementDiagnostics?: boolean;
  /**
   * Collect host-side endgame (lone-king) diagnostics (Phase 1D.3b) into `result.endgame`.
   * Read-only; when absent / false the result has no `endgame` field.
   */
  readonly endgameDiagnostics?: boolean;
}

export interface FailureInfo {
  readonly reason: string;
  readonly phase: string;
  readonly lastAcceptedStateVersion: number;
  readonly lastAction: unknown;
}

export interface SeatBudgetSummary {
  readonly checkedDecisions: number;
  readonly exhaustions: number;
  readonly violations: number;
  readonly exhaustionReasons: Readonly<Partial<Record<BudgetExhaustionReason, number>>>;
  readonly maxWork: {
    readonly generated: number;
    readonly dryRuns: number;
    readonly evaluated: number;
    readonly expanded: number;
    readonly depth: number;
    readonly immediateWinChecks: number;
  };
}

export interface DetailedDecisionRecord {
  readonly seat: 0 | 1;
  readonly stateVersion: number;
  readonly action: string;
  readonly reason: string;
  readonly work: unknown;
}

export interface MatchSimulationResult {
  readonly schemaVersion: 1;
  readonly caseId: string;
  readonly matchId: string;
  readonly status: SimulationStatus;
  readonly failure: FailureInfo | null;
  /** Formal result; null unless COMPLETED. */
  readonly result: GameResult | null;
  readonly firstSeat: 0 | 1 | null;
  readonly playerTurns: number;
  readonly decisions: readonly [number, number];
  readonly deploymentDecisions: number;
  readonly systemCommands: number;
  readonly formation: readonly [FormationCheck, FormationCheck] | null;
  /** Trusted-host analytics; null only if the match could not even be created. */
  readonly report: MatchReport | null;
  readonly budget: readonly [SeatBudgetSummary, SeatBudgetSummary];
  readonly versions: {
    readonly engine: string;
    readonly engineRandom: number;
    readonly aiPolicy: string;
    readonly rulesetId: string;
    readonly rulesetHash: string;
  };
  readonly detailedDecisions: readonly DetailedDecisionRecord[] | null;
  /** Host-side engagement diagnostics; present only when requested. */
  readonly engagement?: EngagementReport;
  /** Host-side endgame diagnostics (Phase 1D.3b); present only when requested. */
  readonly endgame?: EndgameReport;
  /** SHA-256 of every field above (timing, replay and this digest excluded). */
  readonly digest: string;
}

export interface MatchRunOutput {
  readonly result: MatchSimulationResult;
  /** Present when recording was requested (null if the replay itself failed). */
  readonly replay: ReplayRecord | null;
  /** Replay problem (limit, self-check mismatch) — separate from the game result. */
  readonly replayError: string | null;
  /** Non-deterministic timing (ms); null when no clock was injected. */
  readonly timing: MatchTiming | null;
}

export interface MatchTiming {
  readonly totalMs: number;
  readonly contextMs: number;
  /** chooseAgentAction incl. the search sandbox (not separable per match; see benchmark). */
  readonly decisionMs: number;
  readonly executionMs: number;
  readonly analyticsMs: number;
  readonly replayMs: number;
}

/** TEST / host hooks. Never used by experiments; they exist to prove failure classification. */
export interface RunnerHooks {
  readonly clock?: () => number;
  /** May replace an agent decision (fault injection in tests). */
  readonly transformDecision?: (seat: 0 | 1, d: AgentDecision) => AgentDecision;
  /**
   * Read-only observer of every accepted decision (case studies, Phase 1D.3a):
   * the authoritative state BEFORE the action, the agent's context and the
   * decision. Called after validation, before execution; must not mutate.
   */
  readonly observeDecision?: (
    seat: 0 | 1,
    state: MatchState,
    context: AgentContext,
    d: AgentDecision,
  ) => void;
}

/**
 * The single digest definition of a match result: SHA-256 of the canonical
 * JSON of every field except `digest` itself (timing and replay are not part
 * of the result object). Shared by the runner and every loader that
 * re-verifies stored results (Phase 1D.2a F02). Not a signature: it detects
 * inconsistent content, it does not prove where a result came from.
 */
export function computeResultDigest(
  r: Omit<MatchSimulationResult, 'digest'> | MatchSimulationResult,
): string {
  const body: Record<string, unknown> = { ...r };
  delete body['digest'];
  return hashJson(body);
}

const emptyBudget = (): {
  checkedDecisions: number;
  exhaustions: number;
  violations: number;
  exhaustionReasons: Partial<Record<BudgetExhaustionReason, number>>;
  maxWork: {
    generated: number;
    dryRuns: number;
    evaluated: number;
    expanded: number;
    depth: number;
    immediateWinChecks: number;
  };
} => ({
  checkedDecisions: 0,
  exhaustions: 0,
  violations: 0,
  exhaustionReasons: {},
  maxWork: { generated: 0, dryRuns: 0, evaluated: 0, expanded: 0, depth: 0, immediateWinChecks: 0 },
});

/** Marker used in a BUDGET_VIOLATION reason when the work report is self-inconsistent. */
export const LEGAL_EXCEEDS_GENERATED = 'legal candidates exceed generated candidates';

/**
 * Which budget criteria this decision's reported work violates (empty = none).
 * The text names each criterion with its numbers; the result validator relies
 * on it as the evidence of a BUDGET_VIOLATION (Phase 1D.3a).
 */
export function budgetViolations(d: DecisionDiagnostics, cfg: StrategyConfig): string[] {
  const w = d.work;
  if (w === undefined) return [];
  const b = cfg.search;
  const out: string[] = [];
  const over = (name: string, used: number, max: number) => {
    if (used > max) out.push(`${name} ${used} > ${max}`);
  };
  over('generated', w.generatedCandidateCount, b.maxGeneratedCandidates);
  over('dryRuns', w.cardDryRunCount, b.maxCardDryRuns);
  over('evaluated', w.evaluatedCandidateCount, b.maxEvaluatedCandidates);
  over('expanded', w.expandedNodeCount, b.maxExpandedNodes);
  over('depth', w.maxDepthReached, b.maxDepth);
  if (w.legalCandidateCount > w.generatedCandidateCount)
    out.push(
      `${LEGAL_EXCEEDS_GENERATED} (${w.legalCandidateCount} > ${w.generatedCandidateCount})`,
    );
  return out;
}

/** Does this decision's reported work exceed the seat's configured budget? */
export function budgetViolated(d: DecisionDiagnostics, cfg: StrategyConfig): boolean {
  return budgetViolations(d, cfg).length > 0;
}

export function runHeadlessMatch(
  cfg: SimulationMatchConfig,
  rules: Ruleset,
  hooks: RunnerHooks = {},
): MatchRunOutput {
  const clock = hooks.clock;
  const t0 = clock?.() ?? 0;
  const timing = { contextMs: 0, decisionMs: 0, executionMs: 0, analyticsMs: 0, replayMs: 0 };
  const time = <T>(k: keyof typeof timing, f: () => T): T => {
    if (clock === undefined) return f();
    const s = clock();
    const v = f();
    timing[k] += clock() - s;
    return v;
  };

  const created = createMatch(rules, { matchId: cfg.matchId, seed: cfg.matchSeed });
  const analytics = new MatchAnalytics(rules, {
    extremeLineup: false,
    includesRandom: cfg.seats.some((s) => s.strategyConfig.strategyId === 'RANDOM'),
  });
  const engagement = cfg.engagementDiagnostics === true ? new EngagementAnalytics(rules) : null;
  const endgame = cfg.endgameDiagnostics === true ? new EndgameAnalytics() : null;
  const rec = cfg.recordReplay
    ? createReplayAccumulator(
        rules,
        { matchId: cfg.matchId, seed: cfg.matchSeed },
        {
          maxEntries: cfg.safetyLimits.maxReplayEntries,
          maxSerializedBytes: 5 * 1024 * 1024,
        },
      )
    : null;
  // createMatch only fails on invalid input (manifest validation rules it out).
  const box: { state: MatchState | null } = { state: created.ok ? created.state : null };
  const rng: [AgentRandomState, AgentRandomState] = [
    createAgentRandomState(cfg.seats[0].agentSeed, 0),
    createAgentRandomState(cfg.seats[1].agentSeed, 1),
  ];
  // The agent always computes SUMMARY diagnostics (needed for budget monitoring;
  // diagnostics never change decisions — tested). DETAILED only adds stored records.
  const agentCfg = cfg.seats.map((s) =>
    s.strategyConfig.diagnostics === 'OFF'
      ? { ...s.strategyConfig, diagnostics: 'SUMMARY' as const }
      : s.strategyConfig,
  ) as unknown as readonly [StrategyConfig, StrategyConfig];
  const decisions: [number, number] = [0, 0];
  let deploymentDecisions = 0;
  let systemCommands = 0;
  let totalDecisions = 0;
  let lastAction: unknown = null;
  let formation: readonly [FormationCheck, FormationCheck] | null = null;
  const budget = [emptyBudget(), emptyBudget()];
  const detailed: DetailedDecisionRecord[] | null = cfg.diagnostics === 'DETAILED' ? [] : null;
  let failure: FailureInfo | null = null;

  const fail = (status: SimulationStatus, reason: string): SimulationStatus => {
    failure = {
      reason,
      phase: box.state?.kind ?? 'CREATE_MATCH',
      lastAcceptedStateVersion: box.state === null ? 0 : getMatchStateVersion(box.state),
      lastAction,
    };
    return status;
  };

  const loop = (): SimulationStatus => {
    if (!created.ok) return fail('ENGINE_FAILURE', `createMatch: ${created.error.code}`);
    let st: MatchState = created.state;
    for (;;) {
      const s: MatchState = st;
      if (s.kind === 'FINISHED') {
        if (cfg.expectedFirstSeat !== null && s.battle.firstSeat !== cfg.expectedFirstSeat) {
          return fail(
            'EXPERIMENT_CONFIGURATION_MISMATCH',
            `first seat ${s.battle.firstSeat} ≠ manifest ${cfg.expectedFirstSeat}`,
          );
        }
        return 'COMPLETED';
      }
      if (s.kind === 'REVEAL') {
        formation = [
          verifyFormation(
            rules,
            0,
            { mode: 'FIXED_COMPOSITION', composition: cfg.seats[0].expectedComposition },
            s.units,
          ),
          verifyFormation(
            rules,
            1,
            { mode: 'FIXED_COMPOSITION', composition: cfg.seats[1].expectedComposition },
            s.units,
          ),
        ];
        if (!formation[0].verified || !formation[1].verified) {
          return fail(
            'EXPERIMENT_CONFIGURATION_MISMATCH',
            `formation: ${formation.flatMap((f) => f.issues).join('; ')}`,
          );
        }
        if (systemCommands >= cfg.safetyLimits.maxSystemCommands) {
          return fail(
            'SAFETY_CAP_EXCEEDED',
            `more than ${cfg.safetyLimits.maxSystemCommands} system commands`,
          );
        }
        const matchId: string = s.matchId;
        const cmd: {
          readonly type: 'REVEAL_COMPLETE';
          readonly matchId: string;
          readonly phase: 'REVEAL';
        } = { type: 'REVEAL_COMPLETE', matchId, phase: 'REVEAL' };
        const r: ReturnType<typeof applyMatchSystemCommand> = time('executionMs', () =>
          applyMatchSystemCommand(s, rules, cmd),
        );
        if (!r.ok) return fail('ENGINE_FAILURE', `REVEAL_COMPLETE rejected: ${r.error.code}`);
        systemCommands += 1;
        lastAction = cmd;
        time('analyticsMs', () => {
          analytics.onTransition(s, r.state, r.events, null);
        });
        time('replayMs', () => rec?.append('SYSTEM', cmd, getMatchStateVersion(r.state)));
        const next: MatchState = r.state;
        st = next;
        box.state = next;
        if (
          next.kind === 'BATTLE' &&
          cfg.expectedFirstSeat !== null &&
          next.battle.firstSeat !== cfg.expectedFirstSeat
        ) {
          return fail(
            'EXPERIMENT_CONFIGURATION_MISMATCH',
            `first seat ${next.battle.firstSeat} ≠ manifest ${cfg.expectedFirstSeat}`,
          );
        }
        continue;
      }
      const seats: (0 | 1)[] =
        s.kind === 'DEPLOYMENT'
          ? ([0, 1] as const).filter((x) => !s.deployments[x].locked)
          : [s.battle.turn.activeSeat];
      for (const seat of seats) {
        const cur: MatchState = st;
        if (cur.kind === 'FINISHED' || cur.kind === 'REVEAL') break;
        if (totalDecisions >= cfg.safetyLimits.maxTotalDecisions) {
          return fail(
            'SAFETY_CAP_EXCEEDED',
            `more than ${cfg.safetyLimits.maxTotalDecisions} decisions`,
          );
        }
        if (
          cur.kind === 'DEPLOYMENT' &&
          deploymentDecisions >= cfg.safetyLimits.maxDeploymentDecisions
        ) {
          return fail(
            'SAFETY_CAP_EXCEEDED',
            `more than ${cfg.safetyLimits.maxDeploymentDecisions} deployment decisions`,
          );
        }
        const c = time('contextMs', () => createAgentContext(cur, rules, seat));
        if (!c.ok) return fail('ENGINE_FAILURE', `createAgentContext: ${c.error.code}`);
        const raw = time('decisionMs', () =>
          chooseAgentAction({
            context: c.context,
            rules,
            randomState: rng[seat],
            config: agentCfg[seat],
          }),
        );
        const d = hooks.transformDecision === undefined ? raw : hooks.transformDecision(seat, raw);
        rng[seat] = d.nextRandomState;
        totalDecisions += 1;
        if (cur.kind === 'DEPLOYMENT') deploymentDecisions += 1;
        if (!d.ok) return fail('AGENT_FAILURE', `seat ${seat}: ${d.reason}`);
        decisions[seat] += 1;
        const diag = d.diagnostics;
        if (diag !== undefined) {
          const b = budget[seat] as ReturnType<typeof emptyBudget>;
          if (diag.budgetExhausted) b.exhaustions += 1;
          const w = diag.work;
          if (w !== undefined) {
            b.checkedDecisions += 1;
            if (w.budgetExhaustionReason !== 'NONE') {
              b.exhaustionReasons[w.budgetExhaustionReason] =
                (b.exhaustionReasons[w.budgetExhaustionReason] ?? 0) + 1;
            }
            const m = b.maxWork;
            m.generated = Math.max(m.generated, w.generatedCandidateCount);
            m.dryRuns = Math.max(m.dryRuns, w.cardDryRunCount);
            m.evaluated = Math.max(m.evaluated, w.evaluatedCandidateCount);
            m.expanded = Math.max(m.expanded, w.expandedNodeCount);
            m.depth = Math.max(m.depth, w.maxDepthReached);
            m.immediateWinChecks = Math.max(m.immediateWinChecks, w.immediateWinCheckCount);
          }
          if (detailed !== null) {
            if (detailed.length >= cfg.safetyLimits.maxDiagnosticRecords) {
              return fail(
                'SAFETY_CAP_EXCEEDED',
                `more than ${cfg.safetyLimits.maxDiagnosticRecords} diagnostic records`,
              );
            }
            detailed.push({
              seat,
              stateVersion: getMatchStateVersion(cur),
              action: exactActionKey(d.action),
              reason: diag.reason,
              work: diag.work ?? null,
            });
          }
          const violated = budgetViolations(diag, agentCfg[seat]);
          if (violated.length > 0) {
            b.violations += 1;
            lastAction = d.action;
            return fail(
              'BUDGET_VIOLATION',
              `seat ${seat} reported work above its search budget: ${violated.join('; ')}`,
            );
          }
        }
        const key = exactActionKey(d.action);
        if (!c.context.legalActions.some((a) => exactActionKey(a) === key)) {
          lastAction = d.action;
          return fail(
            'INVALID_ACTION',
            `seat ${seat} chose an action outside its legal list: ${key}`,
          );
        }
        if (d.action.type === 'SURRENDER' && !cfg.allowSurrender) {
          lastAction = d.action;
          return fail('AGENT_FAILURE', `seat ${seat} surrendered (not allowed in this experiment)`);
        }
        hooks.observeDecision?.(seat, cur, c.context, d);
        time('analyticsMs', () => {
          analytics.onDecision(cur, seat, c.context, d.action, d.diagnostics);
          engagement?.onDecision(cur, seat, c.context, d.action);
        });
        const r = time('executionMs', (): ReturnType<typeof applyMatchAction> =>
          applyMatchAction(cur, rules, d.action),
        );
        if (!r.ok) {
          lastAction = d.action;
          return fail(
            'INVALID_ACTION',
            `seat ${seat} action rejected by the engine (${r.error.code}): ${key}`,
          );
        }
        lastAction = d.action;
        time('analyticsMs', () => {
          analytics.onTransition(cur, r.state, r.events, d.action);
          engagement?.onTransition(cur, r.state, r.events, d.action);
          endgame?.onTransition(cur, r.state);
        });
        time('replayMs', () => rec?.append('ACTION', d.action, getMatchStateVersion(r.state)));
        st = r.state;
        box.state = r.state;
        if (cfg.validateEveryState) {
          const bad = validateMatchState(r.state, rules);
          if (bad.length > 0)
            return fail('ENGINE_FAILURE', `invalid committed state: ${bad[0] ?? ''}`);
        }
      }
    }
  };

  let status: SimulationStatus;
  try {
    status = loop();
  } catch (e) {
    status = fail('ENGINE_FAILURE', `exception: ${e instanceof Error ? e.message : String(e)}`);
  }
  const final: MatchState | null = box.state;
  const battle =
    final !== null && (final.kind === 'BATTLE' || final.kind === 'FINISHED') ? final.battle : null;
  const report =
    final === null
      ? new MatchAnalytics(rules).report(created.ok ? created.state : (null as never))
      : analytics.report(final);
  const body = {
    schemaVersion: 1 as const,
    caseId: cfg.caseId,
    matchId: cfg.matchId,
    status,
    failure: failure as FailureInfo | null,
    result: status === 'COMPLETED' && battle !== null ? battle.result : null,
    firstSeat: battle?.firstSeat ?? null,
    playerTurns: battle?.turn.turnNumber ?? 0,
    decisions: [decisions[0], decisions[1]] as const,
    deploymentDecisions,
    systemCommands,
    formation,
    report,
    budget: budget as unknown as readonly [SeatBudgetSummary, SeatBudgetSummary],
    versions: {
      engine: ENGINE_VERSION,
      engineRandom: ENGINE_RANDOM_VERSION,
      aiPolicy: AI_POLICY_VERSION,
      rulesetId: cfg.rulesetId,
      rulesetHash: cfg.rulesetHash,
    },
    detailedDecisions: detailed,
    ...(engagement === null ? {} : { engagement: engagement.report(final) }),
    ...(endgame === null ? {} : { endgame: endgame.report(final) }),
  };
  const result: MatchSimulationResult = { ...body, digest: computeResultDigest(body) };

  let replay: ReplayRecord | null = null;
  let replayError: string | null = null;
  if (rec !== null && final !== null) {
    time('replayMs', () => {
      const b = rec.build(final);
      if (!b.ok) {
        replayError = `${b.error.code}: ${b.error.message}`;
        return;
      }
      // Self-check: the recorded inputs must re-execute to the same final state.
      const check = replayGame(b.record, rules);
      if (!check.ok) replayError = `self-check failed: ${check.error.code} ${check.error.message}`;
      else replay = b.record;
    });
  }
  return {
    result,
    replay,
    replayError,
    timing: clock === undefined ? null : { totalMs: clock() - t0, ...timing },
  };
}

/**
 * A result for a case that produced no match result of its own (the worker
 * thread died, or the host could not run it). Always a failure; carries the
 * reproduction identity so the case can be re-run with `sim:reproduce`.
 */
export function hostFailureResult(
  cfg: Pick<SimulationMatchConfig, 'caseId' | 'matchId' | 'rulesetId' | 'rulesetHash'>,
  status: Exclude<SimulationStatus, 'COMPLETED'>,
  reason: string,
): MatchSimulationResult {
  const empty = emptyBudget();
  const body = {
    schemaVersion: 1 as const,
    caseId: cfg.caseId,
    matchId: cfg.matchId,
    status,
    failure: { reason, phase: 'UNKNOWN', lastAcceptedStateVersion: 0, lastAction: null },
    result: null,
    firstSeat: null,
    playerTurns: 0,
    decisions: [0, 0] as const,
    deploymentDecisions: 0,
    systemCommands: 0,
    formation: null,
    report: null,
    budget: [empty, emptyBudget()] as const,
    versions: {
      engine: ENGINE_VERSION,
      engineRandom: ENGINE_RANDOM_VERSION,
      aiPolicy: AI_POLICY_VERSION,
      rulesetId: cfg.rulesetId,
      rulesetHash: cfg.rulesetHash,
    },
    detailedDecisions: null,
  };
  return { ...body, digest: computeResultDigest(body) };
}

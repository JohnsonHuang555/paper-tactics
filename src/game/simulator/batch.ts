/**
 * Pure batch layer (Phase 1D.2 §18). `runManifestCase` is the ONLY way a
 * manifest case becomes a match — used identically by the in-process runner
 * (`runExperiment`) and by every worker thread, so single-threaded and
 * parallel modes cannot diverge.
 */
import type { ExperimentConfig, ParsedExperiment } from './experiment-config';
import type { ExperimentManifest, ManifestCase } from './experiment-manifest';
import {
  runHeadlessMatch,
  type MatchRunOutput,
  type RunnerHooks,
  type SimulationMatchConfig,
} from './match-runner';
import { keepReplay, shouldRecord } from './replay-policy';
import type { ResolvedRuleset } from './rulesets';

export interface BatchContext {
  readonly manifest: ExperimentManifest;
  readonly rulesets: ReadonlyMap<string, ResolvedRuleset>;
  readonly execution: ExperimentConfig['execution'];
}

export function batchContext(exp: ParsedExperiment, manifest: ExperimentManifest): BatchContext {
  return {
    manifest,
    rulesets: new Map(exp.rulesets.map((r) => [r.id, r])),
    execution: exp.config.execution,
  };
}

export function matchConfigForCase(
  ctx: BatchContext,
  c: ManifestCase,
  recordReplay: boolean,
): SimulationMatchConfig {
  const rs = ctx.rulesets.get(c.rulesetId);
  if (rs === undefined) throw new RangeError(`unknown ruleset ${c.rulesetId}`);
  const seat = (i: 0 | 1) => {
    const s = c.seats[i];
    const cfg = ctx.manifest.strategyConfigs[s.configKey];
    if (cfg?.deployment.mode !== 'FIXED_COMPOSITION') {
      throw new RangeError(`case ${c.caseId}: seat ${i} has no FIXED_COMPOSITION config`);
    }
    return {
      strategyConfig: cfg,
      agentSeed: s.agentSeed,
      formationId: s.formation,
      expectedComposition: cfg.deployment.composition,
    };
  };
  return {
    caseId: c.caseId,
    matchId: c.matchId,
    matchSeed: c.matchSeed,
    rulesetId: rs.id,
    rulesetHash: rs.hash,
    seats: [seat(0), seat(1)],
    expectedFirstSeat: c.expectedFirstSeat,
    safetyLimits: ctx.execution.safetyLimits,
    diagnostics: ctx.execution.diagnostics,
    recordReplay,
    allowSurrender: ctx.manifest.allowSurrender,
    validateEveryState: ctx.execution.validateEveryState,
    ...(ctx.execution.engagementDiagnostics ? { engagementDiagnostics: true } : {}),
    ...(ctx.execution.endgameDiagnostics ? { endgameDiagnostics: true } : {}),
  };
}

/** Run one case; the replay is dropped unless the replay policy keeps it. */
export function runManifestCase(
  ctx: BatchContext,
  index: number,
  hooks: RunnerHooks = {},
): MatchRunOutput {
  const c = ctx.manifest.cases[index];
  if (c === undefined) throw new RangeError(`case index ${index} out of range`);
  const policy = ctx.execution.replayPolicy;
  const out = runHeadlessMatch(
    matchConfigForCase(ctx, c, shouldRecord(policy)),
    (ctx.rulesets.get(c.rulesetId) as ResolvedRuleset).rules,
    hooks,
  );
  const keep = keepReplay(
    policy,
    { masterSeed: ctx.manifest.masterSeed, experimentId: ctx.manifest.experimentId },
    c.caseId,
    out.result.status,
  );
  return keep ? out : { ...out, replay: null, replayError: null };
}

/** In-process sequential execution (library / tests). Results are in manifest order. */
export function runExperiment(
  ctx: BatchContext,
  indices: readonly number[] = ctx.manifest.cases.map((c) => c.index),
  hooks: RunnerHooks = {},
): MatchRunOutput[] {
  return [...indices].sort((a, b) => a - b).map((i) => runManifestCase(ctx, i, hooks));
}

/**
 * Batch execution of an experiment (Phase 1D.2 §18, §31, §32). Every match is
 * produced by the same pure `runManifestCase` inside worker threads; this
 * module only schedules, persists and reports.
 *
 * Modes: fresh run (refuses an existing checkpoint), RESUME (skip completed
 * cases, identity must match), RETRY FAILED (resume + re-run failed cases),
 * RESTART (delete the experiment directory first).
 */
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { batchContext, matchConfigForCase } from '../../src/game/simulator/batch';
import {
  parseExperimentConfig,
  type ExperimentConfig,
  type ParsedExperiment,
} from '../../src/game/simulator/experiment-config';
import {
  generateManifest,
  type ExperimentManifest,
} from '../../src/game/simulator/experiment-manifest';
import {
  runHeadlessMatch,
  type MatchSimulationResult,
  type MatchTiming,
} from '../../src/game/simulator/match-runner';
import { representativeCases } from '../../src/game/simulator/replay-policy';
import { serializeReplay } from '../../src/game/replay/replay';
import { percentile, mean } from '../../src/game/simulator/statistics/confidence-interval';
import {
  identityMismatches,
  identityOf,
  loadPartialResults,
  PARTIAL_RESULTS,
  readCheckpoint,
  writeCheckpoint,
} from './checkpoint';
import { ensureDir, LineAppender, readJson, safeFileName, writeAtomic, writeJson } from './io';
import { resultsDigest, writeReport } from './report-writer';
import { defaultWorkerCount, WorkerPool } from './worker-pool';

export type RunMode = 'FRESH' | 'RESUME' | 'RETRY_FAILED' | 'RESTART';

export interface RunOptions {
  readonly configPath?: string;
  /** Raw config object (tests); used instead of configPath. */
  readonly config?: unknown;
  readonly outRoot: string;
  readonly mode: RunMode;
  readonly workers?: number;
  /** Run only the first N cases (explicit SUBSET). */
  readonly maxMatches?: number;
  /** Explicit case index range [from, to] (inclusive). */
  readonly caseRange?: readonly [number, number];
  readonly replayMode?: ExperimentConfig['execution']['replayPolicy'];
  readonly diagnostics?: 'SUMMARY' | 'DETAILED';
  /** Refuse manifests larger than this unless a subset is selected (CLI safety). */
  readonly maxCasesWithoutSubset?: number;
  readonly pilot?: boolean;
  readonly log?: (s: string) => void;
  /** TEST-ONLY. */
  readonly testHooks?: {
    readonly crashOnIndex?: number;
    readonly exitOnIndex?: number;
    readonly stopAfter?: number;
  };
}

export interface RunReport {
  readonly dir: string;
  readonly manifest: ExperimentManifest;
  readonly results: ReadonlyMap<number, MatchSimulationResult>;
  readonly targetIndices: readonly number[];
  readonly ranThisSession: number;
  readonly interrupted: boolean;
  readonly resultsDigest: string | null;
  readonly performance: Record<string, unknown>;
}

export function loadExperiment(opts: Pick<RunOptions, 'configPath' | 'config'>): {
  raw: unknown;
  parsed: ParsedExperiment;
  manifest: ExperimentManifest;
} {
  const raw = opts.config ?? readJson(opts.configPath ?? '');
  const p = parseExperimentConfig(raw);
  if (!p.ok) throw new Error(`invalid experiment config:\n  - ${p.issues.join('\n  - ')}`);
  const m = generateManifest(p.experiment);
  if (!m.ok) throw new Error(`invalid manifest:\n  - ${m.issues.join('\n  - ')}`);
  return { raw, parsed: p.experiment, manifest: m.manifest };
}

function peakRssMiB(): number {
  return Math.round(process.resourceUsage().maxRSS / 1024);
}

export async function runBatch(opts: RunOptions): Promise<RunReport> {
  const log = opts.log ?? (() => undefined);
  const { raw, parsed, manifest } = loadExperiment(opts);
  const dir = join(opts.outRoot, safeFileName(manifest.experimentId));
  const execution: ExperimentConfig['execution'] = {
    ...parsed.config.execution,
    ...(opts.replayMode === undefined ? {} : { replayPolicy: opts.replayMode }),
    ...(opts.diagnostics === undefined ? {} : { diagnostics: opts.diagnostics }),
  };
  if (opts.mode === 'RESTART' && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  ensureDir(dir);

  // ---- target cases
  const all = manifest.cases.map((c) => c.index);
  let target = all;
  const maxMatches = opts.maxMatches ?? parsed.config.execution.maxMatches ?? undefined;
  const range = opts.caseRange;
  if (range !== undefined) target = all.filter((i) => i >= range[0] && i <= range[1]);
  else if (maxMatches !== undefined) target = all.slice(0, maxMatches);
  const limit = opts.maxCasesWithoutSubset ?? Infinity;
  if (target.length === all.length && all.length > limit) {
    throw new Error(
      `manifest has ${all.length} cases (> ${limit}); select a subset (--max-matches / --cases) or pass --allow-large to run everything`,
    );
  }

  // ---- checkpoint
  const id = identityOf(manifest);
  const existing = readCheckpoint(dir);
  let results = new Map<number, MatchSimulationResult>();
  if (existing !== null) {
    if (opts.mode === 'FRESH')
      throw new Error(`${dir} already holds a checkpoint: use resume, retry-failed or restart`);
    const bad = identityMismatches(existing, id);
    if (bad.length > 0)
      throw new Error(
        `refusing to mix results of different experiments:\n  - ${bad.join('\n  - ')}`,
      );
    const loaded = loadPartialResults(dir, manifest);
    results = loaded.results;
    if (loaded.droppedTrailingLine)
      log('[sim] ignored a truncated last line in the partial results (interrupted write)');
  } else if (opts.mode === 'RESUME' || opts.mode === 'RETRY_FAILED') {
    throw new Error(`${dir} has no checkpoint to resume`);
  }
  if (opts.mode === 'RETRY_FAILED') {
    const failed = [...results.entries()]
      .filter(([, r]) => r.status !== 'COMPLETED')
      .map(([i]) => i);
    for (const i of failed) results.delete(i);
    // rewrite the partial file without the failed lines (atomic)
    writeAtomic(
      join(dir, PARTIAL_RESULTS),
      [...results.entries()]
        .sort(([a], [b]) => a - b)
        .map(([index, result]) => JSON.stringify({ index, result, timing: null }) + '\n')
        .join(''),
    );
    log(`[sim] retrying ${failed.length} failed case(s)`);
  }
  writeJson(join(dir, 'resolved-config.json'), {
    raw,
    resolved: parsed.config,
    configHash: parsed.configHash,
  });
  writeJson(join(dir, 'manifest.json'), manifest);
  writeCheckpoint(dir, id, 'RUNNING', results);

  const pending = target.filter((i) => !results.has(i));
  const workers = Math.min(
    opts.workers ?? (execution.workers === 'auto' ? defaultWorkerCount() : execution.workers),
    Math.max(1, pending.length),
  );
  log(
    `[sim] ${manifest.experimentId}: ${target.length} target case(s), ${target.length - pending.length} already done, ${pending.length} to run on ${workers} worker(s)`,
  );

  const appender = new LineAppender(join(dir, PARTIAL_RESULTS));
  const timings: MatchTiming[] = [];
  const pool = new WorkerPool(workers, {
    config: raw,
    manifest,
    execution,
    ...(opts.testHooks === undefined ? {} : { testHooks: opts.testHooks }),
  });
  let ran = 0;
  const flags = { interrupted: false };
  const onSignal = () => {
    flags.interrupted = true;
    log('[sim] interrupt: finishing running cases, then saving the checkpoint');
    pool.stop();
  };
  process.once('SIGINT', onSignal);
  const t0 = performance.now();
  let lastCheckpoint = t0;
  let poolStats;
  try {
    poolStats = await pool.run(pending, (r) => {
      results.set(r.index, r.output.result);
      appender.append(
        JSON.stringify({ index: r.index, result: r.output.result, timing: r.output.timing }),
      );
      if (r.output.timing !== null) timings.push(r.output.timing);
      if (r.output.replay !== null) {
        writeAtomic(
          join(dir, 'replays', `${safeFileName(r.output.result.caseId)}.replay.json`),
          serializeReplay(r.output.replay),
        );
      }
      if (r.output.replayError !== null) {
        writeJson(
          join(dir, 'replays', `${safeFileName(r.output.result.caseId)}.replay-error.json`),
          { caseId: r.output.result.caseId, error: r.output.replayError },
        );
      }
      if (r.output.result.status !== 'COMPLETED')
        writeFailure(dir, parsed, manifest, r.index, r.output.result);
      ran += 1;
      const now = performance.now();
      if (now - lastCheckpoint > 2000) {
        writeCheckpoint(dir, id, 'RUNNING', results);
        lastCheckpoint = now;
      }
      if (ran % 25 === 0 || ran === pending.length)
        log(`[sim] ${ran}/${pending.length} (${((now - t0) / 1000).toFixed(1)} s)`);
      if (opts.testHooks?.stopAfter !== undefined && ran >= opts.testHooks.stopAfter) {
        flags.interrupted = true;
        pool.stop();
      }
    });
  } finally {
    process.removeListener('SIGINT', onSignal);
    appender.close();
  }
  const wallMs = performance.now() - t0;
  const complete = target.every((i) => results.has(i));
  writeCheckpoint(dir, id, complete ? 'COMPLETE' : 'INTERRUPTED', results);

  let digest: string | null = null;
  let reportMs = 0;
  let representative = 0;
  if (complete) {
    const tr = performance.now();
    const targetResults = new Map([...results].filter(([i]) => target.includes(i)));
    const w = writeReport(
      dir,
      manifest,
      targetResults,
      parsed.config.reporting.title,
      opts.pilot ?? false,
    );
    digest = w.resultsDigest;
    representative = writeRepresentativeReplays(dir, parsed, manifest, execution, targetResults);
    reportMs = performance.now() - tr;
  }
  const busy = poolStats.busyMsByWorker;
  const totals = timings.map((t) => t.totalMs);
  const sum = (k: keyof MatchTiming) => timings.reduce((s, t) => s + t[k], 0);
  const performanceInfo = {
    note: 'Non-deterministic measurements; never part of any digest.',
    node: process.version,
    platform: `${process.platform}/${process.arch}`,
    workers,
    workerReplacements: poolStats.replacements,
    casesRunThisSession: ran,
    wallMs,
    matchesPerSecond: ran > 0 ? ran / (wallMs / 1000) : null,
    matchRuntimeMs: {
      mean: mean(totals),
      median: percentile(totals, 50),
      p95: percentile(totals, 95),
      max: totals.length > 0 ? Math.max(...totals) : null,
    },
    phaseMs: {
      context: sum('contextMs'),
      decision: sum('decisionMs'),
      execution: sum('executionMs'),
      analytics: sum('analyticsMs'),
      replay: sum('replayMs'),
    },
    reportWritingMs: reportMs,
    representativeReplays: representative,
    workerUtilization:
      busy.length > 0 && wallMs > 0 ? busy.reduce((a, b) => a + b, 0) / (workers * wallMs) : null,
    peakRssMiB: peakRssMiB(),
  };
  writeJson(join(dir, 'performance.json'), performanceInfo);
  log(
    `[sim] ${complete ? 'complete' : 'INTERRUPTED (resume with sim:resume)'}; ${ran} case(s) this session in ${(wallMs / 1000).toFixed(1)} s${digest === null ? '' : `; results digest ${digest.slice(0, 16)}…`}`,
  );
  return {
    dir,
    manifest,
    results,
    targetIndices: target,
    ranThisSession: ran,
    interrupted: flags.interrupted || !complete,
    resultsDigest: digest,
    performance: performanceInfo,
  };
}

/** Minimal reproduction file for one failed case (`sim:reproduce --case <file>`). */
function writeFailure(
  dir: string,
  parsed: ParsedExperiment,
  manifest: ExperimentManifest,
  index: number,
  result: MatchSimulationResult,
): void {
  const c = manifest.cases[index];
  if (c === undefined) return;
  const ctx = batchContext(parsed, manifest);
  const rs = parsed.rulesets.find((r) => r.id === c.rulesetId);
  writeJson(join(dir, 'failures', `${safeFileName(c.caseId)}.json`), {
    kind: 'paper-tactics-simulation-case',
    schemaVersion: 1,
    caseId: c.caseId,
    experimentId: manifest.experimentId,
    manifestHash: manifest.manifestHash,
    versions: result.versions,
    ruleset: { id: rs?.id, hash: rs?.hash, patches: rs?.patches ?? [] },
    matchConfig: matchConfigForCase(ctx, c, true),
    expected: { status: result.status, failure: result.failure, digest: result.digest },
  });
}

/** REPRESENTATIVE replays: deterministic re-run of selected cases; the re-run must reproduce the digest. */
function writeRepresentativeReplays(
  dir: string,
  parsed: ParsedExperiment,
  manifest: ExperimentManifest,
  execution: ExperimentConfig['execution'],
  results: ReadonlyMap<number, MatchSimulationResult>,
): number {
  if (execution.replayPolicy.mode !== 'REPRESENTATIVE') return 0;
  const picks = representativeCases(
    [...results.entries()].map(([index, r]) => ({
      index,
      rulesetId: manifest.cases[index]?.rulesetId ?? '',
      status: r.status,
      reason: r.result?.reason ?? null,
      drawCause: r.report?.drawCause ?? null,
    })),
    parsed.config.reporting.representativePerReason,
  );
  const ctx = batchContext({ ...parsed, config: { ...parsed.config, execution } }, manifest);
  for (const i of picks) {
    const c = manifest.cases[i];
    const rs = parsed.rulesets.find((r) => r.id === c?.rulesetId);
    if (c === undefined || rs === undefined) continue;
    const out = runHeadlessMatch(matchConfigForCase(ctx, c, true), rs.rules);
    const expected = results.get(i);
    if (out.result.digest !== expected?.digest) {
      throw new Error(
        `determinism violation: re-running ${c.caseId} gave a different result digest`,
      );
    }
    if (out.replay !== null) {
      writeAtomic(
        join(dir, 'replays', `${safeFileName(c.caseId)}.replay.json`),
        serializeReplay(out.replay),
      );
    }
  }
  return picks.length;
}

export { resultsDigest };

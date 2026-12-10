/**
 * Batch execution of an experiment (Phase 1D.2 §18, §31, §32). Every match is
 * produced by the same pure `runManifestCase` inside worker threads; this
 * module only schedules, persists and reports.
 *
 * Modes (docs/SIMULATOR_IMPLEMENTATION.md §Resume / Retry / Restart):
 *   FRESH         new directory; refuses an existing checkpoint or results;
 *   RESUME        skip persisted cases (identity must match), repair the
 *                 interrupted JSONL tail, run the rest;
 *   RETRY_FAILED  RESUME + re-run every persisted failure (its old failure
 *                 artifacts are removed first);
 *   RESTART       delete the experiment directory — only after proving it is
 *                 owned by this experiment — and start over.
 *
 * Every run holds the exclusive run lock of its experiment directory. Each
 * worker result is validated (F02), its artifacts are written, and only then
 * is the JSONL line appended (the commit point). Any write / validation /
 * worker-pool failure aborts the pool (all workers terminated), saves an
 * INTERRUPTED checkpoint of the persisted results and rethrows.
 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Ruleset } from '../../src/game/config/ruleset';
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
import { validateSimulationResult } from '../../src/game/simulator/result-validation';
import {
  checkpointCaseIssues,
  identityMismatches,
  identityOf,
  loadPartialResults,
  PARTIAL_RESULTS,
  readCheckpoint,
  writeCheckpoint,
  type PartialLoad,
} from './checkpoint';
import {
  artifactFileName,
  assertDistinctArtifactNames,
  LineAppender,
  readJson,
  writeAtomic,
  writeJson,
} from './io';
import { experimentPaths, prepareExperimentDir, RunLock } from './output-dir';
import { resultsDigest, writeReport } from './report-writer';
import { defaultWorkerCount, WorkerPool, type WorkerFactory } from './worker-pool';
import type { WorkerTestHooks } from './worker-protocol';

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
  /** TEST-ONLY fault injection (never set by the CLI). */
  readonly testHooks?: RunTestHooks;
  /** TEST-ONLY worker factory (fault injection). */
  readonly createWorker?: WorkerFactory;
}

export interface RunTestHooks extends WorkerTestHooks {
  /** Behave like SIGINT after this many results. */
  readonly stopAfter?: number;
  /** Simulated disk write failure (ENOSPC) when committing this case's JSONL line. */
  readonly failResultWriteOnIndex?: number;
  /** Simulated disk write failure when writing this case's replay / failure artifacts. */
  readonly failArtifactWriteOnIndex?: number;
  /** The host result handler throws for this case. */
  readonly throwInResultHandlerOnIndex?: number;
  /** Corrupt this case's result (winner flipped, digest kept) before host validation. */
  readonly tamperResultOnIndex?: number;
}

/** File names of a case's artifacts (Phase 1D.2a F07: readable prefix + hash of the full case id). */
export const artifactNames = (caseId: string) => ({
  replay: artifactFileName(caseId, '.replay.json'),
  replayError: artifactFileName(caseId, '.replay-error.json'),
  failure: artifactFileName(caseId, '.json'),
});

export interface RunReport {
  readonly dir: string;
  readonly manifest: ExperimentManifest;
  readonly results: ReadonlyMap<number, MatchSimulationResult>;
  readonly targetIndices: readonly number[];
  readonly ranThisSession: number;
  readonly interrupted: boolean;
  readonly resultsDigest: string | null;
  readonly performance: Record<string, unknown>;
  /** What resume had to repair or re-run (null for a run without a previous checkpoint). */
  readonly recovery:
    (PartialLoad['recovery'] & { readonly checkpointClaimedButMissing: number }) | null;
}

/** The resolved rules of every ruleset of an experiment (for result validation). */
export const rulesetMap = (parsed: ParsedExperiment): ReadonlyMap<string, Ruleset> =>
  new Map(parsed.rulesets.map((r) => [r.id, r.rules]));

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
  assertDistinctArtifactNames(manifest.cases.map((c) => c.caseId));
  const paths = experimentPaths(opts.outRoot, manifest.experimentId);
  const dir = paths.dir;
  const execution: ExperimentConfig['execution'] = {
    ...parsed.config.execution,
    ...(opts.replayMode === undefined ? {} : { replayPolicy: opts.replayMode }),
    ...(opts.diagnostics === undefined ? {} : { diagnostics: opts.diagnostics }),
  };

  // ---- target cases. A new selection (or none) is checked before anything is touched.
  // Resume / retry without an explicit selection keep the selection of the run they
  // continue; it is read from the directory only AFTER the lock is held and ownership
  // is verified (never a file another process may be rewriting).
  const all = manifest.cases.map((c) => c.index);
  const usesStored =
    (opts.mode === 'RESUME' || opts.mode === 'RETRY_FAILED') &&
    opts.maxMatches === undefined &&
    opts.caseRange === undefined;
  const select = (stored: Selection | null) => {
    const maxMatches =
      opts.maxMatches ?? stored?.maxMatches ?? parsed.config.execution.maxMatches ?? undefined;
    const range = opts.caseRange ?? stored?.caseRange ?? undefined;
    let target = all;
    if (range !== undefined) target = all.filter((i) => i >= range[0] && i <= range[1]);
    else if (maxMatches !== undefined) target = all.slice(0, maxMatches);
    const limit = opts.maxCasesWithoutSubset ?? Infinity;
    if (target.length === all.length && all.length > limit) {
      throw new Error(
        `manifest has ${all.length} cases (> ${limit}); select a subset (--max-matches / --cases) or pass --allow-large to run everything`,
      );
    }
    const selection: Selection = {
      maxMatches: range === undefined ? (maxMatches ?? null) : null,
      caseRange: range ?? null,
    };
    return { target, selection };
  };
  if (!usesStored) select(null); // refuse an accidental full run before taking the lock

  const lock = RunLock.acquire(paths);
  try {
    prepareExperimentDir(paths, opts.mode);
    const { target, selection } = select(usesStored ? storedSelection(dir) : null);
    return await runLocked({
      opts,
      log,
      raw,
      parsed,
      manifest,
      dir,
      execution,
      target,
      all,
      selection,
    });
  } finally {
    lock.release();
  }
}

/** The case selection of a run (persisted in resolved-config.json for resume / retry). */
interface Selection {
  readonly maxMatches: number | null;
  readonly caseRange: readonly [number, number] | null;
}

function storedSelection(dir: string): Selection | null {
  try {
    const rc = readJson(join(dir, 'resolved-config.json')) as { selection?: unknown };
    const sel = rc.selection as Record<string, unknown> | undefined;
    if (sel === undefined) return null;
    const mm: unknown = sel['maxMatches'];
    const cr: unknown = sel['caseRange'];
    const nonNeg = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;
    const okMax = mm === null || nonNeg(mm);
    const okRange = cr === null || (Array.isArray(cr) && cr.length === 2 && cr.every(nonNeg));
    if (!okMax || !okRange) throw new Error('malformed selection');
    return {
      maxMatches: mm,
      caseRange: cr === null ? null : [cr[0] as number, cr[1] as number],
    };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error(`${dir}/resolved-config.json: unreadable case selection`, { cause: e });
  }
}

interface LockedRun {
  readonly opts: RunOptions;
  readonly log: (s: string) => void;
  readonly raw: unknown;
  readonly parsed: ParsedExperiment;
  readonly manifest: ExperimentManifest;
  readonly dir: string;
  readonly execution: ExperimentConfig['execution'];
  readonly target: readonly number[];
  readonly all: readonly number[];
  readonly selection: Selection;
}

async function runLocked(x: LockedRun): Promise<RunReport> {
  const { opts, log, raw, parsed, manifest, dir, execution, target, all, selection } = x;
  const rulesById = rulesetMap(parsed);
  // ---- checkpoint (strictly parsed; JSONL is the source of truth)
  const id = identityOf(manifest);
  const existing = readCheckpoint(dir);
  let results = new Map<number, MatchSimulationResult>();
  let recovery: RunReport['recovery'] = null;
  if (existing !== null) {
    if (opts.mode === 'FRESH')
      throw new Error(`${dir} already holds a checkpoint: use resume, retry-failed or restart`);
    const bad = [...identityMismatches(existing, id), ...checkpointCaseIssues(existing, manifest)];
    if (bad.length > 0)
      throw new Error(
        `refusing to mix results of different experiments:\n  - ${bad.join('\n  - ')}`,
      );
    const loaded = loadPartialResults(dir, manifest, { repair: true, rulesById });
    results = loaded.results;
    const persisted = new Set([...results.values()].map((r) => r.caseId));
    const claimedMissing = existing.completedCaseIds.filter((c) => !persisted.has(c)).length;
    recovery = { ...loaded.recovery, checkpointClaimedButMissing: claimedMissing };
    if (loaded.recovery.droppedTailBytes > 0)
      log(
        `[sim] removed an interrupted write (${loaded.recovery.droppedTailBytes} byte(s)) from the end of ${PARTIAL_RESULTS}`,
      );
    if (loaded.recovery.terminatedLastRecord)
      log(`[sim] added the missing newline after the last complete record of ${PARTIAL_RESULTS}`);
    if (loaded.recovery.duplicateLines > 0)
      log(`[sim] ${loaded.recovery.duplicateLines} identical duplicate line(s) counted once`);
    if (claimedMissing > 0)
      log(
        `[sim] WARNING: the checkpoint lists ${claimedMissing} case(s) that ${PARTIAL_RESULTS} does not hold; they are re-run`,
      );
  } else if (opts.mode === 'RESUME' || opts.mode === 'RETRY_FAILED') {
    throw new Error(`${dir} has no checkpoint to resume`);
  }
  if (opts.mode === 'RETRY_FAILED') {
    const failed = [...results.entries()]
      .filter(([, r]) => r.status !== 'COMPLETED')
      .map(([i]) => i);
    for (const i of failed) {
      const c = manifest.cases[i];
      results.delete(i);
      if (c === undefined) continue;
      // stale artifacts of the old failure must never be reported as current
      const n = artifactNames(c.caseId);
      rmSync(join(dir, 'failures', n.failure), { force: true });
      rmSync(join(dir, 'replays', n.replayError), { force: true });
    }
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
    selection,
  });
  writeJson(join(dir, 'manifest.json'), manifest);
  writeCheckpoint(dir, id, 'RUNNING', results);

  const pending = target.filter((i) => !results.has(i));
  const pendingSet = new Set(pending);
  const workers = Math.min(
    opts.workers ?? (execution.workers === 'auto' ? defaultWorkerCount() : execution.workers),
    Math.max(1, pending.length),
  );
  log(
    `[sim] ${manifest.experimentId}: ${target.length} target case(s), ${target.length - pending.length} already done, ${pending.length} to run on ${workers} worker(s)`,
  );

  const hooks = opts.testHooks;
  const appender = new LineAppender(join(dir, PARTIAL_RESULTS));
  const timings: MatchTiming[] = [];
  const workerHooks: WorkerTestHooks | undefined =
    hooks === undefined
      ? undefined
      : {
          ...(hooks.crashOnIndex === undefined ? {} : { crashOnIndex: hooks.crashOnIndex }),
          ...(hooks.exitOnIndex === undefined ? {} : { exitOnIndex: hooks.exitOnIndex }),
          ...(hooks.initErrorOnWorker === undefined
            ? {}
            : { initErrorOnWorker: hooks.initErrorOnWorker }),
          ...(hooks.wrongIndexOnIndex === undefined
            ? {}
            : { wrongIndexOnIndex: hooks.wrongIndexOnIndex }),
          ...(hooks.duplicateResultOnIndex === undefined
            ? {}
            : { duplicateResultOnIndex: hooks.duplicateResultOnIndex }),
          ...(hooks.hangOnInitWorker === undefined
            ? {}
            : { hangOnInitWorker: hooks.hangOnInitWorker }),
          ...(hooks.hangOnIndex === undefined ? {} : { hangOnIndex: hooks.hangOnIndex }),
          ...(hooks.hangOnStopWorker === undefined
            ? {}
            : { hangOnStopWorker: hooks.hangOnStopWorker }),
        };
  const pool = new WorkerPool(
    workers,
    {
      config: raw,
      manifest,
      execution,
      ...(workerHooks === undefined ? {} : { testHooks: workerHooks }),
    },
    opts.createWorker === undefined ? {} : { createWorker: opts.createWorker },
  );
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
      const c = manifest.cases[r.index];
      if (c === undefined || !pendingSet.has(r.index) || results.has(r.index))
        throw new Error(`result for case ${r.index} was not expected (duplicate or not pending)`);
      let candidate: unknown = r.output.result;
      if (hooks?.tamperResultOnIndex === r.index) candidate = tamper(r.output.result);
      // F02: never trust a worker's result object
      const rules = rulesById.get(c.rulesetId);
      const v = validateSimulationResult(candidate, {
        case: c,
        manifest,
        ...(rules === undefined ? {} : { rules }),
      });
      if (!v.ok) throw new Error(`worker result rejected:\n  - ${v.issues.join('\n  - ')}`);
      const result = v.result;
      if (hooks?.throwInResultHandlerOnIndex === r.index)
        throw new Error('test hook: result handler failure');
      // artifacts first, then the JSONL line (commit point): a crash in between re-runs the case
      if (hooks?.failArtifactWriteOnIndex === r.index)
        throw new Error('ENOSPC: test hook: no space left on device (artifact)');
      const names = artifactNames(c.caseId);
      if (r.output.replay !== null)
        writeAtomic(join(dir, 'replays', names.replay), serializeReplay(r.output.replay));
      if (r.output.replayError !== null)
        writeJson(join(dir, 'replays', names.replayError), {
          caseId: c.caseId,
          error: r.output.replayError,
        });
      if (result.status !== 'COMPLETED') writeFailure(dir, parsed, manifest, r.index, result);
      if (hooks?.failResultWriteOnIndex === r.index)
        throw new Error('ENOSPC: test hook: no space left on device (results)');
      appender.append(JSON.stringify({ index: r.index, result, timing: r.output.timing }));
      results.set(r.index, result);
      if (r.output.timing !== null) timings.push(r.output.timing);
      ran += 1;
      const now = performance.now();
      if (now - lastCheckpoint > 2000) {
        writeCheckpoint(dir, id, 'RUNNING', results);
        lastCheckpoint = now;
      }
      if (ran % 25 === 0 || ran === pending.length)
        log(`[sim] ${ran}/${pending.length} (${((now - t0) / 1000).toFixed(1)} s)`);
      if (hooks?.stopAfter !== undefined && ran >= hooks.stopAfter) {
        flags.interrupted = true;
        pool.stop();
      }
    });
  } catch (e) {
    appender.close();
    try {
      writeCheckpoint(dir, id, 'INTERRUPTED', results); // persisted results only
    } catch {
      /* the original error is more useful */
    }
    log(`[sim] run aborted: ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  } finally {
    process.removeListener('SIGINT', onSignal);
    appender.close();
  }
  const wallMs = performance.now() - t0;
  const complete = target.every((i) => results.has(i));
  const manifestComplete = all.every((i) => results.has(i));
  writeCheckpoint(
    dir,
    id,
    manifestComplete ? 'COMPLETE' : complete ? 'SUBSET_COMPLETE' : 'INTERRUPTED',
    results,
  );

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
      rulesById,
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
    workerForcedShutdowns: poolStats.forcedShutdowns,
    workerUnconfirmedTerminations: poolStats.unconfirmedTerminations,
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
    recovery,
  };
}

/** TEST-ONLY: flip the outcome of a result while keeping its (now stale) digest. */
function tamper(r: MatchSimulationResult): unknown {
  if (r.result?.kind === 'WIN')
    return { ...r, result: { ...r.result, winner: r.result.winner === 0 ? 1 : 0 } };
  return { ...r, playerTurns: r.playerTurns + 1 };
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
  writeJson(join(dir, 'failures', artifactNames(c.caseId).failure), {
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
        join(dir, 'replays', artifactNames(c.caseId).replay),
        serializeReplay(out.replay),
      );
    }
  }
  return picks.length;
}

export { resultsDigest };

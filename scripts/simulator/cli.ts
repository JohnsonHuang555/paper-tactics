/**
 * Paper Tactics simulator CLI (Phase 1D.2 §33). Run with `npm run sim -- <command> …`
 * or the `sim:*` npm scripts. See docs/SIMULATOR_IMPLEMENTATION.md.
 *
 *   validate   --config <file>                      parse + validate config and manifest (no matches)
 *   manifest   --config <file> [--out <dir>]        dry run: write manifest.json + manifest-summary.json
 *   run        --config <file> [--out <dir>] [--workers N] [--max-matches N | --cases A-B]
 *              [--replay-policy MODE[:rate]] [--diagnostics SUMMARY|DETAILED] [--seed N]
 *              [--restart] [--allow-large] [--pilot] [--dry-run]
 *   resume     --checkpoint <experiment dir> [--workers N]
 *   retry-failed --checkpoint <experiment dir> [--workers N]
 *   reproduce  --case <case.json> | --config <file> (--case-index N | --case-id ID)
 *   report     --results <experiment dir>           rebuild summary / CSV / Markdown from stored results
 *   benchmark  [--config <file>] [--out <dir>] [--workers 1,2,4]
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  generateManifest,
  validateManifest,
  type ExperimentManifest,
} from '../../src/game/simulator/experiment-manifest';
import {
  parseExperimentConfig,
  type ReplayPolicy,
} from '../../src/game/simulator/experiment-config';
import { loadPartialResults, readCheckpoint } from './checkpoint';
import { loadExperiment, rulesetMap, runBatch, type RunMode } from './batch-runner';
import { runBenchmark } from './benchmark';
import { artifactFileName, readJson, writeJson } from './io';
import { experimentPaths, inspectExperimentDir, RunLock } from './output-dir';
import { caseFileFor, reproduceCaseFile } from './reproduce';
import { writeReport } from './report-writer';

const LARGE = 1000;

function parseArgs(argv: readonly string[]): { cmd: string; flags: Map<string, string> } {
  const [cmd = 'help', ...rest] = argv;
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i] as string;
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith('--')) flags.set(a.slice(2), 'true');
    else {
      flags.set(a.slice(2), next);
      i += 1;
    }
  }
  return { cmd, flags };
}

const intFlag = (flags: Map<string, string>, k: string): number | undefined => {
  const v = flags.get(k);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`--${k} must be a non-negative integer`);
  return n;
};

function replayFlag(v: string | undefined): ReplayPolicy | undefined {
  if (v === undefined) return undefined;
  const [mode, rate] = v.split(':');
  if (mode === 'SAMPLE_RATE') {
    const r = Number(rate);
    if (!(r > 0 && r <= 1)) throw new Error('--replay-policy SAMPLE_RATE:<rate in (0,1]>');
    return { mode, sampleRate: r };
  }
  if (!['NONE', 'FAILURES_ONLY', 'REPRESENTATIVE', 'ALL'].includes(mode ?? '')) {
    throw new Error(
      '--replay-policy NONE | FAILURES_ONLY | REPRESENTATIVE | SAMPLE_RATE:<rate> | ALL',
    );
  }
  return { mode: mode as ReplayPolicy['mode'] };
}

function configWithSeed(path: string, seed: number | undefined): unknown {
  const raw = readJson(path) as Record<string, unknown>;
  return seed === undefined ? raw : { ...raw, masterSeed: seed };
}

async function main(): Promise<number> {
  const { cmd, flags } = parseArgs(process.argv.slice(2));
  const log = (s: string) => {
    process.stdout.write(`${s}\n`);
  };
  const out = flags.get('out') ?? 'reports';
  switch (cmd) {
    case 'validate': {
      const raw = configWithSeed(need(flags, 'config'), intFlag(flags, 'seed'));
      const p = parseExperimentConfig(raw);
      if (!p.ok) {
        log(`INVALID config:\n  - ${p.issues.join('\n  - ')}`);
        return 1;
      }
      const m = generateManifest(p.experiment);
      if (!m.ok) {
        log(`INVALID manifest:\n  - ${m.issues.join('\n  - ')}`);
        return 1;
      }
      log(
        `OK ${m.manifest.experimentId}: ${m.manifest.cases.length} cases; config ${p.experiment.configHash}; manifest ${m.manifest.manifestHash}`,
      );
      log(JSON.stringify(m.manifest.summary, null, 2));
      return 0;
    }
    case 'manifest': {
      const raw = configWithSeed(need(flags, 'config'), intFlag(flags, 'seed'));
      const { manifest } = loadExperiment({ config: raw });
      const issues = validateManifest(manifest, null);
      const paths = experimentPaths(out, manifest.experimentId);
      const lock = RunLock.acquire(paths);
      try {
        const st = inspectExperimentDir(paths);
        if (st.kind === 'FOREIGN' || (st.kind === 'OWNED' && st.hasCheckpoint))
          throw new Error(
            `refusing to write a dry-run manifest into ${paths.dir}: it ${st.kind === 'FOREIGN' ? st.reason : 'is a run directory'}`,
          );
        writeJson(join(paths.dir, 'manifest.json'), manifest);
        writeJson(join(paths.dir, 'manifest-summary.json'), manifestSummary(manifest, issues));
      } finally {
        lock.release();
      }
      log(
        `dry run: ${manifest.cases.length} cases, ${manifest.summary.duplicateCases} duplicates, manifest ${manifest.manifestHash} → ${paths.dir}`,
      );
      return issues.length === 0 ? 0 : 1;
    }
    case 'run':
    case 'resume':
    case 'retry-failed': {
      let configPath: string | undefined;
      let config: unknown;
      let outRoot = out;
      if (cmd === 'run') {
        configPath = need(flags, 'config');
        config = configWithSeed(configPath, intFlag(flags, 'seed'));
        if (flags.get('dry-run') === 'true') {
          const { manifest } = loadExperiment({ config });
          log(
            `dry run: ${manifest.cases.length} cases validated; manifest ${manifest.manifestHash}; no match executed`,
          );
          return 0;
        }
      } else {
        const dir = need(flags, 'checkpoint');
        const rc = readJson(join(dir, 'resolved-config.json')) as { raw: unknown };
        config = rc.raw;
        outRoot = join(dir, '..');
      }
      const mode: RunMode =
        cmd === 'resume'
          ? 'RESUME'
          : cmd === 'retry-failed'
            ? 'RETRY_FAILED'
            : flags.get('restart') === 'true'
              ? 'RESTART'
              : 'FRESH';
      const range = flags.get('cases');
      let caseRange: [number, number] | undefined;
      if (range !== undefined) {
        const m = /^(\d+)-(\d+)$/.exec(range);
        if (m === null) throw new Error('--cases A-B (inclusive case indices)');
        caseRange = [Number(m[1]), Number(m[2])];
      }
      const workers = intFlag(flags, 'workers');
      const maxMatches = intFlag(flags, 'max-matches');
      const replayMode = replayFlag(flags.get('replay-policy'));
      const diag = flags.get('diagnostics');
      if (diag !== undefined && diag !== 'SUMMARY' && diag !== 'DETAILED')
        throw new Error('--diagnostics SUMMARY | DETAILED');
      const report = await runBatch({
        config,
        outRoot,
        mode,
        ...(workers === undefined ? {} : { workers }),
        ...(maxMatches === undefined ? {} : { maxMatches }),
        ...(caseRange === undefined ? {} : { caseRange }),
        ...(replayMode === undefined ? {} : { replayMode }),
        ...(diag === undefined ? {} : { diagnostics: diag }),
        maxCasesWithoutSubset: flags.get('allow-large') === 'true' ? Infinity : LARGE,
        pilot: flags.get('pilot') === 'true',
        log,
      });
      writeJson(join(outRoot, 'last-run.json'), {
        dir: report.dir,
        resultsDigest: report.resultsDigest,
        interrupted: report.interrupted,
      });
      const failed = [...report.results.values()].filter((r) => r.status !== 'COMPLETED').length;
      if (failed > 0) log(`[sim] ${failed} failed case(s): see ${join(report.dir, 'failures')}`);
      return report.interrupted ? 130 : 0;
    }
    case 'reproduce': {
      const casePath = flags.get('case');
      let path: string;
      if (casePath !== undefined) path = casePath;
      else {
        const idx = intFlag(flags, 'case-index');
        const id = flags.get('case-id');
        const cf = caseFileFor(need(flags, 'config'), {
          ...(idx === undefined ? {} : { index: idx }),
          ...(id === undefined ? {} : { caseId: id }),
        });
        path = join(out, 'reproduce', artifactFileName(cf.caseId, '.json'));
        writeJson(path, cf);
      }
      const r = reproduceCaseFile(path);
      log(
        `${r.result.caseId}: ${r.result.status}${r.result.failure === null ? '' : ` — ${r.result.failure.reason}`}; result ${JSON.stringify(r.result.result)}; turns ${r.result.playerTurns}`,
      );
      log(
        `digest ${r.result.digest}${r.sameDigest === null ? '' : r.sameDigest ? ' (identical to the recorded run)' : ' (DIFFERENT from the recorded run)'}`,
      );
      if (r.replayPath !== null) log(`replay → ${r.replayPath}`);
      return r.sameDigest === false ? 1 : 0;
    }
    case 'report': {
      const dir = need(flags, 'results');
      const rc = readJson(join(dir, 'resolved-config.json')) as { raw: unknown };
      const { manifest: current, parsed: currentParsed } = loadExperiment({ config: rc.raw });
      const rulesById = rulesetMap(currentParsed);
      const stored = readJson(join(dir, 'manifest.json')) as { manifestHash?: unknown };
      if (current.manifestHash !== stored.manifestHash)
        throw new Error('stored manifest differs from the regenerated one (versions changed?)');
      const paths = experimentPaths(join(dir, '..'), current.experimentId);
      const st = inspectExperimentDir(paths);
      if (st.kind !== 'OWNED')
        throw new Error(`${dir} is not an output directory of ${current.experimentId}`);
      const lock = RunLock.acquire(paths);
      try {
        const cp = readCheckpoint(paths.dir);
        // validated loader (identity, structure, statistics, recomputed digests); read-only
        const { results, recovery } = loadPartialResults(paths.dir, current, { rulesById });
        if (recovery.droppedTailBytes > 0)
          log(
            `[sim] ignoring an interrupted write at the end of the results (run resume to repair)`,
          );
        const title =
          (rc.raw as { reporting?: { title?: string } }).reporting?.title ?? current.experimentId;
        const w = writeReport(
          paths.dir,
          current,
          results,
          title,
          flags.get('pilot') === 'true',
          rulesById,
        );
        const n = current.cases.length;
        log(
          `report rebuilt: ${results.size} of ${n} case(s)${results.size < n ? ' (SUBSET)' : ''}; checkpoint ${cp?.state ?? 'absent'}; results digest ${w.resultsDigest}`,
        );
      } finally {
        lock.release();
      }
      return 0;
    }
    case 'benchmark': {
      const config = flags.get('config') ?? 'experiments/configs/benchmark-40.json';
      if (!existsSync(config)) throw new Error(`no such config ${config}`);
      const counts = (flags.get('workers') ?? '1,2,4').split(',').map((x) => Number(x));
      const r = runBenchmark(config, join(out, 'benchmark'), counts, log);
      log(JSON.stringify(r, null, 2));
      return r.deterministicAcrossWorkerCounts ? 0 : 1;
    }
    default:
      log(
        'usage: npm run sim -- <validate|manifest|run|resume|retry-failed|reproduce|report|benchmark> [flags] (see scripts/simulator/cli.ts)',
      );
      return cmd === 'help' ? 0 : 2;
  }
}

function need(flags: Map<string, string>, k: string): string {
  const v = flags.get(k);
  if (v === undefined || v === 'true') throw new Error(`--${k} <value> is required`);
  return v;
}

function manifestSummary(m: ExperimentManifest, issues: readonly string[]) {
  return {
    experimentId: m.experimentId,
    manifestHash: m.manifestHash,
    configHash: m.configHash,
    versions: {
      engine: m.engineVersion,
      engineRandom: m.engineRandomVersion,
      aiPolicy: m.aiPolicyVersion,
      rulesets: m.rulesets,
    },
    summary: m.summary,
    validationIssues: issues,
    firstCase: m.cases[0]?.caseId ?? null,
    lastCase: m.cases[m.cases.length - 1]?.caseId ?? null,
  };
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    process.stderr.write(`[sim] error: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  },
);

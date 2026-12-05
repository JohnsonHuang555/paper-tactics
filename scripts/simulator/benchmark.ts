/**
 * Simulator benchmark (Phase 1D.2 §38). Runs the SAME fixed benchmark
 * manifest with 1, 2 and 4 workers, each in its own child process (so peak
 * RSS is per run), and checks that every run has the same results digest.
 * Measured on this machine only; no thresholds.
 */
import { spawnSync } from 'node:child_process';
import { availableParallelism, cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { readJson, writeJson } from './io';

export interface BenchmarkRun {
  readonly workers: number;
  readonly wallMs: number;
  readonly matches: number;
  readonly matchesPerSecond: number | null;
  readonly matchRuntimeMs: unknown;
  readonly phaseMs: unknown;
  readonly reportWritingMs: number;
  readonly workerUtilization: number | null;
  readonly peakRssMiB: number;
  readonly resultsDigest: string;
  readonly speedup: number | null;
  readonly efficiency: number | null;
}

export function runBenchmark(
  configPath: string,
  outRoot: string,
  workerCounts: readonly number[],
  log: (s: string) => void,
) {
  const cli = new URL('./cli.ts', import.meta.url).pathname;
  const runs: BenchmarkRun[] = [];
  for (const w of workerCounts) {
    const out = join(outRoot, `workers-${w}`);
    log(`[bench] ${w} worker(s)…`);
    const r = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        cli,
        'run',
        '--config',
        configPath,
        '--out',
        out,
        '--workers',
        String(w),
        '--restart',
        '--replay-policy',
        'NONE',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' },
    );
    if (r.status !== 0) throw new Error(`benchmark run with ${w} workers failed:\n${r.stderr}`);
    const expDir = (readJson(join(out, 'last-run.json')) as { dir: string }).dir;
    const perf = readJson(join(expDir, 'performance.json')) as Record<string, unknown>;
    const summary = readJson(join(expDir, 'summary.json')) as { resultsDigest: string };
    runs.push({
      workers: w,
      wallMs: perf['wallMs'] as number,
      matches: perf['casesRunThisSession'] as number,
      matchesPerSecond: perf['matchesPerSecond'] as number | null,
      matchRuntimeMs: perf['matchRuntimeMs'],
      phaseMs: perf['phaseMs'],
      reportWritingMs: perf['reportWritingMs'] as number,
      workerUtilization: perf['workerUtilization'] as number | null,
      peakRssMiB: perf['peakRssMiB'] as number,
      resultsDigest: summary.resultsDigest,
      speedup: null,
      efficiency: null,
    });
  }
  const base = runs.find((r) => r.workers === 1)?.wallMs ?? null;
  const withSpeed = runs.map((r) => ({
    ...r,
    speedup: base === null ? null : base / r.wallMs,
    efficiency: base === null ? null : base / r.wallMs / r.workers,
  }));
  const report = {
    note: 'Measured on this machine; non-deterministic. Worker counts above the CPU count are oversubscribed.',
    machine: {
      cpus: availableParallelism(),
      cpuModel: cpus()[0]?.model ?? 'unknown',
      totalMemGiB: Math.round(totalmem() / 2 ** 30),
      node: process.version,
      platform: `${process.platform}/${process.arch}`,
    },
    configPath,
    deterministicAcrossWorkerCounts: new Set(withSpeed.map((r) => r.resultsDigest)).size === 1,
    runs: withSpeed,
  };
  writeJson(join(outRoot, 'benchmark.json'), report);
  return report;
}

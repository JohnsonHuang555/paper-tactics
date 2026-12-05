/**
 * Fixed-size worker_threads pool (Phase 1D.2 §19). Pull-based dispatch: an
 * idle worker receives the next pending case index. Workers are reused for
 * many matches (never one worker per match). If a worker dies while running a
 * case, that case gets a WORKER_FAILURE result (reproducible with
 * `sim:reproduce`) and the worker is replaced; after too many replacements
 * the pool stops with an error. `stop()` stops dispatching and waits for the
 * cases already running (used for SIGINT: completed results are kept).
 */
import { Worker } from 'node:worker_threads';
import { availableParallelism, freemem } from 'node:os';
import type { ExperimentManifest } from '../../src/game/simulator/experiment-manifest';
import { hostFailureResult, type MatchRunOutput } from '../../src/game/simulator/match-runner';
import { MAX_WORKERS } from '../../src/game/simulator/experiment-config';
import type { WorkerInit, WorkerToHost } from './worker-protocol';

/** Worker threads need the TS loader; add it when the parent was not started with it (e.g. under Vitest). */
function workerExecArgv(): string[] {
  const argv = process.execArgv.filter((a) => !a.startsWith('--inspect'));
  const hasTsx =
    argv.some((a, i) => a === 'tsx' && argv[i - 1] === '--import') || argv.includes('--import=tsx');
  return hasTsx ? argv : [...argv, '--import', 'tsx'];
}

/** Default: CPUs − 1 (≥ 1), at most 8, and at most one worker per ~400 MiB of free memory. */
export function defaultWorkerCount(): number {
  const byCpu = Math.max(1, availableParallelism() - 1);
  const byMem = Math.max(1, Math.floor(freemem() / (400 * 1024 * 1024)));
  return Math.min(8, byCpu, byMem, MAX_WORKERS);
}

export interface PoolResult {
  readonly index: number;
  readonly output: MatchRunOutput;
  readonly workerId: number;
  readonly busyMs: number;
}

export interface PoolStats {
  readonly workers: number;
  readonly replacements: number;
  readonly busyMsByWorker: readonly number[];
}

export class WorkerPool {
  private readonly entry = new URL('./worker-entry.ts', import.meta.url);
  private stopping = false;

  constructor(
    private readonly size: number,
    private readonly init: Omit<WorkerInit, 'type' | 'workerId'>,
    private readonly maxReplacements = Math.max(3, 2 * size),
  ) {
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_WORKERS) {
      throw new RangeError(`worker count must be an integer in [1, ${MAX_WORKERS}]`);
    }
  }

  /** Ask the pool to finish the in-flight cases and dispatch nothing more. */
  stop(): void {
    this.stopping = true;
  }

  run(indices: readonly number[], onResult: (r: PoolResult) => void): Promise<PoolStats> {
    const manifest: ExperimentManifest = this.init.manifest;
    const queue = [...indices];
    let replacements = 0;
    let nextId = 0;
    const busy: number[] = [];
    const live = new Set<Worker>();
    return new Promise<PoolStats>((resolve, reject) => {
      let failed = false;
      const finishIfDone = () => {
        if (live.size === 0 && !failed)
          resolve({ workers: this.size, replacements, busyMsByWorker: busy });
      };
      const spawn = () => {
        const id = nextId;
        nextId += 1;
        busy[id] = 0;
        const w = new Worker(this.entry, { execArgv: workerExecArgv() });
        live.add(w);
        let current: number | null = null;
        let done = false;
        const dispatch = () => {
          const next = this.stopping ? undefined : queue.shift();
          if (next === undefined) {
            done = true;
            w.postMessage({ type: 'stop' });
            return;
          }
          current = next;
          w.postMessage({ type: 'run', index: next });
        };
        w.on('message', (m: WorkerToHost) => {
          if (m.type === 'ready') dispatch();
          else if (m.type === 'init-error') {
            failed = true;
            reject(new Error(`worker ${id} could not initialise: ${m.message}`));
            void w.terminate();
          } else {
            busy[id] = (busy[id] ?? 0) + m.busyMs;
            current = null;
            onResult({ index: m.index, output: m.output, workerId: id, busyMs: m.busyMs });
            dispatch();
          }
        });
        const died = (why: string) => {
          live.delete(w);
          if (done || failed) {
            finishIfDone();
            return;
          }
          if (current !== null) {
            const c = manifest.cases[current];
            if (c !== undefined) {
              const rs = manifest.rulesets.find((r) => r.id === c.rulesetId);
              onResult({
                index: current,
                workerId: id,
                busyMs: 0,
                output: {
                  result: hostFailureResult(
                    {
                      caseId: c.caseId,
                      matchId: c.matchId,
                      rulesetId: c.rulesetId,
                      rulesetHash: rs?.hash ?? '',
                    },
                    'WORKER_FAILURE',
                    `worker ${id} died while running the case: ${why}`,
                  ),
                  replay: null,
                  replayError: null,
                  timing: null,
                },
              });
            }
            current = null;
          }
          if (replacements >= this.maxReplacements) {
            failed = true;
            for (const x of live) void x.terminate();
            reject(new Error(`too many worker failures (${replacements + 1}); last: ${why}`));
            return;
          }
          replacements += 1;
          spawn();
        };
        w.on('error', (e) => {
          died(e.message);
        });
        w.on('exit', (code) => {
          if (live.has(w)) died(`exit code ${code}`);
        });
        w.postMessage({ type: 'init', workerId: id, ...this.init } satisfies WorkerInit);
      };
      const n = Math.min(this.size, Math.max(1, queue.length));
      if (queue.length === 0) {
        resolve({ workers: this.size, replacements: 0, busyMsByWorker: [] });
        return;
      }
      for (let i = 0; i < n; i += 1) spawn();
    });
  }
}

/**
 * Fixed-size worker_threads pool (Phase 1D.2 §19; lifecycle hardened in
 * Phase 1D.2a F03). Pull-based dispatch: an idle worker receives the next
 * pending case index. Workers are reused for many matches.
 *
 * Normal failures (kept from 1D.2): a worker that dies while running a case
 * yields WORKER_FAILURE for that case only and is replaced, up to
 * `maxReplacements`. `stop()` (SIGINT) stops dispatching and waits for the
 * cases already running.
 *
 * Pool failures (1D.2a): worker initialisation failure, a throwing worker
 * factory / constructor, a protocol violation (malformed message, result for
 * a case the worker was not given, duplicate result, wrong case id), a
 * throwing `onResult` (e.g. a disk write failure in the host) or too many
 * replacements all go through ONE idempotent `abort`:
 *   1. mark the pool aborting (no further dispatch);
 *   2. ignore every later message / exit (no further `onResult` call);
 *   3. terminate every live worker and WAIT for the terminations;
 *   4. reject the run promise exactly once with the first error.
 * The promise settles once; results already accepted by `onResult` stay with
 * the caller.
 *
 * Watchdog (Phase 1D.3a): a worker not ready within `initTimeoutMs`, or a case
 * without a result within `caseTimeoutMs`, is retired at once (its later
 * messages / exit are ignored, so a late result is never counted), the case
 * becomes WORKER_FAILURE (`WORKER_CASE_TIMEOUT` / `WORKER_INIT_TIMEOUT` in the
 * reason), the worker is terminated, and only then is a replacement created
 * (within `maxReplacements`). Timers are cleared on result, ready, exit and
 * abort; a run never ends with a pending timer. Whether a case times out
 * depends on the machine: timeouts are not deterministically reproducible.
 *
 * Shutdown watchdog (Phase 1D.3a.1 F04): a worker with nothing left to do is
 * sent 'stop' and must exit within `shutdownTimeoutMs`; otherwise (or if the
 * 'stop' message cannot be posted) it is terminated. Its cases are already
 * delivered, so nothing is re-run, re-recorded or changed; the forced
 * shutdown is reported in `PoolStats.forcedShutdowns`.
 *
 * Unconfirmed termination (Phase 1D.3b Task 1): a `terminate()` that rejects
 * is never treated as a released worker. The pool then HALTS: it dispatches
 * no further case and creates no replacement (the stray worker may still be
 * consuming CPU / memory), lets the cases already running elsewhere finish
 * and deliver, and finally REJECTS with `WorkerTerminationUnconfirmedError`
 * naming the workers — so the batch runner writes an INTERRUPTED checkpoint
 * of every persisted result and the run is resumable once the process is
 * verified clean. The same error (with the cause) ends an abort.
 */
import { Worker } from 'node:worker_threads';

/** A worker whose `terminate()` rejected may still be alive: the pool halted (see the module note). */
export class WorkerTerminationUnconfirmedError extends Error {
  constructor(
    readonly workers: readonly { readonly workerId: number; readonly error: string }[],
    cause?: Error,
  ) {
    super(
      `${cause === undefined ? '' : `${cause.message}; `}worker termination NOT confirmed for worker(s) ${workers
        .map((w) => w.workerId)
        .join(
          ', ',
        )}: dispatch halted, no replacement created; completed results are kept (resume after verifying that no stray worker is running)`,
      cause === undefined ? undefined : { cause },
    );
    this.name = 'WorkerTerminationUnconfirmedError';
  }
}
import { availableParallelism, freemem } from 'node:os';
import type { ExperimentManifest } from '../../src/game/simulator/experiment-manifest';
import { hostFailureResult, type MatchRunOutput } from '../../src/game/simulator/match-runner';
import {
  DEFAULT_WATCHDOG,
  MAX_WORKERS,
  type WatchdogConfig,
} from '../../src/game/simulator/experiment-config';
import type { HostToWorker, WorkerInit } from './worker-protocol';

/** Worker threads need the TS loader; add it when the parent was not started with it (e.g. under Vitest). */
export function workerExecArgv(parent: readonly string[] = process.execArgv): string[] {
  // drop flags that only make sense for the main entry point (debugger, eval input type)
  const argv: string[] = [];
  for (let i = 0; i < parent.length; i += 1) {
    const a = parent[i] as string;
    if (a.startsWith('--inspect') || a.startsWith('--input-type=')) continue;
    if (a === '--input-type') {
      i += 1;
      continue;
    }
    argv.push(a);
  }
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

/** The part of `worker_threads.Worker` the pool uses (injectable for fault-injection tests). */
export interface WorkerLike {
  postMessage(message: HostToWorker): void;
  terminate(): Promise<number>;
  on(event: 'message', listener: (message: unknown) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'exit', listener: (code: number) => void): unknown;
}

export type WorkerFactory = (workerId: number) => WorkerLike;

const ENTRY = new URL('./worker-entry.ts', import.meta.url);
export const threadWorkerFactory: WorkerFactory = () =>
  new Worker(ENTRY, { execArgv: workerExecArgv() });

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
  /** Finished workers that did not exit after 'stop' and were terminated (F04). */
  readonly forcedShutdowns: readonly { readonly workerId: number; readonly reason: string }[];
  /** Workers whose `terminate()` rejected: they may still be alive (never reported as released). */
  readonly unconfirmedTerminations: readonly {
    readonly workerId: number;
    readonly error: string;
  }[];
}

export interface PoolOptions {
  readonly maxReplacements?: number;
  readonly createWorker?: WorkerFactory;
  /** Overrides `init.execution.watchdog` (tests). */
  readonly watchdog?: WatchdogConfig;
}

type SlotState = 'INIT' | 'IDLE' | 'BUSY' | 'DONE' | 'DEAD';
interface Slot {
  readonly id: number;
  readonly w: WorkerLike;
  state: SlotState;
  current: number | null;
  initTimer: ReturnType<typeof setTimeout> | null;
  caseTimer: ReturnType<typeof setTimeout> | null;
  shutdownTimer: ReturnType<typeof setTimeout> | null;
}

const clearTimers = (s: Slot): void => {
  if (s.initTimer !== null) clearTimeout(s.initTimer);
  if (s.caseTimer !== null) clearTimeout(s.caseTimer);
  if (s.shutdownTimer !== null) clearTimeout(s.shutdownTimer);
  s.initTimer = null;
  s.caseTimer = null;
  s.shutdownTimer = null;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export class WorkerPool {
  private stopping = false;
  private readonly maxReplacements: number;
  private readonly createWorker: WorkerFactory;
  private readonly watchdog: WatchdogConfig;

  constructor(
    private readonly size: number,
    private readonly init: Omit<WorkerInit, 'type' | 'workerId'>,
    opts: PoolOptions = {},
  ) {
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_WORKERS) {
      throw new RangeError(`worker count must be an integer in [1, ${MAX_WORKERS}]`);
    }
    this.maxReplacements = opts.maxReplacements ?? Math.max(3, 2 * size);
    this.createWorker = opts.createWorker ?? threadWorkerFactory;
    // `execution` may be partial in fault-injection tests
    const fromInit = (this.init.execution as Partial<typeof this.init.execution> | undefined)
      ?.watchdog;
    this.watchdog = opts.watchdog ?? fromInit ?? DEFAULT_WATCHDOG;
  }

  /** Ask the pool to finish the in-flight cases and dispatch nothing more. */
  stop(): void {
    this.stopping = true;
  }

  run(indices: readonly number[], onResult: (r: PoolResult) => void): Promise<PoolStats> {
    const manifest: ExperimentManifest = this.init.manifest;
    const queue = [...indices];
    const assignable = new Set(indices);
    let replacements = 0;
    let nextId = 0;
    const busy: number[] = [];
    const slots = new Set<Slot>();
    return new Promise<PoolStats>((resolve, reject) => {
      let settled = false;
      let aborting = false;
      /** Workers stopped by the watchdog whose termination is still in progress. */
      const terminating = new Set<Promise<unknown>>();
      const forcedShutdowns: { workerId: number; reason: string }[] = [];
      const unconfirmedTerminations: { workerId: number; error: string }[] = [];
      /** Set once a termination is unconfirmed: no dispatch, no replacement, reject at the end. */
      let halted = false;
      /** terminate() that never rejects; a rejection is RECORDED and halts the pool. */
      const terminateTracked = (w: WorkerLike, workerId: number): Promise<void> =>
        w.terminate().then(
          () => undefined,
          (e: unknown) => {
            halted = true;
            unconfirmedTerminations.push({
              workerId,
              error: e instanceof Error ? e.message : String(e),
            });
          },
        );
      const stats = (): PoolStats => ({
        workers: this.size,
        replacements,
        busyMsByWorker: busy,
        forcedShutdowns,
        unconfirmedTerminations,
      });
      const abort = (error: Error) => {
        if (aborting || settled) return;
        aborting = true;
        const live = [...slots];
        for (const s of live) {
          s.state = 'DEAD';
          clearTimers(s);
        }
        slots.clear();
        void Promise.allSettled([
          ...live.map((s) => terminateTracked(s.w, s.id)),
          ...terminating,
        ]).then(() => {
          if (settled) return;
          settled = true;
          reject(
            unconfirmedTerminations.length === 0
              ? error
              : new WorkerTerminationUnconfirmedError(unconfirmedTerminations, error),
          );
        });
      };
      const finishIfDone = () => {
        if (aborting || settled || slots.size > 0 || terminating.size > 0) return;
        settled = true;
        if (halted) reject(new WorkerTerminationUnconfirmedError(unconfirmedTerminations));
        else resolve(stats());
      };
      /** Hand a result to the caller; a throwing handler aborts the pool. */
      const deliver = (r: PoolResult): boolean => {
        if (aborting || settled) return false;
        try {
          onResult(r);
          return true;
        } catch (e) {
          abort(
            new Error(
              `result handling failed for case ${r.index}: ${e instanceof Error ? e.message : String(e)}`,
              { cause: e },
            ),
          );
          return false;
        }
      };

      /** WORKER_FAILURE for a case whose worker was lost; false if the pool aborted. */
      const failCase = (cur: number, workerId: number, why: string): boolean => {
        const c = manifest.cases[cur];
        if (c === undefined) return true;
        const rs = manifest.rulesets.find((r) => r.id === c.rulesetId);
        return deliver({
          index: cur,
          workerId,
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
              why,
            ),
            replay: null,
            replayError: null,
            timing: null,
          },
        });
      };
      /** After losing a worker: replace it (within the limit) or finish. */
      const replaceOrFinish = (why: string) => {
        if (aborting || settled) return;
        if (queue.length === 0 || this.stopping || halted) {
          finishIfDone();
          return;
        }
        if (replacements >= this.maxReplacements) {
          abort(new Error(`too many worker failures (${replacements + 1}); last: ${why}`));
          return;
        }
        replacements += 1;
        spawn();
      };

      const spawn = () => {
        if (aborting) return;
        const id = nextId;
        nextId += 1;
        busy[id] = 0;
        let w: WorkerLike;
        try {
          w = this.createWorker(id);
        } catch (e) {
          abort(
            new Error(
              `could not start worker ${id}: ${e instanceof Error ? e.message : String(e)}`,
              {
                cause: e,
              },
            ),
          );
          return;
        }
        const slot: Slot = {
          id,
          w,
          state: 'INIT',
          current: null,
          initTimer: null,
          caseTimer: null,
          shutdownTimer: null,
        };
        slots.add(slot);
        /**
         * Watchdog: the slot is retired at once (later messages / exit are ignored, so a
         * late result can never be counted), the case — if any — becomes WORKER_FAILURE,
         * and the replacement is created only AFTER the hung worker was terminated.
         */
        const timedOut = (why: string) => {
          if (slot.state === 'DEAD' || aborting || settled) return;
          clearTimers(slot);
          const cur = slot.current;
          slot.state = 'DEAD';
          slot.current = null;
          slots.delete(slot);
          const t = terminateTracked(w, id);
          terminating.add(t);
          if (cur !== null) failCase(cur, id, `${why} (worker ${id} terminated by the watchdog)`);
          void t.then(() => {
            terminating.delete(t);
            if (aborting || settled) return;
            replaceOrFinish(why);
          });
        };
        slot.initTimer = setTimeout(() => {
          timedOut(
            `WORKER_INIT_TIMEOUT: worker ${id} not ready after ${this.watchdog.initTimeoutMs} ms`,
          );
        }, this.watchdog.initTimeoutMs);
        const violation = (msg: string) => {
          abort(new Error(`worker ${id} protocol violation: ${msg}`));
        };
        /**
         * Shutdown watchdog (F04): a DONE worker that has not exited is terminated. Every
         * case it ran was already delivered: nothing is failed, re-queued or re-recorded.
         */
        const forceShutdown = (why: string) => {
          if (slot.state !== 'DONE' || aborting || settled) return;
          clearTimers(slot);
          slot.state = 'DEAD';
          slots.delete(slot);
          forcedShutdowns.push({ workerId: id, reason: why });
          const t = terminateTracked(w, id);
          terminating.add(t);
          void t.then(() => {
            terminating.delete(t);
            finishIfDone();
          });
        };
        const dispatch = () => {
          if (aborting) return;
          const next = this.stopping || halted ? undefined : queue.shift();
          if (next === undefined) {
            slot.state = 'DONE';
            slot.shutdownTimer = setTimeout(() => {
              forceShutdown(
                `WORKER_SHUTDOWN_TIMEOUT: worker ${id} did not exit ${this.watchdog.shutdownTimeoutMs} ms after 'stop'`,
              );
            }, this.watchdog.shutdownTimeoutMs);
            try {
              w.postMessage({ type: 'stop' });
            } catch (e) {
              forceShutdown(
                `WORKER_STOP_POST_FAILED: ${e instanceof Error ? e.message : String(e)}`,
              );
            }
            return;
          }
          slot.state = 'BUSY';
          slot.current = next;
          slot.caseTimer = setTimeout(() => {
            timedOut(
              `WORKER_CASE_TIMEOUT: case ${next} exceeded ${this.watchdog.caseTimeoutMs} ms`,
            );
          }, this.watchdog.caseTimeoutMs);
          try {
            w.postMessage({ type: 'run', index: next });
          } catch (e) {
            // The case never started: WORKER_FAILURE (re-runnable with retry-failed), worker replaced.
            timedOut(`WORKER_POST_FAILED: ${e instanceof Error ? e.message : String(e)}`);
          }
        };
        w.on('message', (m: unknown) => {
          if (aborting || settled || slot.state === 'DEAD') return; // never dispatch after the end
          if (!isRecord(m) || typeof m['type'] !== 'string') {
            violation('malformed message');
            return;
          }
          if (m['type'] === 'ready') {
            if (slot.state !== 'INIT') violation('unexpected ready');
            else {
              clearTimers(slot);
              slot.state = 'IDLE';
              dispatch();
            }
            return;
          }
          if (m['type'] === 'init-error') {
            abort(new Error(`worker ${id} could not initialise: ${String(m['message'])}`));
            return;
          }
          if (m['type'] !== 'result') {
            violation(`unknown message type ${m['type']}`);
            return;
          }
          const cur = slot.current;
          if (slot.state !== 'BUSY' || cur === null) {
            violation(
              `result for case ${String(m['index'])} while no case is assigned (duplicate?)`,
            );
            return;
          }
          if (m['workerId'] !== id) {
            violation(`result tagged with worker id ${String(m['workerId'])}`);
            return;
          }
          if (m['index'] !== cur) {
            violation(`result index ${String(m['index'])} ≠ assigned case ${cur}`);
            return;
          }
          const c = manifest.cases[cur];
          const out = m['output'];
          if (
            c === undefined ||
            !assignable.has(cur) ||
            !isRecord(out) ||
            !isRecord(out['result']) ||
            out['result']['caseId'] !== c.caseId
          ) {
            violation(`result for case ${cur} does not carry the manifest case id`);
            return;
          }
          const busyMs = typeof m['busyMs'] === 'number' && m['busyMs'] >= 0 ? m['busyMs'] : 0;
          busy[id] = (busy[id] ?? 0) + busyMs;
          clearTimers(slot);
          slot.current = null;
          slot.state = 'IDLE';
          if (
            deliver({ index: cur, output: out as unknown as MatchRunOutput, workerId: id, busyMs })
          )
            dispatch();
        });
        const died = (why: string) => {
          if (slot.state === 'DEAD') return; // 'error' is followed by 'exit': handle once
          clearTimers(slot);
          const wasDone = slot.state === 'DONE';
          const cur = slot.current;
          slot.state = 'DEAD';
          slot.current = null;
          slots.delete(slot);
          if (aborting || settled) return;
          if (wasDone) {
            finishIfDone();
            return;
          }
          if (
            cur !== null &&
            !failCase(cur, id, `worker ${id} died while running the case: ${why}`)
          )
            return;
          replaceOrFinish(why);
        };
        w.on('error', (e: Error) => {
          died(e.message);
        });
        w.on('exit', (code: number) => {
          died(`exit code ${code}`);
        });
        try {
          w.postMessage({ type: 'init', workerId: id, ...this.init } satisfies WorkerInit);
        } catch (e) {
          abort(
            new Error(
              `could not initialise worker ${id}: ${e instanceof Error ? e.message : String(e)}`,
              {
                cause: e,
              },
            ),
          );
        }
      };
      if (queue.length === 0) {
        settled = true;
        resolve(stats());
        return;
      }
      const n = Math.min(this.size, queue.length);
      for (let i = 0; i < n; i += 1) spawn(); // spawn() is a no-op once the pool aborts
    });
  }
}

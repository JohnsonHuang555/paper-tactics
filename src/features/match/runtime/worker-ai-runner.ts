/**
 * WorkerAiRunner (Phase 3A.1 F02 / F06) — AI decisions in a dedicated worker, with recovery.
 *
 * Platform-free: the worker is reached through `AiWorkerPort` (the browser passes a real Web
 * Worker, tests pass a fake), time through the injected scheduler.
 *
 * Every request is kept WITH its callback until it is answered, cancelled or disposed:
 * - worker cannot start / postMessage throws / `error` / `messageerror` / malformed answer /
 *   watchdog → the worker is terminated and EVERY unanswered request is handed to the inline
 *   runner (same request = same AgentRandomState input, so the agent RNG never advances twice;
 *   the dead worker's late answers are ignored, so nothing is submitted twice);
 * - a cancelled request is removed from the table, so it can never be revived by a fallback;
 * - each request owns at most one live timer (watchdog OR minimum-display delay), all cleared
 *   on cancel / dispose; `onResult` is never called after cancel / dispose.
 *
 * The watchdog is a TECHNICAL fault guard, not a game timer: BASELINE_1D1B decides in
 * ~30–105 ms on high-branch boards and the slowest benchmarked strategy (TACTICAL) peaks at
 * ~760 ms (docs/AI_BENCHMARK_REPORT.md), so 10 s means "the worker is broken", even on slow
 * phones. Turn deadlines stay with the TimerController.
 */
import {
  InlineAiRunner,
  isAiDecisionResponse,
  type AiDecisionRequest,
  type AiDecisionResponse,
  type AiRunner,
} from './ai-runner';
import type { Clock, Scheduler, TimerHandle } from './time-source';

/** The part of a Web Worker the runner uses. */
export interface AiWorkerPort {
  postMessage(message: AiDecisionRequest): void;
  terminate(): void;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessageerror: ((event: unknown) => void) | null;
}

export const AI_WATCHDOG_MS = 10_000;
export const AI_MIN_DISPLAY_MS = 350;

export interface WorkerAiRunnerOptions {
  readonly time: Clock & Scheduler;
  /** Creates the worker; may throw (no Worker support, CSP, bundling problem…). */
  readonly createWorker: () => AiWorkerPort;
  /** Minimum time a decision appears to take (UI pacing only). */
  readonly minDisplayMs?: number;
  readonly watchdogMs?: number;
}

export type AiRunnerMode = 'WORKER' | 'INLINE';
export type WorkerFailure =
  'START' | 'POST_MESSAGE' | 'ERROR' | 'MESSAGE_ERROR' | 'MALFORMED' | 'WATCHDOG';

interface Entry {
  readonly req: AiDecisionRequest;
  readonly onResult: (res: AiDecisionResponse) => void;
  readonly startedAt: number;
  via: AiRunnerMode;
  answered: boolean;
  watchdog: TimerHandle | null;
  delay: TimerHandle | null;
}

export class WorkerAiRunner implements AiRunner {
  private worker: AiWorkerPort | null = null;
  private readonly fallback: InlineAiRunner;
  private readonly pending = new Map<number, Entry>();
  private readonly time: Clock & Scheduler;
  private readonly minDisplayMs: number;
  private readonly watchdogMs: number;
  private disposed = false;
  /** Failures seen (diagnostics / tests). */
  readonly failures: WorkerFailure[] = [];

  constructor(options: WorkerAiRunnerOptions) {
    this.time = options.time;
    this.minDisplayMs = options.minDisplayMs ?? AI_MIN_DISPLAY_MS;
    this.watchdogMs = options.watchdogMs ?? AI_WATCHDOG_MS;
    this.fallback = new InlineAiRunner(options.time, this.minDisplayMs);
    try {
      const w = options.createWorker();
      w.onmessage = (e) => {
        this.onAnswer(e.data);
      };
      w.onerror = () => {
        this.fail('ERROR');
      };
      w.onmessageerror = () => {
        this.fail('MESSAGE_ERROR');
      };
      this.worker = w;
    } catch {
      this.failures.push('START');
    }
  }

  get mode(): AiRunnerMode {
    return this.worker === null ? 'INLINE' : 'WORKER';
  }

  /** Live timers + inline tasks owned by this runner (tests: nothing leaks). */
  get pendingCount(): number {
    return this.pending.size;
  }

  request(req: AiDecisionRequest, onResult: (res: AiDecisionResponse) => void): void {
    if (this.disposed || this.pending.has(req.requestId)) return;
    const entry: Entry = {
      req,
      onResult,
      startedAt: this.time.now(),
      via: 'WORKER',
      answered: false,
      watchdog: null,
      delay: null,
    };
    this.pending.set(req.requestId, entry);
    const w = this.worker;
    if (w === null) {
      this.toInline(entry);
      return;
    }
    try {
      w.postMessage(req);
    } catch {
      this.fail('POST_MESSAGE'); // moves this entry (and any other) to the inline runner
      return;
    }
    entry.watchdog = this.time.setTimer(() => {
      entry.watchdog = null;
      if (this.pending.get(req.requestId) === entry && !entry.answered) this.fail('WATCHDOG');
    }, this.watchdogMs);
  }

  cancel(requestId: number): void {
    const e = this.pending.get(requestId);
    if (e === undefined) return;
    this.pending.delete(requestId);
    this.clearTimers(e);
    this.fallback.cancel(requestId);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const e of this.pending.values()) this.clearTimers(e);
    this.pending.clear();
    this.fallback.dispose();
    this.terminate();
  }

  private onAnswer(data: unknown): void {
    if (this.disposed) return;
    // F08: the full response shape (incl. a valid nextRandomState) is checked BEFORE anything
    // is delivered; a bad message is a broken worker → every unanswered request goes inline,
    // so a malformed answer can never reach (or pollute) the agent RNG.
    if (!isAiDecisionResponse(data)) {
      this.fail('MALFORMED');
      return;
    }
    const e = this.pending.get(data.requestId);
    // unknown / cancelled / already moved to the inline runner / already answered → ignore
    if (e === undefined || e.via !== 'WORKER' || e.answered) return;
    e.answered = true;
    this.clearTimers(e);
    const res = data;
    const wait = Math.max(0, this.minDisplayMs - (this.time.now() - e.startedAt));
    e.delay = this.time.setTimer(() => {
      e.delay = null;
      this.deliver(e, res);
    }, wait);
  }

  private deliver(e: Entry, res: AiDecisionResponse): void {
    if (this.disposed || this.pending.get(e.req.requestId) !== e) return;
    this.pending.delete(e.req.requestId);
    e.onResult(res);
  }

  /** Worker broken: terminate it and hand every unanswered request to the inline runner. */
  private fail(reason: WorkerFailure): void {
    this.failures.push(reason);
    this.terminate();
    for (const e of [...this.pending.values()]) {
      if (e.via === 'WORKER' && !e.answered) {
        this.clearTimers(e);
        this.toInline(e);
      }
    }
  }

  private toInline(e: Entry): void {
    e.via = 'INLINE';
    this.fallback.request(e.req, (res) => {
      this.deliver(e, res);
    });
  }

  private terminate(): void {
    const w = this.worker;
    this.worker = null;
    if (w === null) return;
    w.onmessage = null;
    w.onerror = null;
    w.onmessageerror = null;
    try {
      w.terminate();
    } catch {
      // already gone
    }
  }

  private clearTimers(e: Entry): void {
    if (e.watchdog !== null) this.time.clearTimer(e.watchdog);
    if (e.delay !== null) this.time.clearTimer(e.delay);
    e.watchdog = null;
    e.delay = null;
  }
}

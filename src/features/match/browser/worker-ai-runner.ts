/**
 * Browser AI runner: decisions run in a dedicated Web Worker so AI search never blocks the
 * main thread. Same contract as InlineAiRunner:
 * - cancel(requestId) → its answer is dropped here; dispose() terminates the worker;
 * - answers for unknown / cancelled ids are ignored (the controller also re-checks the
 *   match generation and view version before applying anything);
 * - if the worker cannot start (or crashes), requests fall back to the inline runner.
 */
import {
  InlineAiRunner,
  type AiDecisionRequest,
  type AiDecisionResponse,
  type AiRunner,
} from '../runtime/ai-runner';
import type { Scheduler } from '../runtime/time-source';

export type AiRunnerKind = 'WORKER' | 'INLINE';

export class WorkerAiRunner implements AiRunner {
  private worker: Worker | null = null;
  private readonly fallback: InlineAiRunner;
  private readonly pending = new Map<number, (res: AiDecisionResponse) => void>();
  private disposed = false;
  /** Minimum time an AI decision appears to take (UI pacing only). */
  private readonly minDelayMs: number;
  private readonly scheduler: Scheduler;
  kind: AiRunnerKind = 'WORKER';

  constructor(scheduler: Scheduler, minDelayMs = 350) {
    this.scheduler = scheduler;
    this.minDelayMs = minDelayMs;
    this.fallback = new InlineAiRunner(scheduler, minDelayMs);
    try {
      this.worker = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<AiDecisionResponse>) => {
        this.onAnswer(e.data);
      };
      this.worker.onerror = () => {
        this.toInline();
      };
    } catch {
      this.toInline();
    }
  }

  request(req: AiDecisionRequest, onResult: (res: AiDecisionResponse) => void): void {
    if (this.disposed) return;
    if (this.worker === null) {
      this.fallback.request(req, onResult);
      return;
    }
    const started = performance.now();
    this.pending.set(req.requestId, (res) => {
      const wait = Math.max(0, this.minDelayMs - (performance.now() - started));
      this.scheduler.setTimer(() => {
        if (!this.disposed) onResult(res);
      }, wait);
    });
    this.worker.postMessage(req);
  }

  cancel(requestId: number): void {
    this.pending.delete(requestId);
    this.fallback.cancel(requestId);
  }

  dispose(): void {
    this.disposed = true;
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
    this.fallback.dispose();
  }

  private onAnswer(res: AiDecisionResponse): void {
    const cb = this.pending.get(res.requestId);
    if (cb === undefined || this.disposed) return; // cancelled / stale
    this.pending.delete(res.requestId);
    cb(res);
  }

  private toInline(): void {
    this.worker?.terminate();
    this.worker = null;
    this.kind = 'INLINE';
    // nothing in flight can be answered by the dead worker: the controller re-requests on its next change
    this.pending.clear();
  }
}

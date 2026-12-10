/**
 * Phase 3A.1 F02 / F06: WorkerAiRunner fault injection with a fake worker + fake scheduler.
 * Includes crashes AFTER the worker received (started processing) the request.
 */
import { describe, expect, it } from 'vitest';
import {
  decide,
  InlineAiRunner,
  type AiDecisionRequest,
  type AiDecisionResponse,
} from '../../../src/features/match/runtime/ai-runner';
import { LocalMatchController } from '../../../src/features/match/runtime/local-match-controller';
import { ManualTimeSource } from '../../../src/features/match/runtime/time-source';
import {
  AI_WATCHDOG_MS,
  WorkerAiRunner,
  type AiWorkerPort,
} from '../../../src/features/match/runtime/worker-ai-runner';
import { counterEntropy, deploy, ManualAiRunner, SEEDS, setup } from './runtime-helpers';

class FakeWorker implements AiWorkerPort {
  readonly posted: AiDecisionRequest[] = [];
  terminated = false;
  throwOnPost = false;
  /** Crash right after receiving a message (inside postMessage's turn: "while processing"). */
  crashOnReceive = false;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onmessageerror: ((event: unknown) => void) | null = null;
  postMessage(message: AiDecisionRequest): void {
    if (this.throwOnPost) throw new Error('DataCloneError');
    this.posted.push(message);
    if (this.crashOnReceive) queueMicrotask(() => this.onerror?.(new Error('crash')));
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(i: number, data?: unknown): void {
    const req = this.posted[i];
    if (req === undefined) throw new Error('no message');
    this.onmessage?.({ data: data ?? decide(req) });
  }
}

/** One real AI request (deployment of seat 1) to feed the runner. */
function realRequest(): AiDecisionRequest {
  const ai = new ManualAiRunner();
  const t = setup({ aiRunner: ai });
  t.ctrl.startMatch({ seeds: SEEDS });
  const r = ai.requests[0]?.req;
  if (r === undefined) throw new Error('request');
  return r;
}

function make(worker: FakeWorker | (() => never) = new FakeWorker()) {
  const time = new ManualTimeSource(0);
  const w = worker instanceof FakeWorker ? worker : null;
  const runner = new WorkerAiRunner({
    time,
    createWorker: worker instanceof FakeWorker ? () => worker : worker,
  });
  const got: AiDecisionResponse[] = [];
  const req = realRequest();
  const onResult = (r: AiDecisionResponse) => got.push(r);
  return { time, runner, worker: w, got, req, onResult };
}

describe('WorkerAiRunner: normal path and timers (F06)', () => {
  it('answers once after the minimum display delay; no timer left behind', () => {
    const t = make();
    t.runner.request(t.req, t.onResult);
    expect(t.worker?.posted).toHaveLength(1);
    t.time.advance(100);
    t.worker?.reply(0);
    expect(t.got).toEqual([]); // 350 ms pacing
    t.time.advance(249);
    expect(t.got).toEqual([]);
    t.time.advance(1);
    expect(t.got).toEqual([decide(t.req)]);
    expect(t.runner.pendingCount).toBe(0);
    expect(t.time.pending).toBe(0);
    t.worker?.reply(0); // duplicate worker message: ignored
    t.time.advance(1_000);
    expect(t.got).toHaveLength(1);
  });

  it('cancel before the answer, and during the display delay: onResult never runs', () => {
    const t = make();
    t.runner.request(t.req, t.onResult);
    t.runner.cancel(t.req.requestId);
    t.worker?.reply(0);
    t.time.advance(AI_WATCHDOG_MS * 2);
    t.runner.request({ ...t.req, requestId: 2 }, t.onResult);
    t.worker?.reply(1);
    t.runner.cancel(2); // inside the 350 ms delay
    t.time.advance(1_000);
    expect(t.got).toEqual([]);
    expect(t.time.pending).toBe(0);
  });

  it('dispose terminates the worker and clears every timer and callback', () => {
    const t = make();
    t.runner.request(t.req, t.onResult);
    t.runner.request({ ...t.req, requestId: 2 }, t.onResult);
    t.worker?.reply(0);
    t.runner.dispose();
    expect(t.worker?.terminated).toBe(true);
    expect(t.time.pending).toBe(0);
    t.worker?.reply(1);
    t.time.advance(60_000);
    t.runner.request({ ...t.req, requestId: 3 }, t.onResult); // ignored after dispose
    t.time.advance(60_000);
    expect(t.got).toEqual([]);
  });
});

describe('WorkerAiRunner: failure recovery (F02)', () => {
  it('worker cannot start → inline runner', () => {
    const t = make(() => {
      throw new Error('no Worker');
    });
    expect(t.runner.mode).toBe('INLINE');
    expect(t.runner.failures).toEqual(['START']);
    t.runner.request(t.req, t.onResult);
    t.time.advance(350);
    expect(t.got).toEqual([decide(t.req)]);
  });

  it('crash AFTER the worker received the request → fallback answers exactly once', async () => {
    const w = new FakeWorker();
    w.crashOnReceive = true;
    const t = make(w);
    t.runner.request(t.req, t.onResult);
    expect(w.posted).toHaveLength(1); // the worker had the request
    await Promise.resolve(); // the crash happens while it is processing
    expect(w.terminated).toBe(true);
    expect(t.runner.mode).toBe('INLINE');
    expect(t.runner.failures).toEqual(['ERROR']);
    t.time.advance(350);
    expect(t.got).toEqual([decide(t.req)]);
    w.reply(0); // a late message from the dead worker cannot answer twice
    t.time.advance(1_000);
    expect(t.got).toHaveLength(1);
    expect(t.time.pending).toBe(0);
  });

  it('a request already answered (in its display delay) is not re-run when the worker crashes', () => {
    const w = new FakeWorker();
    const t = make(w);
    t.runner.request(t.req, t.onResult);
    t.runner.request({ ...t.req, requestId: 2 }, t.onResult);
    w.reply(0); // #1 answered, waiting for its display delay
    w.onerror?.(new Error('crash')); // #2 still unanswered
    t.time.advance(350);
    expect(t.got.map((r) => r.requestId).sort()).toEqual([2, t.req.requestId].sort());
    expect(t.got).toHaveLength(2);
  });

  for (const [name, inject] of [
    ['postMessage throws', (w: FakeWorker) => (w.throwOnPost = true)],
    [
      'messageerror',
      (w: FakeWorker) => {
        queueMicrotask(() => {
          w.onmessageerror?.({});
        });
      },
    ],
    [
      'malformed answer',
      (w: FakeWorker) => {
        queueMicrotask(() => {
          w.onmessage?.({ data: 42 });
        });
      },
    ],
  ] as const) {
    it(`${name} → recovers through the inline runner`, async () => {
      const w = new FakeWorker();
      const t = make(w);
      inject(w);
      t.runner.request(t.req, t.onResult);
      await Promise.resolve();
      expect(t.runner.mode).toBe('INLINE');
      t.time.advance(350);
      expect(t.got).toEqual([decide(t.req)]);
    });
  }

  it('watchdog: a worker that never answers is replaced after 10 s (technical guard)', () => {
    const w = new FakeWorker();
    const t = make(w);
    t.runner.request(t.req, t.onResult);
    t.time.advance(AI_WATCHDOG_MS - 1);
    expect(t.runner.mode).toBe('WORKER');
    t.time.advance(1);
    expect(t.runner.failures).toEqual(['WATCHDOG']);
    expect(w.terminated).toBe(true);
    t.time.advance(350);
    expect(t.got).toEqual([decide(t.req)]);
  });

  it('a cancelled request is not revived by a later crash', () => {
    const w = new FakeWorker();
    const t = make(w);
    t.runner.request(t.req, t.onResult);
    t.runner.cancel(t.req.requestId);
    w.onerror?.(new Error('crash'));
    t.time.advance(10_000);
    expect(t.got).toEqual([]);
  });

  it('an AI exception becomes an explicit failure (the controller then takes a safe action)', () => {
    const bad: AiDecisionRequest = { ...realRequest() };
    Object.defineProperty(bad, 'context', {
      get() {
        throw new Error('boom');
      },
    });
    expect(decide(bad)).toMatchObject({ ok: false, reason: 'AI_ERROR' });
    const time = new ManualTimeSource();
    const got: AiDecisionResponse[] = [];
    new InlineAiRunner(time, 0).request(bad, (r) => got.push(r));
    time.flush();
    expect(got[0]).toMatchObject({ ok: false });
  });
});

describe('controller + crashing worker (不限時 never stalls; RNG and actions not duplicated)', () => {
  it('every worker crashes on receipt → the match proceeds exactly like the inline runner', async () => {
    const run = async (useWorker: boolean) => {
      const time = new ManualTimeSource(0);
      const workers: FakeWorker[] = [];
      const runner = useWorker
        ? new WorkerAiRunner({
            time,
            minDisplayMs: 0,
            createWorker: () => {
              const w = new FakeWorker();
              w.crashOnReceive = true;
              workers.push(w);
              return w;
            },
          })
        : new InlineAiRunner(time, 0);
      const ctrl = new LocalMatchController({
        time,
        entropy: counterEntropy(),
        aiRunner: runner,
        devDiagnostics: true,
      });
      ctrl.startMatch({ seeds: SEEDS, turnTime: { kind: 'UNLIMITED' } });
      for (let i = 0; i < 40; i += 1) {
        await Promise.resolve();
        time.flush();
      }
      deploy(ctrl, 0);
      time.advance(3_000);
      for (let i = 0; i < 40; i += 1) {
        await Promise.resolve();
        time.flush();
      }
      return {
        view: JSON.stringify(ctrl.getSnapshot(0).view),
        diag: ctrl.getDevDiagnostics(),
        crashed: workers.filter((w) => w.terminated).length,
      };
    };
    const inline = await run(false);
    const worker = await run(true);
    expect(worker.crashed).toBe(1);
    expect(worker.view).toBe(inline.view); // identical game → no extra RNG step, no double action
    expect(worker.diag?.rejectedAiActions).toBe(0);
    expect(worker.diag?.staleAiResults).toBe(0);
    expect(worker.view).toContain('"phase":"BATTLE"');
  });
});

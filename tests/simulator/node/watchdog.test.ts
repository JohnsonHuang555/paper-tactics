/**
 * Phase 1D.3a — worker watchdog (former 1D.2b F11): initialisation and
 * per-case timeouts, timer cleanup, races with results / exits, replacement
 * limit, abort, stop, and real hung worker threads (busy loops that only
 * `terminate()` can stop). Timeouts depend on the machine: the tests use hangs
 * that never finish, never a "slow but finishing" case.
 */
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runBatch, type RunOptions } from '../../../scripts/simulator/batch-runner';
import { reproduceCaseFile } from '../../../scripts/simulator/reproduce';
import {
  threadWorkerFactory,
  WorkerPool,
  WorkerTerminationUnconfirmedError,
  type WorkerLike,
} from '../../../scripts/simulator/worker-pool';
import { readCheckpoint } from '../../../scripts/simulator/checkpoint';
import type { HostToWorker } from '../../../scripts/simulator/worker-protocol';
import {
  DEFAULT_WATCHDOG,
  parseExperimentConfig,
} from '../../../src/game/simulator/experiment-config';
import { manifestOf, quickConfig } from '../helpers';

const root = mkdtempSync(join(tmpdir(), 'sim-wd-'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});
let n = 0;
const out = () => join(root, `o-${(n += 1)}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;

type Behaviour = (w: FakeWorker, m: HostToWorker) => void;
class FakeWorker extends EventEmitter implements WorkerLike {
  terminated = false;
  terminatedAt = -1;
  constructor(
    readonly id: number,
    private readonly behave: Behaviour,
    private readonly rogue = false,
    private readonly terminateDelayMs = 0,
  ) {
    super();
  }
  postMessage(m: HostToWorker): void {
    setImmediate(() => {
      if (!this.terminated || this.rogue) this.behave(this, m);
    });
  }
  terminate(): Promise<number> {
    if (this.terminated) return Promise.resolve(1);
    this.terminated = true;
    return new Promise((resolve) =>
      setTimeout(() => {
        this.terminatedAt = performance.now();
        this.emit('exit', 1);
        resolve(1);
      }, this.terminateDelayMs),
    );
  }
  reply(m: unknown): void {
    if (!this.terminated || this.rogue) this.emit('message', m);
  }
  die(code: number): void {
    if (this.terminated && !this.rogue) return;
    this.terminated = true;
    this.emit('exit', code);
  }
}

const { manifest } = manifestOf(quickConfig());
const idx = manifest.cases.map((c) => c.index);
const init = {
  config: quickConfig(),
  manifest,
  execution: { workers: 1, replayPolicy: { mode: 'NONE' } },
} as never;
const result = (w: FakeWorker, index: number) => ({
  type: 'result',
  workerId: w.id,
  index,
  output: { result: { caseId: manifest.cases[index]?.caseId, status: 'COMPLETED' } },
  busyMs: 1,
});
const ok: Behaviour = (w, m) => {
  if (m.type === 'init') w.reply({ type: 'ready', workerId: w.id });
  else if (m.type === 'run') w.reply(result(w, m.index));
  else w.die(0);
};

describe('watchdog: worker pool (fault injection)', { timeout: 60_000 }, () => {
  const pool = (
    size: number,
    behave: (id: number) => Behaviour,
    made: FakeWorker[],
    o: {
      init?: number;
      caseMs?: number;
      shutdownMs?: number;
      max?: number;
      rogue?: boolean;
      termDelay?: number;
      make?: (id: number, behave: Behaviour) => FakeWorker;
    } = {},
    created: number[] = [],
  ) =>
    new WorkerPool(size, init, {
      watchdog: {
        initTimeoutMs: o.init ?? 200,
        caseTimeoutMs: o.caseMs ?? 200,
        shutdownTimeoutMs: o.shutdownMs ?? 200,
      },
      ...(o.max === undefined ? {} : { maxReplacements: o.max }),
      createWorker: (id) => {
        created.push(performance.now());
        const w =
          o.make?.(id, behave(id)) ??
          new FakeWorker(id, behave(id), o.rogue ?? false, o.termDelay ?? 0);
        made.push(w);
        return w;
      },
    });

  it('defaults are 30 s / 120 s / 10 s (shutdown) and configurable; the watchdog is not part of the experiment identity', () => {
    expect(DEFAULT_WATCHDOG).toEqual({
      initTimeoutMs: 30_000,
      caseTimeoutMs: 120_000,
      shutdownTimeoutMs: 10_000,
    });
    const a = parseExperimentConfig(quickConfig());
    const b = parseExperimentConfig(
      quickConfig({
        execution: { workers: 1, watchdog: { initTimeoutMs: 1000, caseTimeoutMs: 5000 } },
      }),
    );
    if (!a.ok || !b.ok) throw new Error('config');
    expect(b.experiment.config.execution.watchdog).toEqual({
      initTimeoutMs: 1000,
      caseTimeoutMs: 5000,
      shutdownTimeoutMs: 10_000,
    });
    expect(b.experiment.configHash).toBe(a.experiment.configHash);
    const c = parseExperimentConfig(
      quickConfig({ execution: { workers: 1, watchdog: { shutdownTimeoutMs: 750 } } }),
    );
    if (!c.ok) throw new Error('config');
    expect(c.experiment.config.execution.watchdog.shutdownTimeoutMs).toBe(750);
    expect(c.experiment.configHash).toBe(a.experiment.configHash);
    for (const bad of [
      { caseTimeoutMs: 0 },
      { initTimeoutMs: -1 },
      { caseTimeoutMs: 1.5 },
      { shutdownTimeoutMs: 10 },
      { shutdownTimeoutMs: 600_001 },
      { x: 1 },
    ]) {
      const p = parseExperimentConfig(quickConfig({ execution: { watchdog: bad } }));
      expect(p.ok).toBe(false);
    }
  });

  it('normal run: every timer is cleared (no Timeout handle left)', async () => {
    const before = timers();
    const made: FakeWorker[] = [];
    const seen: number[] = [];
    await pool(3, () => ok, made).run(idx, (r) => seen.push(r.index));
    expect(seen.sort((a, b) => a - b)).toEqual(idx);
    await sleep(10);
    expect(timers()).toBeLessThanOrEqual(before);
  });

  it('a hung case → WORKER_FAILURE (WORKER_CASE_TIMEOUT) once; the replacement starts only after the termination', async () => {
    const made: FakeWorker[] = [];
    const created: number[] = [];
    const status = new Map<number, string>();
    const behave: Behaviour = (w, m) => {
      if (m.type === 'run' && m.index === 3) return; // never answers
      ok(w, m);
    };
    const s = await pool(1, () => behave, made, { caseMs: 80, termDelay: 40 }, created).run(
      idx,
      (r) => {
        expect(status.has(r.index)).toBe(false);
        status.set(r.index, `${r.output.result.status} ${r.output.result.failure?.reason ?? ''}`);
      },
    );
    expect(status.size).toBe(24);
    expect(status.get(3)).toMatch(/WORKER_FAILURE WORKER_CASE_TIMEOUT: case 3 exceeded 80 ms/);
    expect(s.replacements).toBe(1);
    const hung = made.find((w) => w.terminatedAt > 0 && w.id === 0);
    expect(hung).toBeDefined();
    expect(created[1]).toBeGreaterThanOrEqual(hung?.terminatedAt ?? Infinity);
  });

  it('a worker that never becomes ready is replaced (WORKER_INIT_TIMEOUT); repeated hangs hit the replacement limit', async () => {
    const made: FakeWorker[] = [];
    const behave =
      (id: number): Behaviour =>
      (w, m) => {
        if (m.type === 'init' && id === 0) return; // hangs during init
        ok(w, m);
      };
    const seen: number[] = [];
    const s = await pool(1, behave, made, { init: 60 }).run(idx, (r) => seen.push(r.index));
    expect(seen).toHaveLength(24);
    expect(s.replacements).toBe(1);
    const never: Behaviour = (w, m) => {
      if (m.type !== 'init') ok(w, m);
    };
    await expect(
      pool(2, () => never, [], { init: 40, max: 3 }).run(idx, () => undefined),
    ).rejects.toThrow(/too many worker failures \(4\); last: WORKER_INIT_TIMEOUT/);
  });

  it('timeout racing a result: whichever is handled first wins; a late result after the timeout is ignored (never counted twice)', async () => {
    const made: FakeWorker[] = [];
    const counts = new Map<number, number>();
    // case 5 answers 40 ms AFTER its 60 ms timeout from a rogue worker that keeps talking
    const behave: Behaviour = (w, m) => {
      if (m.type === 'run' && m.index === 5) {
        setTimeout(() => {
          w.reply(result(w, 5));
        }, 100);
        return;
      }
      ok(w, m);
    };
    await pool(2, () => behave, made, { caseMs: 60, rogue: true }).run(idx, (r) => {
      counts.set(r.index, (counts.get(r.index) ?? 0) + 1);
    });
    await sleep(120);
    expect([...counts.values()].every((c) => c === 1)).toBe(true);
    expect(counts.size).toBe(24);
    // and a result that arrives just before the timeout cancels it
    const fast: Behaviour = (w, m) => {
      if (m.type === 'run' && m.index === 5) {
        setTimeout(() => {
          w.reply(result(w, 5));
        }, 20);
        return;
      }
      ok(w, m);
    };
    const statuses: string[] = [];
    await pool(1, () => fast, [], { caseMs: 200 }).run(idx, (r) =>
      statuses.push(r.output.result.status),
    );
    expect(statuses.every((x) => x === 'COMPLETED')).toBe(true);
  });

  it('timeout racing a worker exit: one failure, one replacement', async () => {
    const made: FakeWorker[] = [];
    const behave: Behaviour = (w, m) => {
      if (m.type === 'run' && m.index === 4) {
        setTimeout(() => {
          w.emit('exit', 7); // exits right after the watchdog fired
        }, 70);
        return;
      }
      ok(w, m);
    };
    const failures: string[] = [];
    const s = await pool(1, () => behave, made, { caseMs: 60, rogue: true }).run(idx, (r) => {
      if (r.output.result.status !== 'COMPLETED')
        failures.push(r.output.result.failure?.reason ?? '');
    });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/WORKER_CASE_TIMEOUT/);
    expect(s.replacements).toBe(1);
  });

  it('abort clears every timer and no callback follows; stop() (SIGINT) leaves no timer', async () => {
    const before = timers();
    const made: FakeWorker[] = [];
    let calls = 0;
    await expect(
      pool(3, () => ok, made, { caseMs: 5000, init: 5000, rogue: true }).run(idx, () => {
        calls += 1;
        if (calls === 2) throw new Error('disk full');
      }),
    ).rejects.toThrow(/disk full/);
    await sleep(30);
    expect(calls).toBe(2);
    expect(timers()).toBeLessThanOrEqual(before);
    const p = pool(2, () => ok, [], { caseMs: 5000, init: 5000 });
    let k = 0;
    await p.run(idx, () => {
      k += 1;
      if (k === 3) p.stop();
    });
    await sleep(10);
    expect(timers()).toBeLessThanOrEqual(before);
  });

  // ---------- Phase 1D.3a.1 F04: shutdown watchdog ----------

  it('normal shutdown: workers exit on stop, no forced shutdown, every timer cleared', async () => {
    const before = timers();
    const made: FakeWorker[] = [];
    const s = await pool(3, () => ok, made, { shutdownMs: 5000 }).run(idx, () => undefined);
    expect(s.forcedShutdowns).toEqual([]);
    expect(s.unconfirmedTerminations).toEqual([]);
    expect(made.every((w) => w.terminated)).toBe(true); // exited by itself (die(0))
    await sleep(10);
    expect(timers()).toBeLessThanOrEqual(before);
  });

  it('a worker stuck in shutdown is terminated; completed cases are delivered once, none re-run or failed', async () => {
    const before = timers();
    const made: FakeWorker[] = [];
    const ignoresStop: Behaviour = (w, m) => {
      if (m.type !== 'stop') ok(w, m); // never exits on its own
    };
    const runs = new Map<number, number>();
    const statuses: string[] = [];
    const counting: Behaviour = (w, m) => {
      if (m.type === 'run') runs.set(m.index, (runs.get(m.index) ?? 0) + 1);
      ignoresStop(w, m);
    };
    const t0 = performance.now();
    const s = await pool(2, () => counting, made, { shutdownMs: 60 }).run(idx, (r) =>
      statuses.push(r.output.result.status),
    );
    expect(performance.now() - t0).toBeGreaterThanOrEqual(55);
    expect(statuses).toHaveLength(24);
    expect(statuses.every((x) => x === 'COMPLETED')).toBe(true); // never a DRAW / failure
    expect([...runs.values()].every((n) => n === 1)).toBe(true); // nothing re-run
    expect(s.forcedShutdowns.map((f) => f.workerId).sort()).toEqual([0, 1]);
    expect(s.forcedShutdowns[0]?.reason).toMatch(/WORKER_SHUTDOWN_TIMEOUT/);
    expect(s.replacements).toBe(0);
    expect(made.every((w) => w.terminated)).toBe(true);
    await sleep(10);
    expect(timers()).toBeLessThanOrEqual(before);
  });

  it("postMessage('stop') throwing forces the shutdown at once; postMessage('run') throwing fails that case once and replaces the worker", async () => {
    class ThrowsOn extends FakeWorker {
      constructor(
        id: number,
        behave: Behaviour,
        private readonly kind: 'stop' | 'run',
        private readonly when: (m: HostToWorker) => boolean,
      ) {
        super(id, behave);
      }
      override postMessage(m: HostToWorker): void {
        if (m.type === this.kind && this.when(m)) throw new Error(`channel closed (${m.type})`);
        super.postMessage(m);
      }
    }
    const stopFail = await pool(1, () => ok, [], {
      shutdownMs: 60_000, // the throw, not the timer, must end the run
      make: (id, b) => new ThrowsOn(id, b, 'stop', () => true),
    }).run(idx, () => undefined);
    expect(stopFail.forcedShutdowns).toHaveLength(1);
    expect(stopFail.forcedShutdowns[0]?.reason).toMatch(/WORKER_STOP_POST_FAILED: channel closed/);

    const status = new Map<number, string>();
    const runFail = await pool(1, () => ok, [], {
      make: (id, b) =>
        new ThrowsOn(id, b, 'run', (m) => id === 0 && m.type === 'run' && m.index === 6),
    }).run(idx, (r) => {
      expect(status.has(r.index)).toBe(false);
      status.set(r.index, `${r.output.result.status} ${r.output.result.failure?.reason ?? ''}`);
    });
    expect(status.size).toBe(24);
    expect(status.get(6)).toMatch(/WORKER_FAILURE WORKER_POST_FAILED: channel closed/);
    expect([...status.values()].filter((x) => x.startsWith('WORKER_FAILURE'))).toHaveLength(1);
    expect(runFail.replacements).toBe(1);
  });

  it('a rejected terminate() halts the pool: no dispatch, no replacement, explicit error (Phase 1D.3b)', async () => {
    class BadTerminate extends FakeWorker {
      override terminate(): Promise<number> {
        this.terminated = true;
        return Promise.reject(new Error('EBUSY: cannot terminate'));
      }
    }
    const ignoresStop: Behaviour = (w, m) => {
      if (m.type !== 'stop') ok(w, m);
    };
    // shutdown stage: every case was delivered, the run still ends with the explicit error
    const seen: number[] = [];
    const err = await pool(1, () => ignoresStop, [], {
      shutdownMs: 40,
      make: (id, b) => new BadTerminate(id, b),
    })
      .run(idx, (r) => seen.push(r.index))
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(seen).toHaveLength(24);
    expect(err).toBeInstanceOf(WorkerTerminationUnconfirmedError);
    expect((err as WorkerTerminationUnconfirmedError).workers).toEqual([
      { workerId: 0, error: 'EBUSY: cannot terminate' },
    ]);
    expect((err as Error).message).toMatch(/dispatch halted, no replacement created/);

    // case timeout with an unconfirmed termination: the hung case fails once, nothing more
    // is dispatched, no replacement starts, the other worker finishes its case, then reject
    const made: FakeWorker[] = [];
    const created: number[] = [];
    const statuses = new Map<number, string>();
    const hangs: Behaviour = (w, m) => {
      if (m.type === 'run' && m.index === 2) return; // never answers
      if (m.type === 'run' && w.id === 1) {
        setTimeout(() => {
          w.reply(result(w, m.index));
        }, 30); // slower worker: still running when the watchdog fires
        return;
      }
      ok(w, m);
    };
    const e2 = await pool(
      2,
      () => hangs,
      made,
      {
        caseMs: 60,
        make: (id, b) => new BadTerminate(id, b),
      },
      created,
    )
      .run(idx, (r) => {
        expect(statuses.has(r.index)).toBe(false);
        statuses.set(r.index, r.output.result.status);
      })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(e2).toBeInstanceOf(WorkerTerminationUnconfirmedError);
    expect(created).toHaveLength(2); // no replacement worker
    expect(statuses.get(2)).toBe('WORKER_FAILURE');
    expect(statuses.size).toBeLessThan(24); // dispatch stopped: the rest stays pending
    expect([...statuses.values()].filter((x) => x === 'WORKER_FAILURE')).toHaveLength(1);

    // during an abort the error names the unconfirmed workers and keeps the cause
    await expect(
      pool(2, () => ok, [], { make: (id, b) => new BadTerminate(id, b) }).run(idx, () => {
        throw new Error('disk full');
      }),
    ).rejects.toThrow(/disk full.*termination NOT confirmed for worker\(s\) 0, 1/);
  });
});

describe('watchdog: real hung worker threads', { timeout: 240_000 }, () => {
  const wd = (caseTimeoutMs: number, initTimeoutMs = 20_000) =>
    quickConfig({
      execution: {
        workers: 1,
        replayPolicy: { mode: 'FAILURES_ONLY' },
        watchdog: { initTimeoutMs, caseTimeoutMs },
      },
    });
  const run = (o: Partial<RunOptions> & { outRoot: string }) =>
    runBatch({ config: wd(5000), mode: 'FRESH', ...o });

  it('a case that hangs forever becomes WORKER_FAILURE (WORKER_CASE_TIMEOUT) with a failure file; retry-failed re-runs it to the reference digest', async () => {
    const ref = (await run({ outRoot: out(), workers: 1 })).resultsDigest;
    const dir = out();
    const r = await run({ outRoot: dir, workers: 1, testHooks: { hangOnIndex: 2 } });
    expect(r.results.get(2)?.status).toBe('WORKER_FAILURE');
    expect(r.results.get(2)?.failure?.reason).toMatch(
      /WORKER_CASE_TIMEOUT: case 2 exceeded 5000 ms/,
    );
    expect(r.results.get(2)?.result).toBeNull(); // never a draw
    expect(r.performance['workerReplacements']).toBe(1);
    const failures = readdirSync(join(r.dir, 'failures'));
    expect(failures).toHaveLength(1);
    // the case file re-runs the match (it completes: the hang was an environment fault)
    const rep = reproduceCaseFile(join(r.dir, 'failures', failures[0] as string), root);
    expect(rep.result.status).toBe('COMPLETED');
    const retried = await run({ outRoot: dir, workers: 1, mode: 'RETRY_FAILED' });
    expect(retried.results.get(2)?.status).toBe('COMPLETED');
    expect(retried.resultsDigest).toBe(ref);
    expect(existsSync(join(r.dir, 'failures', failures[0] as string))).toBe(false);
  });

  it('a worker that hangs during initialisation is terminated and replaced; all cases complete', async () => {
    const dir = out();
    const r = await runBatch({
      config: wd(30_000, 3000),
      mode: 'FRESH',
      outRoot: dir,
      workers: 1,
      testHooks: { hangOnInitWorker: 0 },
    });
    expect(r.results.size).toBe(24);
    expect([...r.results.values()].every((x) => x.status === 'COMPLETED')).toBe(true);
    expect(r.performance['workerReplacements']).toBe(1);
  });

  it('unconfirmed termination of a real worker: INTERRUPTED checkpoint keeps the results; resume completes to the reference digest', async () => {
    const config = wd(2000);
    const ref = await run({ outRoot: out(), workers: 1 });
    const dir = out();
    // the real worker IS terminated, but terminate() reports a failure (unconfirmed)
    const factory = (id: number): WorkerLike => {
      const w = threadWorkerFactory(id);
      const realTerminate = w.terminate.bind(w);
      return Object.assign(w, {
        terminate: () =>
          realTerminate().then(() => Promise.reject(new Error('EPERM: not confirmed'))),
      });
    };
    const err = await runBatch({
      config,
      mode: 'FRESH',
      outRoot: dir,
      workers: 1,
      testHooks: { hangOnIndex: 5 },
      createWorker: factory,
    }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(WorkerTerminationUnconfirmedError);
    const cpDir = join(dir, 'test-quick');
    const cp = readCheckpoint(cpDir);
    expect(cp?.state).toBe('INTERRUPTED');
    // cases 0–4 completed and case 5 failed are persisted; nothing after it was dispatched
    expect(cp?.completedCaseIds).toHaveLength(6); // persisted: 0–4 completed + 5 failed
    expect(cp?.failedCaseIds).toHaveLength(1);
    const resumed = await runBatch({ config, mode: 'RESUME', outRoot: dir, workers: 1 });
    expect(resumed.results.get(5)?.status).toBe('WORKER_FAILURE');
    const retried = await runBatch({ config, mode: 'RETRY_FAILED', outRoot: dir, workers: 1 });
    expect(retried.resultsDigest).toBe(ref.resultsDigest);
  });

  it('a real worker thread that hangs on stop is terminated by the shutdown watchdog; results equal the reference', async () => {
    const config = quickConfig({
      execution: {
        workers: 1,
        replayPolicy: { mode: 'FAILURES_ONLY' },
        watchdog: { initTimeoutMs: 20_000, caseTimeoutMs: 30_000, shutdownTimeoutMs: 500 },
      },
    });
    const ref = await runBatch({ config, mode: 'FRESH', outRoot: out(), workers: 1 });
    expect(ref.performance['workerForcedShutdowns']).toEqual([]);
    const r = await runBatch({
      config,
      mode: 'FRESH',
      outRoot: out(),
      workers: 1,
      testHooks: { hangOnStopWorker: 0 },
    });
    expect(r.results.size).toBe(24);
    expect([...r.results.values()].every((x) => x.status === 'COMPLETED')).toBe(true);
    expect(r.resultsDigest).toBe(ref.resultsDigest);
    const forced = r.performance['workerForcedShutdowns'] as { workerId: number; reason: string }[];
    expect(forced).toHaveLength(1);
    expect(forced[0]?.reason).toMatch(/WORKER_SHUTDOWN_TIMEOUT: worker 0 did not exit 500 ms/);
    expect(r.performance['workerUnconfirmedTerminations']).toEqual([]);
  });

  it('child process: after a watchdog termination no worker / timer is left and the process exits by itself', () => {
    const script = `
      import { runBatch } from './scripts/simulator/batch-runner.ts';
      import { quickConfig } from './tests/simulator/helpers.ts';
      const config = quickConfig({ execution: { workers: 2, watchdog: { initTimeoutMs: 20000, caseTimeoutMs: 3000 } } });
      const r = await runBatch({ config, outRoot: ${JSON.stringify(join(root, 'child'))}, mode: 'RESTART', workers: 2, testHooks: { hangOnIndex: 1 } });
      const res = process.getActiveResourcesInfo().filter((x) => x !== 'TTYWrap');
      console.log(JSON.stringify({ status: r.results.get(1)?.status, reason: r.results.get(1)?.failure?.reason, n: r.results.size, res }));
    `;
    const c = spawnSync(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script],
      {
        encoding: 'utf8',
        timeout: 180_000,
      },
    );
    expect(c.signal).toBeNull();
    expect(c.status).toBe(0);
    const o = JSON.parse(c.stdout.trim().split('\n').pop() ?? '{}') as {
      status: string;
      reason: string;
      n: number;
      res: string[];
    };
    expect(o.status).toBe('WORKER_FAILURE');
    expect(o.reason).toMatch(/WORKER_CASE_TIMEOUT/);
    expect(o.n).toBe(24);
    expect(o.res.filter((x) => /Worker|MessagePort|Timeout/.test(x))).toEqual([]);
  });
});

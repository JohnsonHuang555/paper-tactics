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
import { WorkerPool, type WorkerLike } from '../../../scripts/simulator/worker-pool';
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
    o: { init?: number; caseMs?: number; max?: number; rogue?: boolean; termDelay?: number } = {},
    created: number[] = [],
  ) =>
    new WorkerPool(size, init, {
      watchdog: { initTimeoutMs: o.init ?? 200, caseTimeoutMs: o.caseMs ?? 200 },
      ...(o.max === undefined ? {} : { maxReplacements: o.max }),
      createWorker: (id) => {
        created.push(performance.now());
        const w = new FakeWorker(id, behave(id), o.rogue ?? false, o.termDelay ?? 0);
        made.push(w);
        return w;
      },
    });

  it('defaults are 30 s / 120 s and configurable; the watchdog is not part of the experiment identity', () => {
    expect(DEFAULT_WATCHDOG).toEqual({ initTimeoutMs: 30_000, caseTimeoutMs: 120_000 });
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
    });
    expect(b.experiment.configHash).toBe(a.experiment.configHash);
    for (const bad of [
      { caseTimeoutMs: 0 },
      { initTimeoutMs: -1 },
      { caseTimeoutMs: 1.5 },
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

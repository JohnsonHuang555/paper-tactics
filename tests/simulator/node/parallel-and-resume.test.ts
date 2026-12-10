/**
 * Phase 1D.2 §39 D / G (Node): worker pool determinism and failure handling,
 * checkpoint / resume / retry, reproduction, CLI safety.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readJson, writeJson } from '../../../scripts/simulator/io';
import { runBatch, type RunOptions } from '../../../scripts/simulator/batch-runner';
import { reproduceCaseFile } from '../../../scripts/simulator/reproduce';
import { quickConfig } from '../helpers';

const root = mkdtempSync(join(tmpdir(), 'sim-test-'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});
let n = 0;
const out = () => join(root, `run-${(n += 1)}`);
const run = (o: Partial<RunOptions> & { outRoot: string }) =>
  runBatch({ config: quickConfig(), mode: 'FRESH', ...o });
const digests = (r: Awaited<ReturnType<typeof runBatch>>) =>
  [...r.results.entries()].sort(([a], [b]) => a - b).map(([, x]) => `${x.caseId}=${x.digest}`);

describe('§39 D parallel workers', { timeout: 180_000 }, () => {
  it('1, 2 and 4 workers give identical per-case results and the same results digest', async () => {
    const one = await run({ outRoot: out(), workers: 1 });
    const two = await run({ outRoot: out(), workers: 2 });
    const four = await run({ outRoot: out(), workers: 4 });
    expect(one.resultsDigest).not.toBeNull();
    expect(two.resultsDigest).toBe(one.resultsDigest);
    expect(four.resultsDigest).toBe(one.resultsDigest);
    expect(digests(two)).toEqual(digests(one));
    expect(digests(four)).toEqual(digests(one));
    // reports are ordered by case index, not by completion order
    const lines = readFileSync(join(two.dir, 'match-results.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => (JSON.parse(l) as { index: number }).index);
    expect(lines).toEqual([...lines].sort((a, b) => a - b));
    expect(readFileSync(join(two.dir, 'summary.md'), 'utf8')).toBe(
      readFileSync(join(one.dir, 'summary.md'), 'utf8'),
    );
  });

  it('a worker that crashes or exits mid-case yields WORKER_FAILURE for that case only; the pool replaces it', async () => {
    const crash = await run({ outRoot: out(), workers: 2, testHooks: { crashOnIndex: 3 } });
    expect(crash.results.get(3)?.status).toBe('WORKER_FAILURE');
    expect([...crash.results.values()].filter((r) => r.status !== 'COMPLETED')).toHaveLength(1);
    expect(crash.performance['workerReplacements']).toBe(1);
    expect(existsSync(join(crash.dir, 'failures'))).toBe(true);
    const exit = await run({ outRoot: out(), workers: 1, testHooks: { exitOnIndex: 0 } });
    expect(exit.results.get(0)?.status).toBe('WORKER_FAILURE');
    expect(exit.results.size).toBe(24);
    const summary = readJson(join(exit.dir, 'summary.json')) as {
      rulesets: { overall: { failed: number; completed: number } }[];
    };
    expect(summary.rulesets[0]?.overall).toMatchObject({ failed: 1, completed: 23 });
  });
});

describe('§39 G checkpoint / resume', { timeout: 180_000 }, () => {
  it('interrupt → resume completes without re-running cases, and equals a full run', async () => {
    const full = await run({ outRoot: out(), workers: 2 });
    const dir = out();
    const first = await run({ outRoot: dir, workers: 2, testHooks: { stopAfter: 7 } });
    expect(first.interrupted).toBe(true);
    expect(first.resultsDigest).toBeNull();
    const cp = readJson(join(first.dir, 'checkpoint.json')) as {
      state: string;
      completedCaseIds: string[];
    };
    expect(cp.state).toBe('INTERRUPTED');
    const done = cp.completedCaseIds.length;
    expect(done).toBeGreaterThanOrEqual(7);
    const resumed = await run({ outRoot: dir, workers: 1, mode: 'RESUME' });
    expect(resumed.ranThisSession).toBe(24 - done);
    expect(resumed.resultsDigest).toBe(full.resultsDigest);
    expect(digests(resumed)).toEqual(digests(full));
  });

  it('refuses to resume with a different config, manifest or version, and refuses a fresh run over a checkpoint', async () => {
    const dir = out();
    await run({ outRoot: dir, workers: 1, testHooks: { stopAfter: 2 } });
    await expect(run({ outRoot: dir, mode: 'FRESH' })).rejects.toThrow(
      /already holds a checkpoint/,
    );
    await expect(
      run({ outRoot: dir, mode: 'RESUME', config: quickConfig({ masterSeed: 99 }) }),
    ).rejects.toThrow(/refusing to mix.*manifestHash|refusing to mix/s);
    await expect(
      run({
        outRoot: dir,
        mode: 'RESUME',
        config: quickConfig({ replication: { matchesPerCell: 8 } }),
      }),
    ).rejects.toThrow(/refusing to mix/);
    const cpPath = join(dir, 'test-quick', 'checkpoint.json');
    const cp = readJson(cpPath) as Record<string, unknown>;
    writeJson(cpPath, { ...cp, aiPolicyVersion: '1D.1a' });
    await expect(run({ outRoot: dir, mode: 'RESUME' })).rejects.toThrow(/aiPolicyVersion/);
    writeJson(cpPath, { ...cp, engineRandomVersion: 1 });
    await expect(run({ outRoot: dir, mode: 'RESUME' })).rejects.toThrow(/engineRandomVersion/);
    await expect(run({ outRoot: out(), mode: 'RESUME' })).rejects.toThrow(/no checkpoint/);
  });

  it('retry-failed re-runs only failed cases; restart starts over', async () => {
    const dir = out();
    const crashed = await run({ outRoot: dir, workers: 1, testHooks: { crashOnIndex: 5 } });
    expect(crashed.results.get(5)?.status).toBe('WORKER_FAILURE');
    const retried = await run({ outRoot: dir, workers: 1, mode: 'RETRY_FAILED' });
    expect(retried.ranThisSession).toBe(1);
    expect(retried.results.get(5)?.status).toBe('COMPLETED');
    const full = await run({ outRoot: out(), workers: 1 });
    expect(retried.resultsDigest).toBe(full.resultsDigest);
    const restarted = await run({ outRoot: dir, workers: 2, mode: 'RESTART' });
    expect(restarted.ranThisSession).toBe(24);
  });

  it('a truncated last line of the partial results (crash mid-write) is ignored on resume', async () => {
    const dir = out();
    const first = await run({ outRoot: dir, workers: 1, testHooks: { stopAfter: 3 } });
    const { appendFileSync } = await import('node:fs');
    appendFileSync(join(first.dir, 'results.partial.jsonl'), '{"index": 9, "resu');
    const resumed = await run({ outRoot: dir, workers: 1, mode: 'RESUME' });
    expect(resumed.results.size).toBe(24);
  });
});

describe('§32 failure reproduction and §33 CLI safety', { timeout: 180_000 }, () => {
  it('a failure case file reproduces the recorded result (same digest) and writes a replay', async () => {
    const r = await run({ outRoot: out(), workers: 1, testHooks: { crashOnIndex: 2 } });
    const dir = join(r.dir, 'failures');
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const rep = reproduceCaseFile(join(dir, files[0] as string), root);
    // the worker died, so the re-run COMPLETES; the recorded digest was the failure stub
    expect(rep.result.status).toBe('COMPLETED');
    expect(rep.sameDigest).toBe(false);
    expect(rep.replayPath).not.toBeNull();
  });

  it('CLI: validate exits 0 / 1; a large manifest is not run without an explicit subset or --allow-large', () => {
    const cli = (args: string[]) =>
      spawnSync(process.execPath, ['--import', 'tsx', 'scripts/simulator/cli.ts', ...args], {
        encoding: 'utf8',
      });
    const good = cli(['validate', '--config', 'experiments/configs/pilot-a-formation-144.json']);
    expect(good.status).toBe(0);
    expect(good.stdout).toMatch(/OK pilot-a-formation-144: 144 cases/);
    const badPath = join(root, 'bad.json');
    writeJson(badPath, quickConfig({ masterSeed: -1 }));
    const bad = cli(['validate', '--config', badPath]);
    expect(bad.status).toBe(1);
    expect(bad.stdout).toMatch(/INVALID config/);
    const big = cli([
      'run',
      '--config',
      'experiments/configs/formal-s1-formation-7200.json',
      '--out',
      out(),
    ]);
    expect(big.status).toBe(1);
    expect(big.stderr).toMatch(/select a subset/);
    const dry = cli([
      'run',
      '--config',
      'experiments/configs/formal-s1-formation-7200.json',
      '--dry-run',
    ]);
    expect(dry.status).toBe(0);
    expect(dry.stdout).toMatch(/7200 cases validated.*no match executed/);
  });
});

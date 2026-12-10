/**
 * Phase 1D.2b — F08 fail-closed single-writer lock (incl. real multi-process
 * races), §6 output-directory follow-up, F10 complete-write contract (fault
 * injection). Every destructive test works inside its own temporary directory.
 */
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runBatch, type RunOptions } from '../../../scripts/simulator/batch-runner';
import {
  LineAppender,
  NODE_WRITE_OPS,
  scanJsonLines,
  writeAll,
  writeAtomic,
  type WriteOps,
} from '../../../scripts/simulator/io';
import {
  diagnoseLock,
  experimentPaths,
  parseLock,
  probePid,
  RunLock,
} from '../../../scripts/simulator/output-dir';
import { quickConfig } from '../helpers';

const root = mkdtempSync(join(tmpdir(), 'sim-lock-'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});
let n = 0;
const out = () => join(root, `o-${(n += 1)}`);
const run = (o: Partial<RunOptions> & { outRoot: string }) =>
  runBatch({ config: quickConfig(), mode: 'FRESH', ...o });
function snapshot(dir: string): Record<string, string> {
  const o: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isSymbolicLink()) o[p] = `link:${fs.readlinkSync(p)}`;
      else if (e.isDirectory()) walk(p);
      else o[p] = readFileSync(p, 'base64');
    }
  };
  if (existsSync(dir)) walk(dir);
  return o;
}
/** PID of a process that has already exited (ESRCH when probed). */
const deadPid = (): number => spawnSync(process.execPath, ['-e', '']).pid;
const lockText = (o: Record<string, unknown> = {}) =>
  JSON.stringify({
    kind: 'paper-tactics-simulator-lock',
    schemaVersion: 1,
    experimentId: 'test-quick',
    pid: process.pid,
    hostname: hostname(),
    token: '0f8fad5b-d9cb-469f-a165-70867728950e',
    startedAt: '2026-12-05T10:00:00.000Z',
    ...o,
  });
let reference: string | null = null;
async function referenceDigest(): Promise<string> {
  reference ??= (await run({ outRoot: out(), workers: 1 })).resultsDigest;
  return reference ?? '';
}

// ------------------------------------------------------------------ F08 (single process)
describe('F08 fail-closed run lock', { timeout: 180_000 }, () => {
  it('acquire writes a complete, schema-valid lock; release removes only its own lock (idempotent)', () => {
    const p = experimentPaths(out(), 'test-quick');
    const l = RunLock.acquire(p);
    const info = parseLock(readFileSync(p.lockPath, 'utf8'));
    expect(info).toMatchObject({
      experimentId: 'test-quick',
      pid: process.pid,
      hostname: hostname(),
    });
    l.release();
    l.release();
    expect(existsSync(p.lockPath)).toBe(false);
    // a lock that is not ours (other token) is never removed by release()
    const mine = RunLock.acquire(p);
    writeFileSync(p.lockPath, lockText());
    mine.release();
    expect(existsSync(p.lockPath)).toBe(true);
  });

  it('a provably STALE lock (dead PID, this host) is NOT removed: the run is refused with a diagnosis; lock and data unchanged', async () => {
    const dir = out();
    const first = await run({ outRoot: dir, workers: 1, testHooks: { stopAfter: 2 } });
    const p = experimentPaths(dir, 'test-quick');
    const stale = lockText({ pid: deadPid() });
    writeFileSync(p.lockPath, stale);
    const before = snapshot(dir);
    for (const mode of ['RESUME', 'RESTART', 'FRESH', 'RETRY_FAILED'] as const) {
      const e = await run({ outRoot: dir, mode }).catch((x: unknown) => x as Error);
      expect(e).toBeInstanceOf(Error);
      expect((e as Error).message).toMatch(/experiment test-quick is locked/);
      expect((e as Error).message).toMatch(/NOT RUNNING on this host \(ESRCH\).*STALE/);
      expect((e as Error).message).toMatch(
        /never removes an existing lock.*ONLY after making sure no simulator is running/s,
      );
      expect((e as Error).message).toContain(p.lockPath);
    }
    expect(snapshot(dir)).toEqual(before);
    expect(readFileSync(p.lockPath, 'utf8')).toBe(stale);
    // manual recovery: the operator deletes the lock → resume completes
    rmSync(p.lockPath);
    const done = await run({ outRoot: dir, workers: 2, mode: 'RESUME' });
    expect(done.resultsDigest).toBe(await referenceDigest());
    expect(first.interrupted).toBe(true);
  });

  it('diagnoses: running PID, EPERM (not "dead"), unknown probe errors, other host, other experiment, malformed / empty locks', () => {
    const id = 'test-quick';
    expect(diagnoseLock(lockText(), id)).toMatch(/process is RUNNING/);
    expect(diagnoseLock(lockText(), id, () => 'NO_PERMISSION')).toMatch(
      /no permission .*EPERM.*may be running/,
    );
    expect(diagnoseLock(lockText(), id, () => 'NO_PERMISSION')).not.toMatch(/NOT RUNNING|STALE/);
    expect(diagnoseLock(lockText(), id, () => 'UNKNOWN')).toMatch(/could not be determined/);
    expect(diagnoseLock(lockText({ hostname: 'far-away' }), id)).toMatch(/another host/);
    expect(diagnoseLock(lockText({ experimentId: 'other-exp' }), id)).toMatch(
      /ANOTHER experiment \(other-exp/,
    );
    expect(diagnoseLock('', id)).toMatch(/EMPTY/);
    expect(diagnoseLock(null, id)).toMatch(/could not be read/);
    for (const bad of [
      '{',
      '[]',
      lockText({ pid: -1 }),
      lockText({ pid: 0 }),
      lockText({ pid: 1.5 }),
      lockText({ pid: '12' }),
      lockText({ pid: 2 ** 53 }),
      lockText({ kind: 'other' }),
      lockText({ schemaVersion: 2 }),
      lockText({ token: 't' }),
      lockText({ startedAt: 'yesterday' }),
      lockText({ hostname: '' }),
      lockText({ experimentId: '../x' }),
      lockText({ extra: 1 }),
      JSON.stringify({ kind: 'paper-tactics-simulator-lock' }),
    ]) {
      expect(parseLock(bad), bad).toBeNull();
      expect(diagnoseLock(bad, id)).toMatch(/MALFORMED/);
    }
    // real probes: this process runs; ESRCH only for a gone PID
    expect(probePid(process.pid)).toBe('RUNNING');
    expect(probePid(deadPid())).toBe('NOT_RUNNING');
  });

  it('EPERM through acquire: refused with the EPERM diagnosis, the lock is kept', () => {
    const p = experimentPaths(out(), 'test-quick');
    writeFileSync(p.lockPath, lockText({ pid: 1 }));
    expect(() => RunLock.acquire(p, { probe: () => 'NO_PERMISSION' })).toThrow(/EPERM/);
    expect(existsSync(p.lockPath)).toBe(true);
  });

  it('lock write failure or fsync failure: clear error, own incomplete lock removed, nothing else touched', () => {
    const p = experimentPaths(out(), 'test-quick');
    const zero: WriteOps = { ...NODE_WRITE_OPS, writeSync: () => 0 };
    expect(() => RunLock.acquire(p, { ops: zero })).toThrow(
      /could not write the run lock .*no progress.*incomplete lock was removed; nothing was run/s,
    );
    expect(existsSync(p.lockPath)).toBe(false);
    const noSync: WriteOps = {
      ...NODE_WRITE_OPS,
      fsyncSync: () => {
        throw new Error('EIO: fsync failed');
      },
    };
    expect(() => RunLock.acquire(p, { ops: noSync })).toThrow(/EIO: fsync failed/);
    expect(existsSync(p.lockPath)).toBe(false);
    // afterwards the experiment can be locked normally
    RunLock.acquire(p).release();
  });

  it('different experiments in the same output root run concurrently; the same experiment does not', async () => {
    const dir = out();
    const a = run({ outRoot: dir, workers: 1 });
    const b = run({
      outRoot: dir,
      workers: 1,
      config: quickConfig({ experimentId: 'test-quick-b' }),
    });
    await expect(run({ outRoot: dir, mode: 'RESTART' })).rejects.toThrow(/is locked/);
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra.resultsDigest).toBe(await referenceDigest());
    expect(rb.interrupted).toBe(false);
  });
});

// ------------------------------------------------------------------ §6 output directory follow-up
describe('§6 output directory follow-up', { timeout: 180_000 }, () => {
  it('a symbolic link in place of a known result file or folder is refused (all modes)', async () => {
    for (const entry of ['replays', 'results.partial.jsonl']) {
      const dir = out();
      const a = await run({ outRoot: dir, workers: 1, testHooks: { stopAfter: 2 } });
      const target = join(root, `elsewhere-${n}`);
      mkdirSync(target, { recursive: true });
      const p = join(a.dir, entry);
      rmSync(p, { recursive: true, force: true });
      try {
        symlinkSync(
          entry === 'replays' ? target : join(target, 'x.jsonl'),
          p,
          entry === 'replays' ? 'junction' : 'file',
        );
      } catch {
        return; // no symlink support: Linux CI covers it
      }
      const before = snapshot(dir);
      for (const mode of ['RESUME', 'RESTART', 'FRESH'] as const)
        await expect(run({ outRoot: dir, mode })).rejects.toThrow(/unexpected symbolic link at /);
      expect(snapshot(dir)).toEqual(before);
    }
  });

  it('the stored subset selection is read only under the lock (a locked directory is not even read)', async () => {
    const dir = out();
    await run({ outRoot: dir, workers: 1, maxMatches: 4 });
    const p = experimentPaths(dir, 'test-quick');
    const cfgPath = join(p.dir, 'resolved-config.json');
    const held = RunLock.acquire(p);
    writeFileSync(cfgPath, '{ corrupt — being rewritten by the lock holder');
    // without the lock-first order this would fail on the corrupt file instead of the lock
    await expect(run({ outRoot: dir, mode: 'RESUME' })).rejects.toThrow(/is locked/);
    held.release();
    await expect(run({ outRoot: dir, mode: 'RESUME' })).rejects.toThrow(
      /unreadable case selection/,
    );
  });
});

// ------------------------------------------------------------------ F10
describe('F10 complete-write contract (fault injection)', { timeout: 180_000 }, () => {
  const file = (name: string) => join(root, `${name}-${(n += 1)}`);
  /** Real writes, but at most `max` bytes per call; records the call sizes. */
  const short = (max: number, calls: number[]): WriteOps => ({
    writeSync: (fd, buf, off, len, pos) => {
      const k = Math.min(max, len);
      calls.push(k);
      return fs.writeSync(fd, buf, off, k, pos);
    },
    fsyncSync: NODE_WRITE_OPS.fsyncSync,
  });

  it('single complete write; many short writes of multi-byte UTF-8 are continued to the end', () => {
    const text = '紙上談兵 Paper Tactics — 兵\n';
    for (const [max, minCalls] of [
      [1 << 20, 1],
      [3, 2],
      [1, Buffer.byteLength(text)],
    ] as const) {
      const p = file('short');
      const fd = fs.openSync(p, 'w');
      const calls: number[] = [];
      writeAll(fd, text, short(max, calls));
      fs.closeSync(fd);
      expect(readFileSync(p, 'utf8')).toBe(text);
      expect(calls.length).toBeGreaterThanOrEqual(minCalls);
      expect(calls.reduce((a, b) => a + b, 0)).toBe(Buffer.byteLength(text));
    }
  });

  it('a zero-byte write or an impossible byte count fails at once (no unbounded retry)', () => {
    const fd = fs.openSync(file('zero'), 'w');
    let calls = 0;
    expect(() => {
      writeAll(fd, 'abc', { ...NODE_WRITE_OPS, writeSync: () => ((calls += 1), 0) });
    }).toThrow(/no progress after 0 of 3 bytes/);
    expect(calls).toBe(1);
    expect(() => {
      writeAll(fd, 'abc', { ...NODE_WRITE_OPS, writeSync: () => 7 });
    }).toThrow(/impossible byte count 7/);
    fs.closeSync(fd);
  });

  it('LineAppender: a short write is completed; a write that fails half-way leaves a recoverable tail and poisons the appender', () => {
    const p = file('jsonl');
    const calls: number[] = [];
    const ok = new LineAppender(p, short(4, calls));
    ok.append('{"a":"兵"}');
    ok.close();
    expect(readFileSync(p, 'utf8')).toBe('{"a":"兵"}\n');
    let written = 0;
    const halfThenThrow: WriteOps = {
      writeSync: (fd, buf, off, len, pos) => {
        if (written >= 5) throw new Error('EIO: device error');
        const k = Math.min(5 - written, len);
        written += k;
        return fs.writeSync(fd, buf, off, k, pos);
      },
      fsyncSync: NODE_WRITE_OPS.fsyncSync,
    };
    const bad = new LineAppender(p, halfThenThrow);
    expect(() => {
      bad.append('{"b":2,"c":3}');
    }).toThrow(/EIO/);
    expect(() => {
      bad.append('{"d":4}');
    }).toThrow(/after a failed write/);
    bad.close();
    const scan = scanJsonLines(p);
    expect(scan.lines.map((l) => l.value)).toEqual([{ a: '兵' }]);
    expect(scan.droppedTailBytes).toBe(5);
  });

  it('fsync failure: the append is reported as failed (the case is not counted as saved in this session)', () => {
    const p = file('fsync');
    const a = new LineAppender(p, {
      ...NODE_WRITE_OPS,
      fsyncSync: () => {
        throw new Error('EIO: fsync failed');
      },
    });
    expect(() => {
      a.append('{"x":1}');
    }).toThrow(/fsync failed/);
    a.close();
  });

  it('writeAtomic never replaces a valid file with incomplete data and leaves no temp file', () => {
    const dir = join(root, `atomic-${(n += 1)}`);
    mkdirSync(dir);
    const p = join(dir, 'checkpoint.json');
    writeAtomic(p, '{"valid":true}\n');
    let k = 0;
    const failing: WriteOps = {
      writeSync: (fd, buf, off, len, pos) => {
        k += 1;
        if (k > 2) throw new Error('ENOSPC: no space left on device');
        return fs.writeSync(fd, buf, off, Math.min(3, len), pos);
      },
      fsyncSync: NODE_WRITE_OPS.fsyncSync,
    };
    expect(() => {
      writeAtomic(p, `{"valid":false,"pad":"${'x'.repeat(100)}"}\n`, failing);
    }).toThrow(/ENOSPC/);
    expect(readFileSync(p, 'utf8')).toBe('{"valid":true}\n');
    const noSync: WriteOps = {
      ...NODE_WRITE_OPS,
      fsyncSync: () => {
        throw new Error('EIO');
      },
    };
    expect(() => {
      writeAtomic(p, '{"valid":false}\n', noSync);
    }).toThrow(/EIO/);
    expect(readFileSync(p, 'utf8')).toBe('{"valid":true}\n');
    expect(readdirSync(dir)).toEqual(['checkpoint.json']);
    const calls: number[] = [];
    writeAtomic(p, '{"兵":1}\n', short(2, calls));
    expect(readFileSync(p, 'utf8')).toBe('{"兵":1}\n');
  });

  it('Experiment C: a failed (partial) JSONL append is recovered by resume → resume → interrupt → resume = uninterrupted digest', async () => {
    const ref = await referenceDigest();
    const dir = out();
    const a = await run({ outRoot: dir, workers: 1, testHooks: { stopAfter: 3 } });
    const partialPath = join(a.dir, 'results.partial.jsonl');
    const lines = readFileSync(partialPath, 'utf8').trim().split('\n');
    let w = 0;
    const cut: WriteOps = {
      writeSync: (fd, buf, off, len, pos) => {
        if (w > 0) throw new Error('EIO');
        w = Math.floor(len / 2);
        return fs.writeSync(fd, buf, off, w, pos);
      },
      fsyncSync: NODE_WRITE_OPS.fsyncSync,
    };
    const ap = new LineAppender(partialPath, cut);
    expect(() => {
      ap.append(lines[0] ?? '');
    }).toThrow(/EIO/);
    ap.close();
    const b = await run({ outRoot: dir, workers: 2, mode: 'RESUME', testHooks: { stopAfter: 5 } });
    expect(b.recovery?.droppedTailBytes).toBeGreaterThan(0);
    expect(b.interrupted).toBe(true);
    const c = await run({ outRoot: dir, workers: 2, mode: 'RESUME' });
    expect(c.resultsDigest).toBe(ref);
  });
});

// ------------------------------------------------------------------ real multi-process races (Experiment D)
describe('F08 real child-process races (Experiment D)', { timeout: 240_000 }, () => {
  const repo = process.cwd();
  /** Start `count` child processes that all begin at the same wall-clock instant. */
  function race(script: string, count: number, extraArgs: (i: number) => string[] = () => []) {
    const startAt = Date.now() + 2500; // after every child has loaded tsx
    return Promise.all(
      Array.from(
        { length: count },
        (_, i) =>
          new Promise<{ code: number | null; out: string }>((resolve) => {
            const c = spawn(
              process.execPath,
              ['--import', 'tsx', script, String(startAt), ...extraArgs(i)],
              { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] },
            );
            let o = '';
            c.stdout.on('data', (d: Buffer) => (o += d.toString()));
            c.stderr.on('data', (d: Buffer) => (o += d.toString()));
            c.on('close', (code) => {
              resolve({ code, out: o });
            });
          }),
      ),
    );
  }
  const lockScript = () => {
    const s = join(root, `lock-child-${(n += 1)}.mts`);
    writeFileSync(
      s,
      `import { experimentPaths, RunLock } from ${JSON.stringify(join(repo, 'scripts/simulator/output-dir.ts'))};
const [startAt, outRoot] = process.argv.slice(2);
await new Promise((r) => setTimeout(r, Math.max(0, Number(startAt) - Date.now()))); // barrier (no busy-wait)
try {
  const l = RunLock.acquire(experimentPaths(outRoot, 'test-quick'));
  console.log('ACQUIRED');
  await new Promise((r) => setTimeout(r, 1500));
  l.release();
} catch (e) { console.log('REFUSED ' + String(e.message).split('\\n')[1]); }
`,
    );
    return s;
  };

  it('six processes meeting the same STALE lock: none removes it, none acquires it', async () => {
    const dir = out();
    const p = experimentPaths(dir, 'test-quick');
    const stale = lockText({ pid: deadPid() });
    writeFileSync(p.lockPath, stale);
    const res = await race(lockScript(), 6, () => [dir]);
    expect(res.every((r) => r.code === 0)).toBe(true);
    expect(res.filter((r) => r.out.includes('ACQUIRED'))).toHaveLength(0);
    expect(res.every((r) => /REFUSED .*STALE/.test(r.out))).toBe(true);
    expect(readFileSync(p.lockPath, 'utf8')).toBe(stale);
  });

  it('six processes racing for a free lock: exactly one writer', async () => {
    for (let round = 0; round < 3; round += 1) {
      const dir = out();
      const res = await race(lockScript(), 6, () => [dir]);
      expect(
        res.filter((r) => r.out.includes('ACQUIRED')),
        res.map((r) => r.out).join('|'),
      ).toHaveLength(1);
      expect(res.filter((r) => r.out.includes('REFUSED'))).toHaveLength(5);
      expect(existsSync(experimentPaths(dir, 'test-quick').lockPath)).toBe(false);
    }
  });

  it('three processes running the same experiment, plus a restart against the running one: one writer, intact results', async () => {
    const dir = out();
    const s = join(root, `run-child-${(n += 1)}.mts`);
    writeFileSync(
      s,
      `import { runBatch } from ${JSON.stringify(join(repo, 'scripts/simulator/batch-runner.ts'))};
import { quickConfig } from ${JSON.stringify(join(repo, 'tests/simulator/helpers.ts'))};
const [startAt, outRoot, mode] = process.argv.slice(2);
await new Promise((r) => setTimeout(r, Math.max(0, Number(startAt) - Date.now()))); // barrier (no busy-wait)
try {
  const r = await runBatch({ config: quickConfig(), outRoot, mode, workers: 1 });
  console.log('DONE ' + r.resultsDigest);
} catch (e) { console.log('REFUSED ' + String(e.message).split('\\n')[0]); }
`,
    );
    const res = await race(s, 4, (i) => [dir, i === 3 ? 'RESTART' : 'FRESH']);
    const done = res.filter((r) => r.out.includes('DONE'));
    expect(done, res.map((r) => r.out).join('|')).toHaveLength(1);
    expect(done[0]?.out).toContain(await referenceDigest());
    // every other process was refused by the lock, or (if it started after the winner
    // finished) by the existing checkpoint — never a second writer
    for (const r of res.filter((x) => !x.out.includes('DONE')))
      expect(r.out).toMatch(
        /REFUSED (experiment test-quick is locked|.*already holds a checkpoint)/,
      );
    expect(existsSync(experimentPaths(dir, 'test-quick').lockPath)).toBe(false);
    const again = await run({ outRoot: dir, mode: 'RESUME' });
    expect(again.ranThisSession).toBe(0);
    expect(again.resultsDigest).toBe(await referenceDigest());
  });
});

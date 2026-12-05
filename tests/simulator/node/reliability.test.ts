/**
 * Phase 1D.2a — simulator reliability & data integrity (Node):
 *   F01 JSONL crash recovery, F02 result validation at the load / accept
 *   boundaries, F03 worker-pool lifecycle (fault injection), F04 restart /
 *   ownership / single-writer lock, F06 checkpoint schema, F07 artifact names,
 *   §12 regression experiments A–C. Every destructive test works inside its
 *   own temporary directory.
 */
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  appendFileSync,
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
import {
  artifactNames,
  runBatch,
  type RunOptions,
  type RunTestHooks,
} from '../../../scripts/simulator/batch-runner';
import {
  loadPartialResults,
  parseCheckpoint,
  readCheckpoint,
  type Checkpoint,
} from '../../../scripts/simulator/checkpoint';
import {
  artifactFileName,
  assertDistinctArtifactNames,
  LineAppender,
  readJson,
  repairJsonLinesTail,
  scanJsonLines,
  writeJson,
} from '../../../scripts/simulator/io';
import {
  experimentDirName,
  experimentPaths,
  OWNER_MARKER,
} from '../../../scripts/simulator/output-dir';
import { WorkerPool, type WorkerLike } from '../../../scripts/simulator/worker-pool';
import type { HostToWorker } from '../../../scripts/simulator/worker-protocol';
import {
  computeResultDigest,
  type MatchSimulationResult,
} from '../../../src/game/simulator/match-runner';
import { manifestOf, quickConfig } from '../helpers';

const root = mkdtempSync(join(tmpdir(), 'sim-rel-'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});
let n = 0;
const out = () => join(root, `o-${(n += 1)}`);
const run = (o: Partial<RunOptions> & { outRoot: string }) =>
  runBatch({ config: quickConfig(), mode: 'FRESH', ...o });
const caseDigests = (r: Awaited<ReturnType<typeof runBatch>>) =>
  [...r.results.entries()].sort(([a], [b]) => a - b).map(([, x]) => `${x.caseId}=${x.digest}`);
const partial = (dir: string) => join(dir, 'results.partial.jsonl');
const lineCount = (p: string) =>
  readFileSync(p, 'utf8')
    .split('\n')
    .filter((l) => l !== '').length;
/** Every file under `dir` with its content (to prove "unchanged"). */
function snapshot(dir: string): Record<string, string> {
  const o: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else o[p] = readFileSync(p, 'base64');
    }
  };
  if (existsSync(dir)) walk(dir);
  return o;
}

let fullDigest: string | null = null;
let fullCases: string[] = [];
async function full(): Promise<{ digest: string; cases: string[] }> {
  if (fullDigest === null) {
    const r = await run({ outRoot: out(), workers: 1 });
    fullDigest = r.resultsDigest;
    fullCases = caseDigests(r);
  }
  return { digest: fullDigest ?? '', cases: fullCases };
}

// ------------------------------------------------------------------ F01
describe('F01 JSONL crash recovery (byte-wise)', () => {
  const file = (name: string, bytes: Buffer | string) => {
    const p = join(root, `${name}.jsonl`);
    writeFileSync(p, bytes);
    return p;
  };
  const multi = '{"a":"紙上談兵"}\n{"b":2}\n';

  it('complete file: nothing dropped, nothing to repair', () => {
    const s = scanJsonLines(file('complete', multi));
    expect(s.lines.map((l) => l.value)).toEqual([{ a: '紙上談兵' }, { b: 2 }]);
    expect(s).toMatchObject({ droppedTailBytes: 0, unterminatedLastRecord: false });
  });

  it('incomplete last JSON: dropped and truncated at the BYTE offset (multi-byte content before it)', () => {
    const p = file('incomplete', `${multi}{"index": 9, "resu`);
    const s = scanJsonLines(p);
    expect(s.lines).toHaveLength(2);
    expect(s.validEnd).toBe(Buffer.byteLength(multi)); // ≠ multi.length (UTF-8)
    expect(Buffer.byteLength(multi)).not.toBe(multi.length);
    repairJsonLinesTail(s);
    expect(readFileSync(p, 'utf8')).toBe(multi);
    const a = new LineAppender(p);
    a.append('{"c":3}');
    a.close();
    expect(scanJsonLines(p).lines.map((l) => l.value)).toEqual([
      { a: '紙上談兵' },
      { b: 2 },
      { c: 3 },
    ]);
  });

  it('a cut multi-byte UTF-8 character in the tail is an interrupted write', () => {
    const rec = Buffer.from('{"x":"兵"}', 'utf8');
    const cut = rec.subarray(0, rec.length - 3); // inside the 3-byte character
    const p = file('utf8cut', Buffer.concat([Buffer.from(multi), cut]));
    const s = scanJsonLines(p);
    expect(s.droppedTailBytes).toBe(cut.length);
    repairJsonLinesTail(s);
    expect(readFileSync(p, 'utf8')).toBe(multi);
  });

  it('a complete last record without newline is kept and terminated', () => {
    const p = file('nonl', `${multi}{"c":3}`);
    const s = scanJsonLines(p);
    expect(s.lines).toHaveLength(3);
    expect(s.unterminatedLastRecord).toBe(true);
    repairJsonLinesTail(s);
    expect(readFileSync(p, 'utf8')).toBe(`${multi}{"c":3}\n`);
  });

  it('a corrupt MIDDLE line, a corrupt terminated line, a blank line or a complete non-record tail is refused (never skipped)', () => {
    expect(() => scanJsonLines(file('mid', '{"a":1}\n{"b":\n{"c":3}\n'))).toThrow(/corrupt line 2/);
    expect(() => scanJsonLines(file('last-term', '{"a":1}\n{"b":\n'))).toThrow(/corrupt line 2/);
    expect(() => scanJsonLines(file('blank', '{"a":1}\n\n{"c":3}\n'))).toThrow(/blank line/);
    expect(() => scanJsonLines(file('badutf8', Buffer.from([0x7b, 0xff, 0x7d, 0x0a])))).toThrow(
      /invalid UTF-8/,
    );
    expect(() => scanJsonLines(file('nonrec', '{"a":1}\n12'))).toThrow(/not a record/);
  });

  it('a file holding only a broken first line: unterminated → emptied; terminated → refused', () => {
    const p = file('only', '{"inde');
    const s = scanJsonLines(p);
    expect(s).toMatchObject({ droppedTailBytes: 6, validEnd: 0 });
    repairJsonLinesTail(s);
    expect(readFileSync(p, 'utf8')).toBe('');
    expect(() => scanJsonLines(file('only-term', '{"inde\n'))).toThrow(/corrupt line 1/);
  });

  it('repair refuses a file that changed after the scan; LineAppender refuses writes after close', () => {
    const p = file('race', `${multi}{"x`);
    const s = scanJsonLines(p);
    appendFileSync(p, 'yz');
    expect(() => {
      repairJsonLinesTail(s);
    }).toThrow(/changed/);
    const a = new LineAppender(join(root, 'closed.jsonl'));
    a.close();
    a.close(); // idempotent
    expect(() => {
      a.append('{}');
    }).toThrow(/after close/);
  });
});

// ------------------------------------------------------------------ F06
describe('F06 checkpoint schema', () => {
  const { manifest } = manifestOf(quickConfig());
  const valid = (): Record<string, unknown> => ({
    schemaVersion: 2,
    experimentId: manifest.experimentId,
    manifestHash: manifest.manifestHash,
    configHash: manifest.configHash,
    engineVersion: manifest.engineVersion,
    engineRandomVersion: manifest.engineRandomVersion,
    aiPolicyVersion: manifest.aiPolicyVersion,
    rulesetHashes: manifest.rulesets,
    state: 'INTERRUPTED',
    completedCaseIds: manifest.cases.slice(0, 3).map((c) => c.caseId),
    failedCaseIds: [manifest.cases[1]?.caseId],
    resultsFile: 'results.partial.jsonl',
  });
  const iss = (v: unknown) => {
    const p = parseCheckpoint(v);
    return p.ok ? '' : p.issues.join('\n');
  };

  it('accepts a valid v2 and a valid v1 checkpoint', () => {
    expect(parseCheckpoint(valid()).ok).toBe(true);
    expect(parseCheckpoint({ ...valid(), schemaVersion: 1 }).ok).toBe(true);
  });

  it('refuses unsupported versions, missing / unknown fields, illegal types, ids, duplicates and results files', () => {
    expect(iss({ ...valid(), schemaVersion: 3 })).toMatch(/not supported/);
    expect(iss({ ...valid(), schemaVersion: 1, state: 'SUBSET_COMPLETE' })).toMatch(/state/);
    const missing = valid();
    delete missing['configHash'];
    expect(iss(missing)).toMatch(/configHash: missing/);
    expect(iss({ ...valid(), extra: true })).toMatch(/unknown field/);
    expect(iss({ ...valid(), engineRandomVersion: '2' })).toMatch(/engineRandomVersion/);
    expect(iss({ ...valid(), manifestHash: 'xyz' })).toMatch(/manifestHash/);
    expect(iss({ ...valid(), rulesetHashes: [] })).toMatch(/rulesetHashes/);
    expect(iss({ ...valid(), state: 'DONE' })).toMatch(/state/);
    expect(iss({ ...valid(), completedCaseIds: ['has space'] })).toMatch(/legal case ids/);
    expect(iss({ ...valid(), completedCaseIds: [42] })).toMatch(/legal case ids/);
    const id = manifest.cases[0]?.caseId;
    expect(iss({ ...valid(), completedCaseIds: [id, id] })).toMatch(/duplicate case id/);
    expect(iss({ ...valid(), failedCaseIds: [manifest.cases[9]?.caseId] })).toMatch(/subset/);
    expect(iss({ ...valid(), resultsFile: '../../etc/passwd' })).toMatch(/resultsFile/);
    expect(iss([])).toMatch(/not an object/);
  });

  it('an invalid checkpoint on disk stops resume before anything is touched', async () => {
    const dir = out();
    const first = await run({ outRoot: dir, workers: 1, testHooks: { stopAfter: 2 } });
    const cpPath = join(first.dir, 'checkpoint.json');
    writeJson(cpPath, { ...(readJson(cpPath) as Record<string, unknown>), state: 42 });
    const before = snapshot(first.dir);
    await expect(run({ outRoot: dir, mode: 'RESUME' })).rejects.toThrow(/invalid checkpoint/);
    expect(snapshot(first.dir)).toEqual(before);
    writeFileSync(cpPath, '{not json');
    await expect(run({ outRoot: dir, mode: 'RESUME' })).rejects.toThrow(/not valid JSON/);
    expect(() => readCheckpoint(first.dir)).toThrow();
  });
});

// ------------------------------------------------------------------ F07
describe('F07 collision-safe artifact file names', { timeout: 120_000 }, () => {
  it('stable, readable, hashed over the full id, path-safe and bounded', () => {
    const a = 'exp:v1.2-baseline:F01+R~F03+R:r0001:A0F';
    expect(artifactFileName(a, '.replay.json')).toBe(artifactFileName(a, '.replay.json'));
    expect(artifactFileName(a, '.json')).toMatch(
      /^exp_v1\.2-baseline_F01_R_F03_R_r0001_A0F-[0-9a-f]{16}\.json$/,
    );
    // ids that normalise / truncate to the same prefix get different names
    expect(artifactFileName('a:b', '')).not.toBe(artifactFileName('a/b', ''));
    const long1 = `${'x'.repeat(200)}1`;
    const long2 = `${'x'.repeat(200)}2`;
    expect(artifactFileName(long1, '')).not.toBe(artifactFileName(long2, ''));
    expect(artifactFileName(long1, '.replay.json').length).toBeLessThanOrEqual(80 + 1 + 16 + 12);
    for (const evil of ['../../etc/passwd', '..', '.', '/abs', 'a\\b', '']) {
      const nm = artifactFileName(evil, '.json');
      expect(nm).not.toMatch(/[/\\]/);
      expect(nm.startsWith('.')).toBe(false);
    }
    expect(() => artifactFileName('a', '/x')).toThrow(/suffix/);
  });

  it('a (simulated) name collision is refused instead of overwriting', () => {
    expect(() => {
      assertDistinctArtifactNames(['a', 'b'], () => 'same');
    }).toThrow(/collision/);
    expect(() => {
      assertDistinctArtifactNames(['a', 'a', 'b']);
    }).not.toThrow();
  });

  it('failure records and replays use the same naming; retry-failed removes the stale failure artifact', async () => {
    const dir = out();
    const r = await run({
      outRoot: dir,
      workers: 1,
      testHooks: { crashOnIndex: 4 },
      replayMode: { mode: 'ALL' },
    });
    const c = r.manifest.cases[4];
    if (c === undefined) throw new Error('case');
    const names = artifactNames(c.caseId);
    expect(readdirSync(join(r.dir, 'failures'))).toEqual([names.failure]);
    const c0 = r.manifest.cases[0];
    if (c0 === undefined) throw new Error('case');
    expect(existsSync(join(r.dir, 'replays', artifactNames(c0.caseId).replay))).toBe(true);
    const retried = await run({ outRoot: dir, workers: 1, mode: 'RETRY_FAILED' });
    expect(retried.results.get(4)?.status).toBe('COMPLETED');
    expect(existsSync(join(r.dir, 'failures', names.failure))).toBe(false);
    expect(retried.resultsDigest).toBe((await full()).digest);
  });
});

// ------------------------------------------------------------------ F02 at the boundaries + F01 resume
describe(
  'F01 / F02 resume: repair, validation, duplicates (Experiment B)',
  { timeout: 240_000 },
  () => {
    it('resume → interrupt → resume over broken tails gives the uninterrupted digest; extra resumes add nothing', async () => {
      const ref = await full();
      const dir = out();
      const a = await run({ outRoot: dir, workers: 2, testHooks: { stopAfter: 5 } });
      expect(a.interrupted).toBe(true);
      const rec = Buffer.from('{"index":7,"result":{"caseId":"兵', 'utf8');
      appendFileSync(partial(a.dir), rec.subarray(0, rec.length - 1)); // cut inside a character
      const b = await run({
        outRoot: dir,
        workers: 1,
        mode: 'RESUME',
        testHooks: { stopAfter: 6 },
      });
      expect(b.interrupted).toBe(true);
      expect(b.recovery?.droppedTailBytes).toBe(rec.length - 1);
      expect(b.recovery?.repaired).toBe(true);
      appendFileSync(partial(a.dir), '{"index": 3, "res');
      const c = await run({ outRoot: dir, workers: 2, mode: 'RESUME' });
      expect(c.interrupted).toBe(false);
      expect(c.resultsDigest).toBe(ref.digest);
      expect(caseDigests(c)).toEqual(ref.cases);
      expect(lineCount(partial(a.dir))).toBe(24);
      expect(scanJsonLines(partial(a.dir)).droppedTailBytes).toBe(0);
      for (let i = 0; i < 2; i += 1) {
        const again = await run({ outRoot: dir, workers: 1, mode: 'RESUME' });
        expect(again.ranThisSession).toBe(0);
        expect(again.resultsDigest).toBe(ref.digest);
      }
      expect(lineCount(partial(a.dir))).toBe(24);
      expect((readCheckpoint(a.dir) as Checkpoint).state).toBe('COMPLETE');
    });

    it('resume / retry keep the subset selection of the run they continue (a subset never silently grows)', async () => {
      const dir = out();
      const a = await run({ outRoot: dir, workers: 1, maxMatches: 6 });
      expect(a.targetIndices).toHaveLength(6);
      expect((readCheckpoint(a.dir) as Checkpoint).state).toBe('SUBSET_COMPLETE');
      const resumed = await run({ outRoot: dir, workers: 1, mode: 'RESUME' });
      expect(resumed.targetIndices).toHaveLength(6);
      expect(resumed.ranThisSession).toBe(0);
      const ranged = await run({ outRoot: dir, workers: 1, mode: 'RESUME', caseRange: [0, 9] });
      expect(ranged.ranThisSession).toBe(4); // an explicit new selection is honoured
      const again = await run({ outRoot: dir, workers: 1, mode: 'RETRY_FAILED' });
      expect(again.targetIndices).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      expect(again.ranThisSession).toBe(0);
    });

    it('a stored result whose content changed but kept its digest is rejected; the file is left untouched', async () => {
      const dir = out();
      const a = await run({ outRoot: dir, workers: 1, testHooks: { stopAfter: 4 } });
      const lines = readFileSync(partial(a.dir), 'utf8').trim().split('\n');
      const l1 = JSON.parse(lines[1] ?? '') as { result: { playerTurns: number } };
      l1.result.playerTurns += 1;
      lines[1] = JSON.stringify(l1);
      writeFileSync(partial(a.dir), `${lines.join('\n')}\n`);
      const before = snapshot(a.dir);
      await expect(run({ outRoot: dir, mode: 'RESUME' })).rejects.toThrow(
        /line 2: stored result rejected/,
      );
      expect(snapshot(a.dir)).toEqual(before);
    });

    it('duplicate lines: identical digest counted once; different digest refused', async () => {
      const dir = out();
      const a = await run({ outRoot: dir, workers: 1, testHooks: { stopAfter: 3 } });
      const lines = readFileSync(partial(a.dir), 'utf8').trim().split('\n');
      appendFileSync(partial(a.dir), `${lines[0] ?? ''}\n`);
      const loaded = loadPartialResults(a.dir, a.manifest);
      expect(loaded.results.size).toBe(3);
      expect(loaded.recovery.duplicateLines).toBe(1);
      // the same case with ANOTHER valid result (taken from a different case is caught by identity;
      // here: a re-digested edit = a different but internally consistent result)
      const l0 = JSON.parse(lines[0] ?? '') as {
        index: number;
        result: MatchSimulationResult & { report: { totals: { moves: number } } };
      };
      l0.result.report.totals.moves += 1;
      const other = { ...l0, result: { ...l0.result, digest: computeResultDigest(l0.result) } };
      appendFileSync(partial(a.dir), `${JSON.stringify(other)}\n`);
      expect(() => loadPartialResults(a.dir, a.manifest)).toThrow(
        /stored twice with different results/,
      );
    });

    it('the checkpoint may lag the JSONL (normal); a checkpoint claiming a case the JSONL lacks re-runs it', async () => {
      const ref = await full();
      const dir = out();
      const a = await run({ outRoot: dir, workers: 1, testHooks: { stopAfter: 6 } });
      const cpPath = join(a.dir, 'checkpoint.json');
      const cp = readJson(cpPath) as Checkpoint;
      // lag: the checkpoint forgets two persisted cases
      writeJson(cpPath, {
        ...cp,
        completedCaseIds: cp.completedCaseIds.slice(0, -2),
        failedCaseIds: [],
      });
      const lag = await run({
        outRoot: dir,
        workers: 1,
        mode: 'RESUME',
        testHooks: { stopAfter: 1 },
      });
      expect(lag.recovery?.checkpointClaimedButMissing).toBe(0);
      expect(lag.results.size).toBe(7); // 6 persisted (not re-run) + 1 new
      // ahead: the checkpoint claims a case that is not persisted
      const cp2 = readJson(cpPath) as Checkpoint;
      const missing = a.manifest.cases[20]?.caseId ?? '';
      writeJson(cpPath, { ...cp2, completedCaseIds: [...cp2.completedCaseIds, missing] });
      const ahead = await run({ outRoot: dir, workers: 2, mode: 'RESUME' });
      expect(ahead.recovery?.checkpointClaimedButMissing).toBe(1);
      expect(ahead.results.get(20)?.caseId).toBe(missing); // re-run, not assumed
      expect(ahead.resultsDigest).toBe(ref.digest);
      // a checkpoint naming a case of ANOTHER manifest is refused
      const cp3 = readJson(cpPath) as Checkpoint;
      writeJson(cpPath, {
        ...cp3,
        completedCaseIds: [...cp3.completedCaseIds, 'other:x:y:r0000:A0F'],
      });
      await expect(run({ outRoot: dir, mode: 'RESUME' })).rejects.toThrow(/not in this manifest/);
    });

    it('the report command path (writeReport) refuses a corrupt result', async () => {
      const { writeReport } = await import('../../../scripts/simulator/report-writer');
      const r = await run({ outRoot: out(), workers: 1 });
      const bad = new Map(r.results);
      const x = bad.get(0);
      if (x === undefined) throw new Error('result');
      bad.set(0, { ...x, playerTurns: x.playerTurns + 1 });
      expect(() => writeReport(r.dir, r.manifest, bad, 't', false)).toThrow(
        /invalid simulation result/,
      );
    });
  },
);

// ------------------------------------------------------------------ F03 (fake workers)
type Behaviour = (w: FakeWorker, m: HostToWorker) => void;
class FakeWorker extends EventEmitter implements WorkerLike {
  terminated = false;
  constructor(
    readonly id: number,
    private readonly behave: Behaviour,
    private readonly rogue = false,
  ) {
    super();
  }
  postMessage(m: HostToWorker): void {
    setImmediate(() => {
      if (!this.terminated || this.rogue) this.behave(this, m);
    });
  }
  terminate(): Promise<number> {
    if (!this.terminated) {
      this.terminated = true;
      setImmediate(() => this.emit('exit', 1));
    }
    return Promise.resolve(1);
  }
  reply(m: unknown): void {
    if (!this.terminated || this.rogue) this.emit('message', m);
  }
  die(code: number): void {
    if (this.terminated) return;
    this.terminated = true;
    this.emit('exit', code);
  }
}

describe('F03 worker pool lifecycle (fault injection)', { timeout: 60_000 }, () => {
  const { manifest } = manifestOf(quickConfig());
  const init = {
    config: quickConfig(),
    manifest,
    execution: { workers: 1, replayPolicy: { mode: 'NONE' } },
  } as never;
  const ok: Behaviour = (w, m) => {
    if (m.type === 'init') w.reply({ type: 'ready', workerId: w.id });
    else if (m.type === 'run')
      w.reply({
        type: 'result',
        workerId: w.id,
        index: m.index,
        output: { result: { caseId: manifest.cases[m.index]?.caseId } },
        busyMs: 1,
      });
    else w.die(0);
  };
  const pool = (
    size: number,
    behave: (id: number) => Behaviour,
    made: FakeWorker[],
    max?: number,
    rogue = false,
  ) =>
    new WorkerPool(size, init, {
      ...(max === undefined ? {} : { maxReplacements: max }),
      createWorker: (id) => {
        const w = new FakeWorker(id, behave(id), rogue);
        made.push(w);
        return w;
      },
    });
  const idx = manifest.cases.map((c) => c.index);

  it('normal run: every case once, workers end with exit 0, promise resolves once', async () => {
    const made: FakeWorker[] = [];
    const seen: number[] = [];
    const s = await pool(3, () => ok, made).run(idx, (r) => seen.push(r.index));
    expect([...seen].sort((a, b) => a - b)).toEqual(idx);
    expect(s.replacements).toBe(0);
    expect(made.every((w) => w.terminated)).toBe(true);
  });

  it('a worker constructor that throws aborts the pool and terminates the others', async () => {
    const made: FakeWorker[] = [];
    const p = new WorkerPool(3, init, {
      createWorker: (id) => {
        if (id === 1) throw new Error('boom');
        const w = new FakeWorker(id, ok);
        made.push(w);
        return w;
      },
    });
    await expect(p.run(idx, () => undefined)).rejects.toThrow(/could not start worker 1: boom/);
    expect(made.every((w) => w.terminated)).toBe(true);
  });

  it('one worker of several fails to initialise → abort, all terminated, no result after the rejection', async () => {
    const made: FakeWorker[] = [];
    let calls = 0;
    const behave =
      (id: number): Behaviour =>
      (w, m) => {
        if (m.type === 'init' && id === 2)
          w.reply({ type: 'init-error', workerId: id, message: 'bad' });
        else ok(w, m);
      };
    const p = pool(3, behave, made, undefined, true).run(idx, () => (calls += 1));
    await expect(p).rejects.toThrow(/worker 2 could not initialise: bad/);
    const atReject = calls;
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toBe(atReject); // rogue workers kept talking: ignored
    expect(made.every((w) => w.terminated)).toBe(true);
  });

  it('a throwing result handler (e.g. disk full) aborts once; later results of other workers are ignored', async () => {
    const made: FakeWorker[] = [];
    let calls = 0;
    const p = pool(3, () => ok, made, undefined, true).run(idx, () => {
      calls += 1;
      if (calls === 2) throw new Error('ENOSPC: no space left on device');
    });
    await expect(p).rejects.toThrow(/result handling failed.*ENOSPC/);
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toBe(2);
    expect(made.every((w) => w.terminated)).toBe(true);
  });

  it('protocol violations abort: wrong index, duplicate result, wrong case id, malformed / unknown messages', async () => {
    const variants: Record<string, Behaviour> = {
      'result index': (w, m) => {
        if (m.type === 'run')
          w.reply({
            type: 'result',
            workerId: w.id,
            index: m.index + 1,
            output: { result: { caseId: 'x' } },
            busyMs: 0,
          });
        else ok(w, m);
      },
      'protocol violation: result': (w, m) => {
        ok(w, m);
        if (m.type === 'run') ok(w, m);
      },
      'manifest case id': (w, m) => {
        if (m.type === 'run')
          w.reply({
            type: 'result',
            workerId: w.id,
            index: m.index,
            output: { result: { caseId: 'x' } },
            busyMs: 0,
          });
        else ok(w, m);
      },
      'malformed message': (w, m) => {
        if (m.type === 'run') w.reply(42);
        else ok(w, m);
      },
      'unknown message type': (w, m) => {
        if (m.type === 'run') w.reply({ type: 'hello' });
        else ok(w, m);
      },
      'unexpected ready': (w, m) => {
        ok(w, m);
        if (m.type === 'run') w.reply({ type: 'ready', workerId: w.id });
      },
    };
    for (const [msg, behave] of Object.entries(variants)) {
      const made: FakeWorker[] = [];
      const seen = new Set<number>();
      let dup = false;
      await expect(
        pool(2, () => behave, made).run(idx, (r) => {
          if (seen.has(r.index)) dup = true;
          seen.add(r.index);
        }),
      ).rejects.toThrow(new RegExp(msg.replace(/[()]/g, '.')));
      expect(dup).toBe(false); // never counted twice
      expect(made.every((w) => w.terminated)).toBe(true);
    }
  });

  it('a worker exiting (code 0 or ≠ 0) mid-case → WORKER_FAILURE for that case once (error + exit = one replacement)', async () => {
    const made: FakeWorker[] = [];
    const results = new Map<number, string>();
    const behave = (): Behaviour => (w, m) => {
      if (m.type === 'run' && m.index === 3) {
        w.emit('error', new Error('thrown in worker'));
        w.die(1);
      } else if (m.type === 'run' && m.index === 5) w.die(0);
      else ok(w, m);
    };
    const s = await pool(2, behave, made).run(idx, (r) =>
      results.set(r.index, r.output.result.status),
    );
    expect(results.size).toBe(24);
    expect(results.get(3)).toBe('WORKER_FAILURE');
    expect(results.get(5)).toBe('WORKER_FAILURE');
    expect(s.replacements).toBe(2);
  });

  it('replacements beyond the limit abort the pool (and terminate the survivors)', async () => {
    const made: FakeWorker[] = [];
    const behave: Behaviour = (w, m) => {
      if (m.type === 'run') w.die(3);
      else ok(w, m);
    };
    await expect(pool(2, () => behave, made, 3).run(idx, () => undefined)).rejects.toThrow(
      /too many worker failures \(4\)/,
    );
    expect(made).toHaveLength(2 + 3);
    expect(made.every((w) => w.terminated)).toBe(true);
  });

  it('workers never inherit main-entry-only flags (eval input type, debugger)', async () => {
    const { workerExecArgv } = await import('../../../scripts/simulator/worker-pool');
    expect(
      workerExecArgv([
        '--input-type=module',
        '--inspect-brk',
        '--input-type',
        'commonjs',
        '--import',
        'tsx',
      ]),
    ).toEqual(['--import', 'tsx']);
    expect(workerExecArgv(['--max-old-space-size=512'])).toEqual([
      '--max-old-space-size=512',
      '--import',
      'tsx',
    ]);
  });

  it('stop() (SIGINT): running cases finish, nothing new is dispatched, the pool resolves', async () => {
    const made: FakeWorker[] = [];
    const p = pool(2, () => ok, made);
    let calls = 0;
    const s = await p.run(idx, () => {
      calls += 1;
      if (calls === 3) p.stop();
    });
    expect(calls).toBeLessThanOrEqual(4);
    expect(calls).toBeGreaterThanOrEqual(3);
    expect(s.workers).toBe(2);
  });
});

// ------------------------------------------------------------------ F03 (real workers, Experiment C)
describe(
  'F03 real worker threads: failures abort cleanly, persisted results survive (Experiment C)',
  { timeout: 240_000 },
  () => {
    it('init failure, wrong index, duplicate, result write failure, artifact write failure, handler throw, tampered result', async () => {
      const ref = await full();
      const cases: [RunTestHooks, RegExp, number][] = [
        [{ initErrorOnWorker: 1 }, /worker 1 could not initialise/, 3],
        [{ wrongIndexOnIndex: 4 }, /result index 5 ≠ assigned case 4/, 2],
        [{ duplicateResultOnIndex: 2 }, /worker \d protocol violation: result/, 2],
        [{ failResultWriteOnIndex: 6 }, /ENOSPC.*results/, 1],
        [{ failArtifactWriteOnIndex: 6 }, /ENOSPC.*artifact/, 1],
        [{ throwInResultHandlerOnIndex: 1 }, /result handler failure/, 2],
        [{ tamperResultOnIndex: 2 }, /worker result rejected/, 1],
      ];
      for (const [hooks, err, workers] of cases) {
        const dir = out();
        await expect(run({ outRoot: dir, workers, testHooks: hooks })).rejects.toThrow(err);
        const exp = join(dir, 'test-quick');
        const cp = readCheckpoint(exp);
        expect(cp?.state).toBe('INTERRUPTED');
        // everything persisted is valid; the lock was released; resume completes to the reference digest
        const loaded = loadPartialResults(exp, manifestOf(quickConfig()).manifest);
        expect(loaded.results.size).toBe(cp?.completedCaseIds.length);
        expect(existsSync(experimentPaths(dir, 'test-quick').lockPath)).toBe(false);
        const resumed = await run({ outRoot: dir, workers: 2, mode: 'RESUME' });
        expect(resumed.resultsDigest).toBe(ref.digest);
      }
    });

    it('child process: after aborted runs and a real SIGINT no worker / handle is left and the process exits by itself', async () => {
      const ref = await full();
      const script = `
      import { runBatch } from './scripts/simulator/batch-runner.ts';
      import { quickConfig } from './tests/simulator/helpers.ts';
      const outRoot = ${JSON.stringify(join(root, 'child'))};
      const errors = [];
      for (const testHooks of [{ initErrorOnWorker: 0 }, { throwInResultHandlerOnIndex: 2 }, { failResultWriteOnIndex: 3 }]) {
        try { await runBatch({ config: quickConfig(), outRoot, mode: 'RESTART', workers: 2, testHooks }); }
        catch (e) { errors.push(String(e.message).split('\\n')[0]); }
      }
      const p = runBatch({ config: quickConfig(), outRoot, mode: 'RESTART', workers: 2 });
      process.kill(process.pid, 'SIGINT');
      const interrupted = await p;
      const resumed = await runBatch({ config: quickConfig(), outRoot, mode: 'RESUME', workers: 2 });
      const res = process.getActiveResourcesInfo().filter((r) => r !== 'TTYWrap');
      console.log(JSON.stringify({ errors, interrupted: interrupted.interrupted, ran: interrupted.ranThisSession, resumed: resumed.resultsDigest, res }));
    `;
      const r = spawnSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', script],
        {
          encoding: 'utf8',
          timeout: 180_000,
        },
      );
      expect(r.signal).toBeNull(); // not killed by the timeout: nothing kept the process alive
      expect(r.status).toBe(0);
      const o = JSON.parse(r.stdout.trim().split('\n').pop() ?? '{}') as {
        errors: string[];
        interrupted: boolean;
        ran: number;
        resumed: string;
        res: string[];
      };
      expect(o.errors).toHaveLength(3);
      expect(o.interrupted).toBe(true);
      expect(o.ran).toBeLessThan(24);
      expect(o.resumed).toBe(ref.digest);
      expect(o.res.filter((x) => /Worker|MessagePort|FSReqCallback/.test(x))).toEqual([]);
    });
  },
);

// ------------------------------------------------------------------ F04
describe('F04 restart safety, ownership and the single-writer lock', { timeout: 240_000 }, () => {
  it('dangerous / unportable experiment ids are refused as directory names', () => {
    for (const bad of [
      '.',
      '..',
      'a/b',
      'a\\b',
      'CON',
      'nul.txt',
      'x.',
      'a..b',
      '-x',
      'x'.repeat(65),
      '',
    ]) {
      expect(() => experimentDirName(bad)).toThrow(/cannot be used as an output directory/);
    }
    expect(experimentDirName('pilot-a-formation-144')).toBe('pilot-a-formation-144');
  });

  it('restart of a nonexistent directory creates it with an ownership marker; normal restart re-creates it', async () => {
    const dir = out();
    const r = await run({ outRoot: dir, workers: 1, mode: 'RESTART' });
    expect(readJson(join(r.dir, OWNER_MARKER))).toEqual({
      kind: 'paper-tactics-simulator-output',
      schemaVersion: 1,
      experimentId: 'test-quick',
    });
    writeFileSync(join(r.dir, 'stale.txt'), 'x');
    const again = await run({ outRoot: dir, workers: 1, mode: 'RESTART' });
    expect(again.ranThisSession).toBe(24);
    expect(existsSync(join(r.dir, 'stale.txt'))).toBe(false);
  });

  it('refuses to delete or use: another experiment, a user folder, a pre-1D.2a run without marker, a case-variant id; files unchanged', async () => {
    const setups: [string, (d: string) => void, RegExp][] = [
      [
        'other experiment',
        (d) => {
          writeJson(join(d, OWNER_MARKER), {
            kind: 'paper-tactics-simulator-output',
            schemaVersion: 1,
            experimentId: 'other',
          });
        },
        /belongs to experiment "other"/,
      ],
      [
        'user folder',
        (d) => {
          writeFileSync(join(d, 'thesis.docx'), 'precious');
        },
        /no simulator ownership marker/,
      ],
      [
        'legacy run',
        (d) => {
          writeJson(join(d, 'checkpoint.json'), { schemaVersion: 1 });
        },
        /no simulator ownership marker/,
      ],
      [
        'case variant',
        (d) => {
          writeJson(join(d, OWNER_MARKER), {
            kind: 'paper-tactics-simulator-output',
            schemaVersion: 1,
            experimentId: 'TEST-QUICK',
          });
        },
        /belongs to experiment "TEST-QUICK"/,
      ],
      [
        'bad marker',
        (d) => {
          writeFileSync(join(d, OWNER_MARKER), '{oops');
        },
        /not valid JSON/,
      ],
    ];
    for (const [, make, err] of setups) {
      const dir = out();
      const exp = join(dir, 'test-quick');
      mkdirSync(exp, { recursive: true });
      make(exp);
      writeFileSync(join(dir, 'sibling.txt'), 'keep');
      const before = { ...snapshot(dir) };
      for (const mode of ['RESTART', 'FRESH', 'RESUME'] as const)
        await expect(run({ outRoot: dir, mode })).rejects.toThrow(err);
      expect(snapshot(dir)).toEqual(before);
    }
  });

  it('a symbolic link (path escape) in place of the experiment directory is refused; its target is untouched', async () => {
    const dir = out();
    const victim = join(root, `victim-${n}`);
    mkdirSync(victim, { recursive: true });
    writeJson(join(victim, OWNER_MARKER), {
      kind: 'paper-tactics-simulator-output',
      schemaVersion: 1,
      experimentId: 'test-quick',
    });
    writeFileSync(join(victim, 'data.txt'), 'keep');
    mkdirSync(dir, { recursive: true });
    try {
      symlinkSync(victim, join(dir, 'test-quick'), 'junction');
    } catch {
      return; // environment without symlink support: covered by the Linux CI
    }
    const before = snapshot(victim);
    for (const mode of ['RESTART', 'FRESH'] as const)
      await expect(run({ outRoot: dir, mode })).rejects.toThrow(/symbolic link/);
    expect(snapshot(victim)).toEqual(before);
    // the output ROOT itself may be a symlink: it is resolved first
    const linkRoot = join(root, `linkroot-${n}`);
    const realRoot = out();
    mkdirSync(realRoot, { recursive: true });
    symlinkSync(realRoot, linkRoot, 'junction');
    const ok = await run({ outRoot: linkRoot, workers: 1 });
    expect(ok.interrupted).toBe(false);
  });

  it('fresh run: refuses results without a checkpoint; adopts an empty directory', async () => {
    const dir = out();
    const a = await run({ outRoot: dir, workers: 1, testHooks: { stopAfter: 2 } });
    rmSync(join(a.dir, 'checkpoint.json'));
    await expect(run({ outRoot: dir, mode: 'FRESH' })).rejects.toThrow(
      /results without a valid checkpoint/,
    );
    const empty = out();
    mkdirSync(join(empty, 'test-quick'), { recursive: true });
    const ok = await run({ outRoot: empty, workers: 1, testHooks: { stopAfter: 1 } });
    expect(ok.ranThisSession).toBeGreaterThanOrEqual(1);
  });

  it('two runs on the same directory: the second (any mode) is refused while the first holds the lock', async () => {
    const dir = out();
    const first = run({ outRoot: dir, workers: 1 });
    for (const mode of ['FRESH', 'RESTART', 'RESUME'] as const)
      await expect(run({ outRoot: dir, mode })).rejects.toThrow(/another simulator run holds/);
    const done = await first;
    expect(done.resultsDigest).toBe((await full()).digest);
    expect(existsSync(experimentPaths(dir, 'test-quick').lockPath)).toBe(false);
    const resumed = await run({ outRoot: dir, mode: 'RESUME' });
    expect(resumed.ranThisSession).toBe(0);
  });

  it('stale lock policy: a dead PID on this host is removed; a live PID or another host is refused', async () => {
    const dir = out();
    const lockPath = experimentPaths(dir, 'test-quick').lockPath;
    const lock = (pid: number, host: string) => {
      writeFileSync(
        lockPath,
        JSON.stringify({
          kind: 'paper-tactics-simulator-lock',
          schemaVersion: 1,
          experimentId: 'test-quick',
          pid,
          hostname: host,
          token: 't',
          startedAt: 'x',
        }),
      );
    };
    const dead = spawnSync(process.execPath, ['-e', '']).pid;
    lock(dead, hostname());
    const logs: string[] = [];
    const r = await run({
      outRoot: dir,
      workers: 1,
      log: (s) => logs.push(s),
      testHooks: { stopAfter: 1 },
    });
    expect(logs.some((l) => /removing stale lock/.test(l))).toBe(true);
    expect(r.ranThisSession).toBeGreaterThanOrEqual(1);
    lock(process.pid, hostname());
    await expect(run({ outRoot: dir, mode: 'RESUME' })).rejects.toThrow(
      /another simulator run holds/,
    );
    lock(dead, 'another-host');
    await expect(run({ outRoot: dir, mode: 'RESUME' })).rejects.toThrow(/on another-host/);
    writeFileSync(lockPath, '');
    await expect(run({ outRoot: dir, mode: 'RESUME' })).rejects.toThrow(/unreadable lock/);
    rmSync(lockPath);
    const done = await run({ outRoot: dir, mode: 'RESUME' });
    expect(done.resultsDigest).toBe((await full()).digest);
  });
});

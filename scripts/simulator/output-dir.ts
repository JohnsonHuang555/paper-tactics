/**
 * Output directory safety (Phase 1D.2a F04).
 *
 * Layout under an output root:
 *
 *   <root>/<experimentId>/                     experiment directory
 *   <root>/<experimentId>/.paper-tactics-experiment.json   ownership marker
 *   <root>/.<experimentId>.sim-lock            exclusive run lock (OUTSIDE the
 *                                              directory, so it survives a restart)
 *
 * Rules:
 *  - The directory name IS the experiment id (no normalisation, no
 *    truncation): ids that are unsafe as a path component on Linux, macOS or
 *    Windows ('.', '..', separators, reserved device names, trailing dot,
 *    > 64 chars) are refused.
 *  - The root is resolved with `realpath`; the experiment directory must be a
 *    real directory (not a symbolic link / junction) whose real path is a
 *    DIRECT child of the real root — never the root itself, never a parent.
 *  - Ownership = a valid marker naming exactly this experiment id. RESTART
 *    deletes only a directory proven to be owned; anything else (another
 *    experiment, a user folder, a pre-1D.2a directory without marker) is
 *    refused and left untouched.
 *  - FRESH never appends to an existing run: a directory with a checkpoint or
 *    with result files but no checkpoint is refused (use resume / restart).
 *  - One writer per experiment directory: the lock is created with O_EXCL.
 *    FAIL-CLOSED (Phase 1D.2b F08): an existing lock is NEVER removed by the
 *    simulator — not even a provably stale one — because "read, decide, then
 *    unlink" is not atomic: two processes that both judged the same old lock
 *    stale could each delete it, and the later unlink would remove the lock
 *    the earlier one had just created. The refusal message carries a
 *    diagnosis (owner PID running / not running (ESRCH) / not checkable
 *    (EPERM) / other host / malformed / other experiment) and the manual
 *    recovery rule: delete the lock file only after making sure no simulator
 *    is running for that experiment.
 *  - Scope: processes that follow this protocol on one host and one local
 *    file system. Not a defence against a third party deleting or editing
 *    files; network file systems, PID reuse and cross-host coordination are
 *    not covered (SIMULATOR_IMPLEMENTATION §8.6).
 */
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
} from 'node:fs';
import { hostname } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { CHECKPOINT_FILE, PARTIAL_RESULTS } from './checkpoint';
import { NODE_WRITE_OPS, readJson, writeAll, writeJson, type WriteOps } from './io';

export const OWNER_MARKER = '.paper-tactics-experiment.json';
const MARKER_KIND = 'paper-tactics-simulator-output';
const LOCK_KIND = 'paper-tactics-simulator-lock';
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
/** Files whose presence means "this directory holds simulator results". */
const RESULT_FILES = [PARTIAL_RESULTS, 'match-results.jsonl', 'summary.json'];

/** Validate an experiment id as a single, portable path component. Throws. */
export function experimentDirName(experimentId: string): string {
  if (
    !NAME.test(experimentId) ||
    experimentId.endsWith('.') ||
    experimentId.includes('..') ||
    WINDOWS_RESERVED.test(experimentId)
  ) {
    throw new Error(
      `experiment id ${JSON.stringify(experimentId)} cannot be used as an output directory name`,
    );
  }
  return experimentId;
}

export interface ExperimentPaths {
  /** Real (symlink-resolved) output root. */
  readonly root: string;
  /** `<root>/<experimentId>` (not yet checked). */
  readonly dir: string;
  readonly lockPath: string;
  readonly experimentId: string;
}

/** Resolve the output paths of an experiment (creates the root if needed). */
export function experimentPaths(outRoot: string, experimentId: string): ExperimentPaths {
  const name = experimentDirName(experimentId);
  mkdirSync(outRoot, { recursive: true });
  const root = realpathSync.native(outRoot);
  return { root, dir: join(root, name), lockPath: join(root, `.${name}.sim-lock`), experimentId };
}

export type DirState =
  | { readonly kind: 'ABSENT' }
  | { readonly kind: 'EMPTY' }
  | { readonly kind: 'OWNED'; readonly hasCheckpoint: boolean; readonly hasResults: boolean }
  | { readonly kind: 'FOREIGN'; readonly reason: string };

/** Classify the experiment directory. Never modifies anything. */
export function inspectExperimentDir(p: ExperimentPaths): DirState {
  if (!existsSync(p.dir)) {
    // a dangling symlink also "does not exist" for existsSync
    try {
      lstatSync(p.dir);
      return { kind: 'FOREIGN', reason: 'is a dangling symbolic link' };
    } catch {
      return { kind: 'ABSENT' };
    }
  }
  const st = lstatSync(p.dir);
  if (st.isSymbolicLink()) return { kind: 'FOREIGN', reason: 'is a symbolic link / junction' };
  if (!st.isDirectory()) return { kind: 'FOREIGN', reason: 'is not a directory' };
  const real = realpathSync.native(p.dir);
  const rel = relative(p.root, real);
  if (
    rel === '' ||
    isAbsolute(rel) ||
    rel.startsWith('..') ||
    rel.includes(sep) ||
    rel !== relative(p.root, p.dir)
  )
    return { kind: 'FOREIGN', reason: `resolves outside ${p.root} or to another name (${real})` };
  const entries = readdirSync(p.dir);
  if (entries.length === 0) return { kind: 'EMPTY' };
  const markerPath = join(p.dir, OWNER_MARKER);
  if (!entries.includes(OWNER_MARKER))
    return { kind: 'FOREIGN', reason: 'has no simulator ownership marker' };
  if (!lstatSync(markerPath).isFile())
    return { kind: 'FOREIGN', reason: 'ownership marker is not a regular file' };
  let marker: unknown;
  try {
    marker = readJson(markerPath);
  } catch {
    return { kind: 'FOREIGN', reason: 'ownership marker is not valid JSON' };
  }
  const m = marker as Record<string, unknown> | null;
  if (
    typeof m !== 'object' ||
    m === null ||
    m['kind'] !== MARKER_KIND ||
    m['schemaVersion'] !== 1 ||
    Object.keys(m).length !== 3
  )
    return { kind: 'FOREIGN', reason: 'ownership marker is malformed' };
  if (m['experimentId'] !== p.experimentId)
    return {
      kind: 'FOREIGN',
      reason: `belongs to experiment ${JSON.stringify(m['experimentId'])}`,
    };
  // the simulator's own files / folders must be what they claim to be (no links)
  for (const e of entries) {
    const st = lstatSync(join(p.dir, e));
    if (
      KNOWN_DIRS.includes(e)
        ? !st.isDirectory() || st.isSymbolicLink()
        : KNOWN_FILES.includes(e) && !st.isFile()
    )
      return {
        kind: 'FOREIGN',
        reason: `has an unexpected ${st.isSymbolicLink() ? 'symbolic link' : 'entry type'} at ${e}`,
      };
  }
  return {
    kind: 'OWNED',
    hasCheckpoint: entries.includes(CHECKPOINT_FILE),
    hasResults: RESULT_FILES.some((f) => entries.includes(f)),
  };
}

/** Files and folders the simulator writes inside an experiment directory. */
const KNOWN_FILES = [
  OWNER_MARKER,
  CHECKPOINT_FILE,
  PARTIAL_RESULTS,
  'match-results.jsonl',
  'summary.json',
  'summary.md',
  'manifest.json',
  'manifest-summary.json',
  'resolved-config.json',
  'performance.json',
  'matchup-matrix.csv',
  'formation-summary.csv',
  'strategy-summary.csv',
  'card-usage.csv',
  'draw-diagnostics.csv',
];
const KNOWN_DIRS = ['failures', 'replays'];

function writeMarker(p: ExperimentPaths): void {
  writeJson(join(p.dir, OWNER_MARKER), {
    kind: MARKER_KIND,
    schemaVersion: 1,
    experimentId: p.experimentId,
  });
}

export type PrepareMode = 'FRESH' | 'RESUME' | 'RETRY_FAILED' | 'RESTART';

/**
 * Make the experiment directory ready for `mode` or throw WITHOUT changing
 * anything. Must be called while holding the run lock.
 */
export function prepareExperimentDir(p: ExperimentPaths, mode: PrepareMode): void {
  const st = inspectExperimentDir(p);
  if (st.kind === 'FOREIGN')
    throw new Error(`refusing to use ${p.dir}: it ${st.reason} (not this experiment's output)`);
  if (mode === 'RESUME' || mode === 'RETRY_FAILED') {
    if (st.kind !== 'OWNED' || !st.hasCheckpoint)
      throw new Error(`${p.dir} has no checkpoint to resume`);
    return;
  }
  if (mode === 'FRESH' && st.kind === 'OWNED') {
    if (st.hasCheckpoint)
      throw new Error(`${p.dir} already holds a checkpoint: use resume, retry-failed or restart`);
    if (st.hasResults)
      throw new Error(
        `${p.dir} holds simulator results without a valid checkpoint: inspect them, then use restart`,
      );
    return; // marker only
  }
  if (mode === 'RESTART' && st.kind === 'OWNED') {
    // proven: a real directory, direct child of the real root, owned by this experiment id
    rmSync(p.dir, { recursive: true, force: false });
  }
  mkdirSync(p.dir, { recursive: true });
  writeMarker(p);
}

export interface LockInfo {
  readonly kind: typeof LOCK_KIND;
  readonly schemaVersion: 1;
  readonly experimentId: string;
  readonly pid: number;
  readonly hostname: string;
  readonly token: string;
  readonly startedAt: string;
}

/** Result of probing a PID with signal 0: only ESRCH proves the process is gone. */
export type PidStatus = 'RUNNING' | 'NOT_RUNNING' | 'NO_PERMISSION' | 'UNKNOWN';

export function probePid(pid: number): PidStatus {
  try {
    process.kill(pid, 0);
    return 'RUNNING';
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') return 'NOT_RUNNING';
    if (code === 'EPERM') return 'NO_PERMISSION';
    return 'UNKNOWN';
  }
}

const LOCK_KEYS = [
  'kind',
  'schemaVersion',
  'experimentId',
  'pid',
  'hostname',
  'token',
  'startedAt',
];

/** Strict lock parser: null for anything that is not a complete, well-formed lock. */
export function parseLock(text: string): LockInfo | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const ok =
    Object.keys(o).length === LOCK_KEYS.length &&
    LOCK_KEYS.every((k) => k in o) &&
    o['kind'] === LOCK_KIND &&
    o['schemaVersion'] === 1 &&
    typeof o['experimentId'] === 'string' &&
    NAME.test(o['experimentId']) &&
    Number.isSafeInteger(o['pid']) &&
    (o['pid'] as number) > 0 &&
    typeof o['hostname'] === 'string' &&
    o['hostname'] !== '' &&
    typeof o['token'] === 'string' &&
    /^[0-9a-f-]{36}$/.test(o['token']) &&
    typeof o['startedAt'] === 'string' &&
    !Number.isNaN(Date.parse(o['startedAt']));
  return ok ? (o as unknown as LockInfo) : null;
}

export interface LockOptions {
  readonly ops?: WriteOps;
  readonly probe?: (pid: number) => PidStatus;
  readonly host?: string;
}

/** Human diagnosis of an existing lock (never acted upon automatically). */
export function diagnoseLock(
  text: string | null,
  experimentId: string,
  probe: (pid: number) => PidStatus = probePid,
  host: string = hostname(),
): string {
  if (text === null) return 'the lock file could not be read';
  if (text === '') return 'the lock file is EMPTY (a run may have died while creating it)';
  const l = parseLock(text);
  if (l === null) return 'the lock file is MALFORMED (not a simulator lock of schema 1)';
  const who = `pid ${l.pid} on host ${l.hostname}, started ${l.startedAt}`;
  if (l.experimentId !== experimentId)
    return `the lock names ANOTHER experiment (${l.experimentId}; ${who})`;
  if (l.hostname !== host)
    return `held by ${who} — another host: its process cannot be checked from here`;
  switch (probe(l.pid)) {
    case 'RUNNING':
      return `held by ${who} — that process is RUNNING`;
    case 'NOT_RUNNING':
      return `held by ${who} — that process is NOT RUNNING on this host (ESRCH): probably a STALE lock left by a crashed run`;
    case 'NO_PERMISSION':
      return `held by ${who} — no permission to check that process (EPERM): it may be running`;
    case 'UNKNOWN':
      return `held by ${who} — the process state could not be determined`;
  }
}

/** Exclusive single-writer lock for one experiment directory (fail-closed). */
export class RunLock {
  private released = false;
  private constructor(
    readonly path: string,
    private readonly token: string,
  ) {}

  static acquire(p: ExperimentPaths, opts: LockOptions = {}): RunLock {
    const info: LockInfo = {
      kind: LOCK_KIND,
      schemaVersion: 1,
      experimentId: p.experimentId,
      pid: process.pid,
      hostname: opts.host ?? hostname(),
      token: randomUUID(),
      startedAt: new Date().toISOString(),
    };
    let fd: number;
    try {
      fd = openSync(p.lockPath, 'wx');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      let text: string | null;
      try {
        text = readFileSync(p.lockPath, 'utf8');
      } catch {
        text = null;
      }
      throw new Error(
        `experiment ${p.experimentId} is locked: ${p.lockPath}\n  ${diagnoseLock(text, p.experimentId, opts.probe, opts.host)}.\n  The simulator never removes an existing lock. Delete it by hand ONLY after making sure no simulator is running for ${p.experimentId}.`,
        { cause: e },
      );
    }
    try {
      try {
        writeAll(fd, JSON.stringify(info), opts.ops ?? NODE_WRITE_OPS);
        (opts.ops ?? NODE_WRITE_OPS).fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    } catch (e) {
      // The file was created by THIS process with O_EXCL and no simulator ever removes a
      // lock it does not own, so removing our own incomplete lock cannot hit another
      // writer's lock. If even that fails, the incomplete lock stays and blocks the
      // experiment until removed by hand (fail-closed).
      let removed = false;
      try {
        unlinkSync(p.lockPath);
        removed = true;
      } catch {
        /* reported below */
      }
      throw new Error(
        `could not write the run lock ${p.lockPath}: ${e instanceof Error ? e.message : String(e)}; ${removed ? 'the incomplete lock was removed; nothing was run' : 'an INCOMPLETE lock remains — delete it by hand after making sure no simulator is running'}`,
        { cause: e },
      );
    }
    return new RunLock(p.lockPath, info.token);
  }

  /** Idempotent; removes the lock only if it still holds this run's token. */
  release(): void {
    if (this.released) return;
    this.released = true;
    let text: string;
    try {
      text = readFileSync(this.path, 'utf8');
    } catch {
      return;
    }
    if (parseLock(text)?.token === this.token) unlinkSync(this.path);
  }
}

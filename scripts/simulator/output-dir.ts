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
 *    Stale-lock policy: a lock whose owner process provably no longer exists
 *    (same host name, PID not alive) is removed with a log line; any other
 *    existing lock (live PID, another host, unreadable) is refused and the
 *    operator must delete it after making sure no simulator is running.
 */
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { hostname } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { CHECKPOINT_FILE, PARTIAL_RESULTS } from './checkpoint';
import { readJson, writeJson } from './io';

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
  return {
    kind: 'OWNED',
    hasCheckpoint: entries.includes(CHECKPOINT_FILE),
    hasResults: RESULT_FILES.some((f) => entries.includes(f)),
  };
}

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

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function readLock(path: string): LockInfo | null {
  try {
    const v = JSON.parse(readFileSync(path, 'utf8')) as Partial<LockInfo>;
    if (
      v.kind === LOCK_KIND &&
      typeof v.pid === 'number' &&
      typeof v.hostname === 'string' &&
      typeof v.token === 'string'
    )
      return v as LockInfo;
  } catch {
    /* unreadable */
  }
  return null;
}

/** Exclusive single-writer lock for one experiment directory. */
export class RunLock {
  private released = false;
  private constructor(
    readonly path: string,
    private readonly token: string,
  ) {}

  static acquire(p: ExperimentPaths, log: (s: string) => void = () => undefined): RunLock {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const info: LockInfo = {
        kind: LOCK_KIND,
        schemaVersion: 1,
        experimentId: p.experimentId,
        pid: process.pid,
        hostname: hostname(),
        token: randomUUID(),
        startedAt: new Date().toISOString(),
      };
      let fd: number;
      try {
        fd = openSync(p.lockPath, 'wx');
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        const held = readLock(p.lockPath);
        if (attempt === 0 && held !== null && held.hostname === hostname() && !pidAlive(held.pid)) {
          log(`[sim] removing stale lock ${p.lockPath} (pid ${held.pid} no longer exists)`);
          unlinkSync(p.lockPath);
          continue;
        }
        const who =
          held === null
            ? 'an unreadable lock'
            : `pid ${held.pid} on ${held.hostname} since ${held.startedAt}`;
        throw new Error(
          `another simulator run holds ${p.lockPath} (${who}); if no simulator is running for ${p.experimentId}, delete the lock file`,
          { cause: e },
        );
      }
      try {
        writeSync(fd, JSON.stringify(info));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      return new RunLock(p.lockPath, info.token);
    }
    throw new Error(`could not acquire ${p.lockPath}`);
  }

  /** Idempotent; removes the lock only if it is still ours. */
  release(): void {
    if (this.released) return;
    this.released = true;
    const held = readLock(this.path);
    if (held?.token === this.token) unlinkSync(this.path);
  }
}

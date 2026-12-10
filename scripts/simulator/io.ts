/** Small Node file helpers for the simulator (atomic writes, JSONL, artifact names). */
import {
  closeSync,
  existsSync,
  rmSync,
  fsyncSync,
  fstatSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { sha256Hex } from '../../src/game/simulator/hash';

export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true });
}

/**
 * The two low-level write operations (injectable for fault-injection tests,
 * Phase 1D.2b F10). Defaults to `node:fs`.
 */
export interface WriteOps {
  readonly writeSync: (
    fd: number,
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number | null,
  ) => number;
  readonly fsyncSync: (fd: number) => void;
}
export const NODE_WRITE_OPS: WriteOps = {
  writeSync: (fd, buffer, offset, length, position) =>
    writeSync(fd, buffer, offset, length, position),
  fsyncSync: (fd) => {
    fsyncSync(fd);
  },
};

/**
 * Complete-write contract (F10): encode as UTF-8 first, then write until
 * EVERY byte is written, advancing by the byte count each call reports.
 * A short write continues with the rest; a call that writes nothing (or
 * reports an impossible count) fails immediately — no unbounded retry; each
 * successful call writes ≥ 1 byte, so the loop is bounded by the size. Does
 * NOT fsync (callers fsync after the complete write).
 */
export function writeAll(
  fd: number,
  data: string | Uint8Array,
  ops: WriteOps = NODE_WRITE_OPS,
  position: number | null = null,
): void {
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  let off = 0;
  while (off < buf.length) {
    const n = ops.writeSync(
      fd,
      buf,
      off,
      buf.length - off,
      position === null ? null : position + off,
    );
    if (!Number.isSafeInteger(n) || n < 0 || n > buf.length - off)
      throw new Error(`write reported an impossible byte count ${String(n)}`);
    if (n === 0) throw new Error(`write made no progress after ${off} of ${buf.length} bytes`);
    off += n;
  }
}

/**
 * Write `text` to `path` atomically: complete write to a temp file + fsync +
 * rename. On any failure the temp file is removed and the original file (if
 * any) is left untouched — never replaced by incomplete data.
 */
export function writeAtomic(path: string, text: string, ops: WriteOps = NODE_WRITE_OPS): void {
  ensureDir(dirname(path));
  const tmp = `${path}.tmp-${process.pid}`;
  const fd = openSync(tmp, 'w');
  try {
    try {
      writeAll(fd, text, ops);
      ops.fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

export const writeJson = (path: string, value: unknown): void => {
  writeAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
};

export const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(path, 'utf8')) as unknown;

/**
 * Append complete lines (each line is one JSON document) and fsync. Each line
 * is written completely (`writeAll`, short writes continued) with the newline
 * as its LAST byte, so an interrupted write can only leave an unterminated
 * tail (handled by `scanJsonLines`).
 * After `close()` every append throws: a late callback can never write into a
 * closed (or reused) descriptor.
 */
export class LineAppender {
  private fd: number | null;
  private failed: Error | null = null;
  constructor(
    path: string,
    private readonly ops: WriteOps = NODE_WRITE_OPS,
  ) {
    ensureDir(dirname(path));
    this.fd = openSync(path, 'a');
  }
  /**
   * Append one line (complete write, then fsync). A line counts as persisted
   * only when this returns. After a failed append the appender refuses every
   * further append: the partial tail it may have left must not get glued to
   * the next record (resume removes it, `scanJsonLines`).
   */
  append(line: string): void {
    if (this.fd === null) throw new Error('LineAppender: append after close');
    if (this.failed !== null)
      throw new Error(`LineAppender: append after a failed write (${this.failed.message})`);
    if (line.includes('\n')) throw new Error('LineAppender: a line must not contain a newline');
    try {
      writeAll(this.fd, `${line}\n`, this.ops);
      this.ops.fsyncSync(this.fd);
    } catch (e) {
      this.failed = e instanceof Error ? e : new Error(String(e));
      throw e;
    }
  }
  get closed(): boolean {
    return this.fd === null;
  }
  close(): void {
    if (this.fd === null) return;
    const fd = this.fd;
    this.fd = null;
    closeSync(fd);
  }
}

export interface JsonLine {
  /** 1-based line number. */
  readonly line: number;
  readonly value: unknown;
  /** False only for a complete JSON object at the very end without its newline. */
  readonly terminated: boolean;
}

export interface JsonLinesScan {
  readonly path: string;
  readonly lines: readonly JsonLine[];
  /** File size in bytes. */
  readonly size: number;
  /** Byte offset just after the last COMPLETE record (incl. its newline if it has one). */
  readonly validEnd: number;
  /** Bytes after `validEnd` that are an interrupted write (unterminated, not a complete record). */
  readonly droppedTailBytes: number;
  /** The last record is complete JSON but lacks its newline. */
  readonly unterminatedLastRecord: boolean;
}

const UTF8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Scan a JSONL file BYTE-wise (Phase 1D.2a F01). Never modifies the file.
 *
 *  - A newline-terminated line must be valid UTF-8 and valid JSON: the writer
 *    emits the newline last, so a terminated line is never an interrupted
 *    write — a corrupt or blank terminated line anywhere is corruption and
 *    throws (never skipped silently).
 *  - The unterminated tail (bytes after the last newline):
 *      · invalid UTF-8 (a cut multi-byte character) or unparseable JSON →
 *        an interrupted write: reported in `droppedTailBytes`;
 *      · a complete JSON object → kept as a record (`unterminatedLastRecord`);
 *        the caller validates it like any other record (a complete but
 *        structurally invalid record is an error, NOT an interrupted write);
 *      · complete JSON that is not an object → corruption, throws (a cut
 *        record always starts with `{` and can never parse).
 *  Offsets are byte offsets in the file (never JavaScript string lengths).
 */
export function scanJsonLines(path: string): JsonLinesScan {
  if (!existsSync(path))
    return {
      path,
      lines: [],
      size: 0,
      validEnd: 0,
      droppedTailBytes: 0,
      unterminatedLastRecord: false,
    };
  const buf = readFileSync(path);
  const lines: JsonLine[] = [];
  let pos = 0;
  let lineNo = 0;
  let validEnd = 0;
  let unterminated = false;
  while (pos < buf.length) {
    lineNo += 1;
    const nl = buf.indexOf(0x0a, pos);
    if (nl === -1) {
      const tail = buf.subarray(pos);
      let value: unknown;
      try {
        value = JSON.parse(UTF8.decode(tail)) as unknown;
      } catch {
        break; // interrupted write: dropped by the caller's repair
      }
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(`${path}: line ${lineNo} (no newline) is complete JSON but not a record`);
      }
      lines.push({ line: lineNo, value, terminated: false });
      unterminated = true;
      validEnd = buf.length;
      break;
    }
    const seg = buf.subarray(pos, nl);
    let text: string;
    try {
      text = UTF8.decode(seg);
    } catch (e) {
      throw new Error(`${path}: corrupt line ${lineNo}: invalid UTF-8`, { cause: e });
    }
    if (text.trim() === '') throw new Error(`${path}: corrupt line ${lineNo}: blank line`);
    try {
      lines.push({ line: lineNo, value: JSON.parse(text) as unknown, terminated: true });
    } catch (e) {
      throw new Error(`${path}: corrupt line ${lineNo}: ${(e as Error).message}`, { cause: e });
    }
    pos = nl + 1;
    validEnd = pos;
  }
  return {
    path,
    lines,
    size: buf.length,
    validEnd,
    droppedTailBytes: buf.length - validEnd,
    unterminatedLastRecord: unterminated,
  };
}

/**
 * Make the file end exactly after its last complete record with a newline:
 * truncate an interrupted tail at the byte offset found by the scan, or add
 * the missing newline of a complete last record. Call only AFTER every record
 * of the scan was validated. Refuses when the file changed since the scan.
 */
export function repairJsonLinesTail(scan: JsonLinesScan, ops: WriteOps = NODE_WRITE_OPS): void {
  if (scan.droppedTailBytes === 0 && !scan.unterminatedLastRecord) return;
  const fd = openSync(scan.path, 'r+');
  try {
    const size = fstatSync(fd).size;
    if (size !== scan.size) throw new Error(`${scan.path} changed while being repaired`);
    if (scan.droppedTailBytes > 0) ftruncateSync(fd, scan.validEnd);
    if (scan.unterminatedLastRecord) writeAll(fd, '\n', ops, scan.validEnd);
    ops.fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Characters kept in the human-readable part of an artifact file name. */
const READABLE = /[^A-Za-z0-9._-]+/g;
export const ARTIFACT_PREFIX_MAX = 80;
export const ARTIFACT_HASH_HEX = 16;

/**
 * Collision-safe, path-safe artifact file name for a case (Phase 1D.2a F07):
 * `<readable prefix>-<first 16 hex of SHA-256(full case id)><suffix>`. The
 * prefix is for humans only; uniqueness comes from the hash of the COMPLETE
 * id, so ids that normalise / truncate to the same prefix still get different
 * names. Never contains a path separator and never starts with a dot.
 */
export function artifactFileName(caseId: string, suffix: string): string {
  if (!/^[A-Za-z0-9._-]*$/.test(suffix)) throw new Error(`illegal artifact suffix ${suffix}`);
  const prefix =
    caseId
      .replace(READABLE, '_')
      .replace(/^[._-]+/, '')
      .slice(0, ARTIFACT_PREFIX_MAX) || 'case';
  return `${prefix}-${sha256Hex(caseId).slice(0, ARTIFACT_HASH_HEX)}${suffix}`;
}

/**
 * Check that every case id of a manifest gets its own artifact name (a
 * truncated-hash collision is astronomically unlikely, but if it ever happens
 * the run is refused instead of overwriting files silently).
 */
export function assertDistinctArtifactNames(
  caseIds: readonly string[],
  nameOf: (caseId: string) => string = (id) => artifactFileName(id, ''),
): void {
  const seen = new Map<string, string>();
  for (const id of caseIds) {
    const n = nameOf(id).toLowerCase(); // case-insensitive file systems
    const prev = seen.get(n);
    if (prev !== undefined && prev !== id)
      throw new Error(`artifact file name collision: ${prev} and ${id} → ${n}`);
    seen.set(n, id);
  }
}

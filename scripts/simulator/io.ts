/** Small Node file helpers for the simulator (atomic writes, JSONL). */
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync,
} from 'node:fs';
import { dirname } from 'node:path';

export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true });
}

/** Write `text` to `path` atomically: temp file + fsync + rename (never a half-written file). */
export function writeAtomic(path: string, text: string): void {
  ensureDir(dirname(path));
  const tmp = `${path}.tmp-${process.pid}`;
  const fd = openSync(tmp, 'w');
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}

export const writeJson = (path: string, value: unknown): void => {
  writeAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
};

export const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(path, 'utf8')) as unknown;

/** Append complete lines (each line is one JSON document) and fsync. */
export class LineAppender {
  private readonly fd: number;
  constructor(path: string) {
    ensureDir(dirname(path));
    this.fd = openSync(path, 'a');
  }
  append(line: string): void {
    writeSync(this.fd, `${line}\n`);
    fsyncSync(this.fd);
  }
  close(): void {
    closeSync(this.fd);
  }
}

/** Parse a JSONL file; a truncated / corrupt LAST line (crash mid-write) is ignored and reported. */
export function readJsonLines(path: string): { values: unknown[]; droppedTrailingLine: boolean } {
  if (!existsSync(path)) return { values: [], droppedTrailingLine: false };
  const lines = readFileSync(path, 'utf8').split('\n');
  const values: unknown[] = [];
  let dropped = false;
  lines.forEach((l, i) => {
    if (l.trim() === '') return;
    try {
      values.push(JSON.parse(l) as unknown);
    } catch (e) {
      const last = lines.slice(i + 1).every((x) => x.trim() === '');
      if (!last) {
        throw new Error(`${path}: corrupt line ${i + 1}: ${(e as Error).message}`, { cause: e });
      }
      dropped = true;
    }
  });
  return { values, droppedTrailingLine: dropped };
}

export const safeFileName = (s: string): string =>
  s.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 180);

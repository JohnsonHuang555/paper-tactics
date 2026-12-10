/**
 * Checkpoint / resume (Phase 1D.2 §31, hardened in 1D.2a F01 / F02 / F06).
 *
 * `results.partial.jsonl` is the SOURCE OF TRUTH for persisted results: one
 * fsync'd line per case, written only after the result was validated and its
 * artifacts were written (the line is the commit point). `checkpoint.json`
 * (atomically rewritten) records the experiment identity and the case ids
 * known at its last write; it may LAG the JSONL (a crash after an append and
 * before the next checkpoint write) — that is a normal resume.
 *
 * Policy when the checkpoint claims a case the JSONL does not hold: the case
 * is NOT treated as done; it is re-run (deterministic, so the result is the
 * same) and reported in `recovery.checkpointClaimedButMissing`.
 *
 * Resuming is refused when ANY identity field differs (manifest, config,
 * ruleset hashes, engine, random or AI policy versions). The worker count may
 * change freely (it never affects results).
 *
 * Schema compatibility: version 2 is written (adds the SUBSET_COMPLETE
 * state); version 1 checkpoints (Phase 1D.2) are read with the same strict
 * rules. Any other version is refused.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Ruleset } from '../../src/game/config/ruleset';
import type { ExperimentManifest } from '../../src/game/simulator/experiment-manifest';
import type { MatchSimulationResult } from '../../src/game/simulator/match-runner';
import { validateSimulationResult } from '../../src/game/simulator/result-validation';
import { readJson, repairJsonLinesTail, scanJsonLines, writeJson } from './io';

export const CHECKPOINT_SCHEMA_VERSION = 2;
export const SUPPORTED_CHECKPOINT_VERSIONS: readonly number[] = [1, 2];
export const PARTIAL_RESULTS = 'results.partial.jsonl';
export const CHECKPOINT_FILE = 'checkpoint.json';

export type CheckpointState = 'RUNNING' | 'INTERRUPTED' | 'SUBSET_COMPLETE' | 'COMPLETE';
const STATES: Readonly<Record<number, readonly CheckpointState[]>> = {
  1: ['RUNNING', 'INTERRUPTED', 'COMPLETE'],
  2: ['RUNNING', 'INTERRUPTED', 'SUBSET_COMPLETE', 'COMPLETE'],
};

export interface CheckpointIdentity {
  readonly experimentId: string;
  readonly manifestHash: string;
  readonly configHash: string;
  readonly engineVersion: string;
  readonly engineRandomVersion: number;
  readonly aiPolicyVersion: string;
  readonly rulesetHashes: readonly { readonly id: string; readonly hash: string }[];
}

export interface Checkpoint extends CheckpointIdentity {
  readonly schemaVersion: number;
  readonly state: CheckpointState;
  readonly completedCaseIds: readonly string[];
  readonly failedCaseIds: readonly string[];
  readonly resultsFile: string;
}

export interface PartialLine {
  readonly index: number;
  readonly result: MatchSimulationResult;
  readonly timing: unknown;
}

export const identityOf = (m: ExperimentManifest): CheckpointIdentity => ({
  experimentId: m.experimentId,
  manifestHash: m.manifestHash,
  configHash: m.configHash,
  engineVersion: m.engineVersion,
  engineRandomVersion: m.engineRandomVersion,
  aiPolicyVersion: m.aiPolicyVersion,
  rulesetHashes: m.rulesets,
});

/** Differences between a stored checkpoint and the current experiment (empty = compatible). */
export function identityMismatches(
  stored: CheckpointIdentity,
  current: CheckpointIdentity,
): string[] {
  const out: string[] = [];
  for (const k of [
    'experimentId',
    'manifestHash',
    'configHash',
    'engineVersion',
    'engineRandomVersion',
    'aiPolicyVersion',
  ] as const) {
    if (stored[k] !== current[k])
      out.push(`${k}: checkpoint ${String(stored[k])} ≠ current ${String(current[k])}`);
  }
  if (JSON.stringify(stored.rulesetHashes) !== JSON.stringify(current.rulesetHashes))
    out.push('ruleset hashes differ');
  return out;
}

const HEX64 = /^[0-9a-f]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** Case ids: `<experiment>:<ruleset>:<sideA>~<sideB>:rNNNN:<condition>`; no whitespace or separators. */
const CASE_ID = /^[A-Za-z0-9._:+~-]{1,512}$/;
const CHECKPOINT_KEYS = [
  'schemaVersion',
  'experimentId',
  'manifestHash',
  'configHash',
  'engineVersion',
  'engineRandomVersion',
  'aiPolicyVersion',
  'rulesetHashes',
  'state',
  'completedCaseIds',
  'failedCaseIds',
  'resultsFile',
];

export type CheckpointParse =
  | { readonly ok: true; readonly checkpoint: Checkpoint }
  | { readonly ok: false; readonly issues: readonly string[] };

/** Strict runtime parser (Phase 1D.2a F06): never a bare type assertion. */
export function parseCheckpoint(value: unknown): CheckpointParse {
  const issues: string[] = [];
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { ok: false, issues: ['checkpoint: not an object'] };
  const c = value as Record<string, unknown>;
  const v = c['schemaVersion'];
  if (typeof v !== 'number' || !SUPPORTED_CHECKPOINT_VERSIONS.includes(v))
    return {
      ok: false,
      issues: [
        `checkpoint.schemaVersion ${String(v)} is not supported (supported: ${SUPPORTED_CHECKPOINT_VERSIONS.join(', ')})`,
      ],
    };
  for (const k of Object.keys(c))
    if (!CHECKPOINT_KEYS.includes(k)) issues.push(`checkpoint.${k}: unknown field`);
  for (const k of CHECKPOINT_KEYS) if (!(k in c)) issues.push(`checkpoint.${k}: missing`);
  if (issues.length > 0) return { ok: false, issues };
  const str = (k: string, re?: RegExp) => {
    const x = c[k];
    if (typeof x !== 'string' || x === '' || (re !== undefined && !re.test(x)))
      issues.push(`checkpoint.${k}: illegal value`);
  };
  str('experimentId', ID);
  str('manifestHash', HEX64);
  str('configHash', HEX64);
  str('engineVersion');
  str('aiPolicyVersion');
  if (!Number.isSafeInteger(c['engineRandomVersion']) || (c['engineRandomVersion'] as number) < 0)
    issues.push('checkpoint.engineRandomVersion: illegal value');
  const rh = c['rulesetHashes'];
  if (
    !Array.isArray(rh) ||
    rh.length === 0 ||
    !rh.every(
      (x: unknown) =>
        typeof x === 'object' &&
        x !== null &&
        Object.keys(x).length === 2 &&
        typeof (x as Record<string, unknown>)['id'] === 'string' &&
        ID.test((x as Record<string, string>)['id'] ?? '') &&
        typeof (x as Record<string, unknown>)['hash'] === 'string' &&
        HEX64.test((x as Record<string, string>)['hash'] ?? ''),
    )
  )
    issues.push('checkpoint.rulesetHashes: illegal value');
  if (!(STATES[v] ?? []).includes(c['state'] as CheckpointState))
    issues.push(`checkpoint.state: illegal for schema version ${v}`);
  const ids = (k: string): string[] => {
    const x = c[k];
    if (!Array.isArray(x) || !x.every((s) => typeof s === 'string' && CASE_ID.test(s))) {
      issues.push(`checkpoint.${k}: must be a list of legal case ids`);
      return [];
    }
    if (new Set(x).size !== x.length) issues.push(`checkpoint.${k}: duplicate case id`);
    return x as string[];
  };
  const done = ids('completedCaseIds');
  const failed = ids('failedCaseIds');
  const doneSet = new Set(done);
  if (failed.some((f) => !doneSet.has(f)))
    issues.push('checkpoint.failedCaseIds: must be a subset of completedCaseIds');
  if (c['resultsFile'] !== PARTIAL_RESULTS)
    issues.push(`checkpoint.resultsFile: must be ${PARTIAL_RESULTS}`);
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, checkpoint: c as unknown as Checkpoint };
}

export function writeCheckpoint(
  dir: string,
  id: CheckpointIdentity,
  state: CheckpointState,
  results: ReadonlyMap<number, MatchSimulationResult>,
): void {
  const sorted = [...results.entries()].sort(([a], [b]) => a - b).map(([, r]) => r);
  const cp: Checkpoint = {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    ...id,
    state,
    completedCaseIds: sorted.map((r) => r.caseId),
    failedCaseIds: sorted.filter((r) => r.status !== 'COMPLETED').map((r) => r.caseId),
    resultsFile: PARTIAL_RESULTS,
  };
  writeJson(join(dir, CHECKPOINT_FILE), cp);
}

/** Read and strictly validate `checkpoint.json` (null if absent; throws if invalid). */
export function readCheckpoint(dir: string): Checkpoint | null {
  const p = join(dir, CHECKPOINT_FILE);
  if (!existsSync(p)) return null;
  let raw: unknown;
  try {
    raw = readJson(p);
  } catch (e) {
    throw new Error(`${p}: not valid JSON`, { cause: e });
  }
  const parsed = parseCheckpoint(raw);
  if (!parsed.ok) throw new Error(`${p}: invalid checkpoint:\n  - ${parsed.issues.join('\n  - ')}`);
  return parsed.checkpoint;
}

/** Every checkpoint case id must belong to the manifest. */
export function checkpointCaseIssues(cp: Checkpoint, manifest: ExperimentManifest): string[] {
  const ids = new Set(manifest.cases.map((c) => c.caseId));
  return cp.completedCaseIds
    .filter((id) => !ids.has(id))
    .map((id) => `checkpoint names case ${id}, which is not in this manifest`);
}

export interface PartialLoad {
  readonly results: Map<number, MatchSimulationResult>;
  readonly recovery: {
    /** Bytes of an interrupted write removed from the end of the JSONL. */
    readonly droppedTailBytes: number;
    /** A complete last record without its newline got the newline. */
    readonly terminatedLastRecord: boolean;
    /** Identical repeated lines (crash between append and checkpoint, then re-run). */
    readonly duplicateLines: number;
    /** Whether the file was modified (only with `repair: true`). */
    readonly repaired: boolean;
  };
}

const LINE_KEYS = ['index', 'result', 'timing'];

/**
 * Load and VALIDATE the stored results of a run. Every line must be a
 * `{index, result, timing}` record of a manifest case whose result passes
 * `validateSimulationResult` (identity, structure, statistics and recomputed
 * digest). A case stored twice must have the identical digest (it is then
 * counted once), else error. Only after EVERYTHING validated, and only with
 * `repair: true`, the interrupted tail is removed from the file — so a failed
 * validation leaves the file untouched.
 */
export function loadPartialResults(
  dir: string,
  manifest: ExperimentManifest,
  opts: { readonly repair?: boolean; readonly rulesById?: ReadonlyMap<string, Ruleset> } = {},
): PartialLoad {
  const scan = scanJsonLines(join(dir, PARTIAL_RESULTS));
  const results = new Map<number, MatchSimulationResult>();
  let duplicateLines = 0;
  for (const { line, value } of scan.lines) {
    const where = `${PARTIAL_RESULTS} line ${line}`;
    if (
      typeof value !== 'object' ||
      value === null ||
      Object.keys(value).length !== LINE_KEYS.length ||
      !LINE_KEYS.every((k) => k in value)
    )
      throw new Error(`${where}: not a {index, result, timing} record`);
    const rec = value as Record<string, unknown>;
    const index = rec['index'];
    const c = Number.isSafeInteger(index) ? manifest.cases[index as number] : undefined;
    if (c === undefined)
      throw new Error(`${where}: case index ${String(index)} is not in this manifest`);
    const rules = opts.rulesById?.get(c.rulesetId);
    const v = validateSimulationResult(rec['result'], {
      case: c,
      manifest,
      ...(rules === undefined ? {} : { rules }),
    });
    if (!v.ok) throw new Error(`${where}: stored result rejected:\n  - ${v.issues.join('\n  - ')}`);
    const prev = results.get(c.index);
    if (prev !== undefined) {
      if (prev.digest !== v.result.digest)
        throw new Error(
          `case ${c.caseId} stored twice with different results (non-determinism or tampering)`,
        );
      duplicateLines += 1;
      continue;
    }
    results.set(c.index, v.result);
  }
  const needsRepair = scan.droppedTailBytes > 0 || scan.unterminatedLastRecord;
  const repair = opts.repair === true;
  if (repair && needsRepair) repairJsonLinesTail(scan);
  return {
    results,
    recovery: {
      droppedTailBytes: scan.droppedTailBytes,
      terminatedLastRecord: scan.unterminatedLastRecord,
      duplicateLines,
      repaired: repair && needsRepair,
    },
  };
}

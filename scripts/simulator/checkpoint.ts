/**
 * Checkpoint / resume (Phase 1D.2 §31). The append-only `results.partial.jsonl`
 * is the source of truth for completed cases (one fsync'd line per case); the
 * atomically rewritten `checkpoint.json` records the experiment identity and
 * the completed / failed case ids. Resuming is refused when ANY identity field
 * differs (manifest, config, ruleset hashes, engine, random or AI policy
 * versions): results of different experiments are never mixed. The worker
 * count may change freely (it never affects results).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ExperimentManifest } from '../../src/game/simulator/experiment-manifest';
import type { MatchSimulationResult } from '../../src/game/simulator/match-runner';
import { readJson, readJsonLines, writeJson } from './io';

export const CHECKPOINT_SCHEMA_VERSION = 1;
export const PARTIAL_RESULTS = 'results.partial.jsonl';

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
  readonly state: 'RUNNING' | 'INTERRUPTED' | 'COMPLETE';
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

export function writeCheckpoint(
  dir: string,
  id: CheckpointIdentity,
  state: Checkpoint['state'],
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
  writeJson(join(dir, 'checkpoint.json'), cp);
}

export function readCheckpoint(dir: string): Checkpoint | null {
  const p = join(dir, 'checkpoint.json');
  return existsSync(p) ? (readJson(p) as Checkpoint) : null;
}

/**
 * Load the stored results of a checkpointed run. Every line must belong to
 * this manifest and carry the same versions; a case recorded twice (crash
 * between append and checkpoint) must have the identical digest, else error.
 */
export function loadPartialResults(
  dir: string,
  manifest: ExperimentManifest,
): { results: Map<number, MatchSimulationResult>; droppedTrailingLine: boolean } {
  const { values, droppedTrailingLine } = readJsonLines(join(dir, PARTIAL_RESULTS));
  const results = new Map<number, MatchSimulationResult>();
  for (const v of values) {
    const line = v as PartialLine;
    const c = manifest.cases[line.index];
    if (c?.caseId !== line.result.caseId)
      throw new Error(`stored result ${line.result.caseId} does not belong to this manifest`);
    if (
      line.result.versions.aiPolicy !== manifest.aiPolicyVersion ||
      line.result.versions.engine !== manifest.engineVersion
    ) {
      throw new Error(
        `stored result ${line.result.caseId} was produced by another engine / AI policy version`,
      );
    }
    const prev = results.get(line.index);
    if (prev !== undefined && prev.digest !== line.result.digest) {
      throw new Error(
        `case ${line.result.caseId} stored twice with different results (non-determinism?)`,
      );
    }
    results.set(line.index, line.result);
  }
  return { results, droppedTrailingLine };
}

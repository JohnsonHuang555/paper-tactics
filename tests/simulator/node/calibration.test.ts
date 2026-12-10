/**
 * Phase 1D.3a calibration infrastructure: the committed experiment configs are
 * exactly what the generator produces from CALIBRATION_PROFILES (weights live
 * in one place); tuning / validation / cross-validation / archer seeds never
 * overlap; policy variants of a stage are paired case by case (common random
 * numbers); engagement diagnostics stay deterministic across 1 / 2 workers.
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  archerConfig,
  CALIBRATION_DIR,
  crossConfig,
  fileOf,
  SEEDS,
  TUNED,
  tuningConfig,
  validationConfig,
} from '../../../scripts/simulator/calibration-configs';
import { runBatch } from '../../../scripts/simulator/batch-runner';
import { readJson } from '../../../scripts/simulator/io';
import { CALIBRATION_PROFILES } from '../../../src/game/ai/calibration-profiles';
import type { ExperimentManifest } from '../../../src/game/simulator/experiment-manifest';
import { hostFailureResult } from '../../../src/game/simulator/match-runner';
import { pairedComparison } from '../../../src/game/simulator/statistics/engagement-summary';
import {
  FORMAL_EVIDENCE_LABEL,
  pairRuns,
  POLICY_COMPARISON,
} from '../../../src/game/simulator/statistics/pairing';
import { manifestOf, quickConfig } from '../helpers';

const root = mkdtempSync(join(tmpdir(), 'sim-cal-'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** The profile used for formal validation / cross-validation in 1D.3a (frozen before validation). */
const VALIDATED = 'CANDIDATE_A';
const roundTrip = (x: unknown): unknown => JSON.parse(JSON.stringify(x));

describe('1D.3a committed calibration configs', { timeout: 120_000 }, () => {
  it('equal the generator output (no hand-edited weights)', () => {
    for (const p of TUNED) expect(readJson(fileOf('tune', p))).toEqual(roundTrip(tuningConfig(p)));
    for (const p of ['BASELINE_1D1B', VALIDATED] as const)
      expect(readJson(fileOf('val', p))).toEqual(roundTrip(validationConfig(p)));
    expect(readJson(join(CALIBRATION_DIR, 'xval-1d3a.json'))).toEqual(
      roundTrip(crossConfig(VALIDATED)),
    );
    expect(readJson(join(CALIBRATION_DIR, 'archer-1d3a.json'))).toEqual(roundTrip(archerConfig()));
  });

  it('every profile used by the configs is a CALIBRATION_PROFILES entry, copied verbatim', () => {
    for (const p of TUNED) {
      const sp = (tuningConfig(p).strategyProfiles[0] ?? {}) as Record<string, unknown>;
      const expected = CALIBRATION_PROFILES[p];
      expect(sp['strategyId']).toBe(expected.strategyId);
      const rest: Record<string, unknown> = { ...expected };
      delete rest['strategyId'];
      expect(sp['overrides'] ?? {}).toEqual(rest);
    }
  });

  it('only the baseline and the frozen selection have validation configs', () => {
    for (const p of TUNED)
      expect(existsSync(fileOf('val', p))).toBe(p === 'BASELINE_1D1B' || p === VALIDATED);
  });
});

describe('1D.3a seed isolation and pairing', { timeout: 300_000 }, () => {
  const stages = {
    tuning: manifestOf(tuningConfig('BASELINE_1D1B')).manifest,
    validation: manifestOf(validationConfig('BASELINE_1D1B')).manifest,
    cross: manifestOf(crossConfig(VALIDATED)).manifest,
    archer: manifestOf(archerConfig()).manifest,
  };

  it('each stage has its own master seed and experiment id', () => {
    expect(new Set(Object.values(SEEDS)).size).toBe(4);
    expect(stages.tuning.masterSeed).toBe(SEEDS.tuning);
    expect(stages.validation.masterSeed).toBe(SEEDS.validation);
    expect(stages.cross.masterSeed).toBe(SEEDS.cross);
    expect(stages.archer.masterSeed).toBe(SEEDS.archer);
    expect(new Set(Object.values(stages).map((m) => m.experimentId)).size).toBe(4);
  });

  it('no match seed or agent seed is shared between stages', () => {
    const seen = new Map<number, string>();
    for (const [stage, m] of Object.entries(stages))
      for (const c of m.cases)
        for (const seed of [c.matchSeed, ...c.seats.map((s) => s.agentSeed)]) {
          const prev = seen.get(seed);
          if (prev !== undefined && prev !== stage)
            throw new Error(`seed ${seed} shared by ${prev} and ${stage}`);
          seen.set(seed, stage);
        }
    expect(seen.size).toBeGreaterThan(0);
  });

  it('policy variants of a stage are the same games: identical case ids and seeds, different profiles', () => {
    const variants = TUNED.map((p) => manifestOf(tuningConfig(p)).manifest);
    const key = (m: (typeof variants)[number]) =>
      m.cases.map((c) => [
        c.caseId,
        c.matchSeed,
        c.expectedFirstSeat,
        c.seats.map((s) => s.agentSeed),
      ]);
    for (const v of variants) expect(key(v)).toEqual(key(stages.tuning));
    expect(new Set(variants.map((v) => v.manifestHash)).size).toBe(TUNED.length);
    const val = manifestOf(validationConfig(VALIDATED)).manifest;
    expect(key(val)).toEqual(key(stages.validation));
    expect(val.manifestHash).not.toBe(stages.validation.manifestHash);
  });

  it('tuning and cross-validation cases are seat × first-seat balanced', () => {
    for (const m of [stages.tuning, stages.cross, stages.archer]) {
      const first = m.cases.map((c) => c.expectedFirstSeat);
      expect(first.filter((s) => s === 0)).toHaveLength(m.cases.length / 2);
    }
  });
});

describe('1D.3a engagement diagnostics under the worker pool', { timeout: 240_000 }, () => {
  it('1 and 2 workers give identical results (engagement included)', async () => {
    const config = quickConfig({
      strategyProfiles: [{ id: 'R', strategyId: 'BALANCED' }],
      formations: ['F01', 'F04'],
      execution: {
        workers: 1,
        replayPolicy: { mode: 'FAILURES_ONLY' },
        engagementDiagnostics: true,
      },
    });
    const one = await runBatch({ config, mode: 'FRESH', outRoot: join(root, 'w1'), workers: 1 });
    const two = await runBatch({ config, mode: 'FRESH', outRoot: join(root, 'w2'), workers: 2 });
    expect(one.resultsDigest).not.toBeNull();
    expect(two.resultsDigest).toBe(one.resultsDigest);
    const ordered = (r: typeof one) =>
      [...r.results.entries()].sort(([a], [b]) => a - b).map(([, x]) => x);
    const a = ordered(one);
    const b = ordered(two);
    expect(b).toHaveLength(a.length);
    a.forEach((x, i) => {
      expect(x.engagement).toBeDefined();
      expect(b[i]?.engagement).toEqual(x.engagement);
    });
  });
});

describe('1D.3a.1 pairing of the committed calibration designs', { timeout: 300_000 }, () => {
  /** One placeholder result per manifest case (pairing checks identity, not game content). */
  const placeholders = (m: ExperimentManifest) =>
    m.cases.map((c) =>
      hostFailureResult(
        {
          caseId: c.caseId,
          matchId: c.matchId,
          rulesetId: c.rulesetId,
          rulesetHash: m.rulesets.find((r) => r.id === c.rulesetId)?.hash ?? '',
        },
        'WORKER_FAILURE',
        'placeholder',
      ),
    );
  const run = (m: ExperimentManifest) => ({ manifest: m, results: placeholders(m) });

  it('validation: 144 complete pairs, identical seeds / seats / formations; identity = the rebuilt report', () => {
    const b = manifestOf(validationConfig('BASELINE_1D1B')).manifest;
    const a = manifestOf(validationConfig(VALIDATED)).manifest;
    const p = pairRuns(run(b), run(a), POLICY_COMPARISON);
    expect(p.report.status).toBe('COMPLETE');
    expect(p.report.label).toBe(FORMAL_EVIDENCE_LABEL);
    expect(p.report.expectedPairs).toBe(144);
    expect(p.report.matchedPairs).toBe(144);
    expect(p.report.duplicateBaselineKeys.length + p.report.duplicateCandidateKeys.length).toBe(0);
    expect(p.report.unmatchedBaseline.length + p.report.unmatchedCandidate.length).toBe(0);
    expect(p.report.comparedVariables).toEqual([
      'strategyConfig.evaluationModel',
      'strategyConfig.weights.enemyBasePressure',
      'strategyConfig.weights.engagement',
      'strategyConfig.weights.offenseEmphasis',
    ]);
    // the same identity as docs/reports/calibration-1d3a/validation-comparison.json (real results)
    const stored = readJson('docs/reports/calibration-1d3a/validation-comparison.json') as {
      paired: Record<string, { pairing: { pairingIdentity: string; expectedPairs: number } }>;
    };
    expect(stored.paired['A']?.pairing.pairingIdentity).toBe(p.report.pairingIdentity);
    expect(stored.paired['A']?.pairing.expectedPairs).toBe(144);
    // placeholders are failures: kept as failed pairs, no difference computed
    const s = pairedComparison(p);
    expect(s.failedPairs).toBe(144);
    expect(s.drawRateDifference.n).toBe(0);
  });

  it('tuning: every candidate pairs completely (48) with the baseline under one identity', () => {
    const b = run(manifestOf(tuningConfig('BASELINE_1D1B')).manifest);
    const stored = readJson('docs/reports/calibration-1d3a/tuning-comparison.json') as {
      paired: Record<string, { pairing: { pairingIdentity: string } }>;
    };
    for (const [label, id] of [
      ['A', 'CANDIDATE_A'],
      ['B', 'CANDIDATE_B'],
      ['C', 'CANDIDATE_C'],
    ] as const) {
      const p = pairRuns(b, run(manifestOf(tuningConfig(id)).manifest), POLICY_COMPARISON);
      expect(p.report.matchedPairs).toBe(48);
      expect(stored.paired[label]?.pairing.pairingIdentity).toBe(p.report.pairingIdentity);
    }
  });

  it('tuning and validation designs never pair with each other (different seeds / experiment)', () => {
    const t = run(manifestOf(tuningConfig('BASELINE_1D1B')).manifest);
    const v = run(manifestOf(validationConfig('BASELINE_1D1B')).manifest);
    expect(() => pairRuns(t, v, POLICY_COMPARISON)).toThrow(/experimentId differs/);
  });
});

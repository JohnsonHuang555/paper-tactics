/**
 * Phase 1D.3a.1 F01 / F02 / F03: paired-experiment identity and completeness,
 * numerically stable exact McNemar, bootstrap input contract. Pairing checks
 * run on REAL runner results of two policy variants (CRN-paired manifests).
 */
import { describe, expect, it } from 'vitest';
import { batchContext, runExperiment } from '../../src/game/simulator/batch';
import type { ExperimentManifest } from '../../src/game/simulator/experiment-manifest';
import type { MatchSimulationResult } from '../../src/game/simulator/match-runner';
import {
  assertFiniteReport,
  holmAdjust,
  mcnemarExact,
  mcnemarExactLog,
  mcnemarExactLog10,
  pairedBootstrap,
  pairedComparison,
  pairedRatioBootstrap,
  stratifiedPairedBootstrap,
} from '../../src/game/simulator/statistics/engagement-summary';
import {
  FORMAL_EVIDENCE_LABEL,
  PairingError,
  pairRuns,
  PARTIAL_EVIDENCE_LABEL,
  POLICY_COMPARISON,
  RULESET_COMPARISON,
  type PairRun,
} from '../../src/game/simulator/statistics/pairing';
import { manifestOf, quickConfig } from './helpers';

/** Same experiment id / master seed / matrix / profile id "P": only the strategy config differs. */
const policyCfg = (variant: 'base' | 'cand', ruleset = { id: 'exp-turns-6', turns: 6 }) =>
  quickConfig({
    experimentId: 'pair-test',
    rulesets: [{ id: ruleset.id, patches: [{ kind: 'TOTAL_TURN_LIMIT', value: ruleset.turns }] }],
    strategyProfiles: [
      variant === 'base'
        ? { id: 'P', strategyId: 'BALANCED' }
        : {
            id: 'P',
            strategyId: 'BALANCED',
            overrides: {
              evaluationModel: 'TURN_END_1D3A',
              weights: { engagement: 1.5, offenseEmphasis: 1 },
            },
          },
    ],
    matrix: { kind: 'FORMATION', strategyProfile: 'P' },
  });

function runOf(cfg: unknown): PairRun {
  const { exp, manifest } = manifestOf(cfg);
  return { manifest, results: runExperiment(batchContext(exp, manifest)).map((o) => o.result) };
}

const base = runOf(policyCfg('base'));
const cand = runOf(policyCfg('cand'));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
/** A candidate run with an edited manifest (results unchanged). */
const withManifest = (
  edit: (m: { cases: Record<string, unknown>[] } & Record<string, unknown>) => void,
): PairRun => {
  const m = clone(cand.manifest) as unknown as { cases: Record<string, unknown>[] } & Record<
    string,
    unknown
  >;
  edit(m);
  return { manifest: m as unknown as ExperimentManifest, results: cand.results };
};
const seatOf = (c: Record<string, unknown>, i: number) =>
  (c['seats'] as Record<string, unknown>[])[i] as Record<string, unknown>;
const strictError = (b: PairRun, c: PairRun) => {
  try {
    pairRuns(b, c, POLICY_COMPARISON);
  } catch (e) {
    if (e instanceof PairingError) return e;
    throw e;
  }
  throw new Error('expected a PairingError');
};

describe('1D.3a.1 F01 pairing identity', { timeout: 180_000 }, () => {
  it('fixture: 24 cases per side, different manifest hashes, identical seeds', () => {
    expect(base.results).toHaveLength(24);
    expect(cand.manifest.manifestHash).not.toBe(base.manifest.manifestHash);
    expect(cand.manifest.cases.map((c) => c.matchSeed)).toEqual(
      base.manifest.cases.map((c) => c.matchSeed),
    );
  });

  it('same case ids and seeds, allowed policy difference → COMPLETE, compared variables reported', () => {
    const p = pairRuns(base, cand, POLICY_COMPARISON);
    expect(p.report.status).toBe('COMPLETE');
    expect(p.report.label).toBe(FORMAL_EVIDENCE_LABEL);
    expect(p.report.expectedPairs).toBe(24);
    expect(p.report.matchedPairs).toBe(24);
    expect(p.pairs).toHaveLength(24);
    expect(p.report.baselineManifestHash).toBe(base.manifest.manifestHash);
    expect(p.report.candidateManifestHash).toBe(cand.manifest.manifestHash);
    expect(p.report.comparedVariables).toEqual([
      'strategyConfig.evaluationModel',
      'strategyConfig.weights.engagement',
      'strategyConfig.weights.offenseEmphasis',
    ]);
    expect(p.report.controlledVariables).toContain('matchSeed');
    expect(p.report.pairingIdentity).toMatch(/^[0-9a-f]{64}$/);
    // the identity depends only on the shared design, not on which side is the baseline
    expect(pairRuns(cand, base, POLICY_COMPARISON).report.pairingIdentity).toBe(
      p.report.pairingIdentity,
    );
    // pairs follow the baseline case-index order
    expect(p.pairs.map((x) => x.baseline.caseId)).toEqual(base.manifest.cases.map((c) => c.caseId));
  });

  const mismatch = (name: string, edit: (c: Record<string, unknown>) => void, expected: RegExp) => {
    it(`same case id, different ${name} → STRICT rejects; PARTIAL excludes the pair and is labelled`, () => {
      const bad = withManifest((m) => {
        edit(m.cases[3] as Record<string, unknown>);
      });
      const e = strictError(base, bad);
      expect(e.report.identityMismatches).toHaveLength(1);
      expect(e.report.identityMismatches[0]).toMatch(expected);
      expect(e.message).toMatch(/STRICT/);
      const p = pairRuns(base, bad, POLICY_COMPARISON, 'PARTIAL');
      expect(p.report.status).toBe('PARTIAL');
      expect(p.report.label).toBe(PARTIAL_EVIDENCE_LABEL);
      expect(p.pairs).toHaveLength(23);
      expect(p.pairs.some((x) => x.baseline.caseId === base.manifest.cases[3]?.caseId)).toBe(false);
    });
  };
  mismatch('match seed', (c) => (c['matchSeed'] = Number(c['matchSeed']) + 1), /matchSeed/);
  mismatch('seat 0 agent seed', (c) => (seatOf(c, 0)['agentSeed'] = 1), /seat0\.agentSeed/);
  mismatch('seat 1 agent seed', (c) => (seatOf(c, 1)['agentSeed'] = 1), /seat1\.agentSeed/);
  mismatch(
    'seat assignment',
    (c) => {
      const s0 = seatOf(c, 0);
      const s1 = seatOf(c, 1);
      [s0['side'], s1['side']] = [s1['side'], s0['side']];
    },
    /seat0\.side/,
  );
  mismatch(
    'first seat',
    (c) => (c['expectedFirstSeat'] = 1 - Number(c['expectedFirstSeat'])),
    /expectedFirstSeat/,
  );
  mismatch('formation', (c) => (seatOf(c, 0)['formation'] = 'F08'), /seat0\.formation/);

  it('deployment policy may never differ, even in a policy comparison', () => {
    const bad = withManifest((m) => {
      const cfgs = m['strategyConfigs'] as Record<string, Record<string, unknown>>;
      for (const k of Object.keys(cfgs))
        (cfgs[k] as Record<string, unknown>)['deployment'] = { mode: 'STRATEGY_DEFAULT' };
    });
    const e = strictError(base, bad);
    expect(e.report.identityMismatches.every((x) => /deployment/.test(x))).toBe(true);
    expect(e.report.identityMismatches).toHaveLength(24);
  });

  it('a different ruleset is rejected by the policy contract and allowed only by the ruleset contract', () => {
    // same ruleset id, different content
    const sameId = withManifest((m) => {
      const rs = m['rulesets'] as { id: string; hash: string }[];
      (rs[0] as { hash: string }).hash = 'f'.repeat(64);
    });
    expect(strictError(base, sameId).report.identityMismatches[0]).toMatch(/ruleset/);
    // a genuinely different ruleset (other id and content), same design
    const other = runOf(policyCfg('base', { id: 'exp-turns-8', turns: 8 }));
    const e = strictError(base, other);
    expect(e.report.unmatchedBaseline).toHaveLength(24); // case ids embed the ruleset id
    const r = pairRuns(base, other, RULESET_COMPARISON);
    expect(r.report.status).toBe('COMPLETE');
    expect(r.report.comparedVariables).toEqual(['ruleset']);
    expect(r.pairs).toHaveLength(24);
    // the ruleset contract does NOT allow the policy to change at the same time
    const both = runOf(policyCfg('cand', { id: 'exp-turns-8', turns: 8 }));
    expect(() => pairRuns(base, both, RULESET_COMPARISON)).toThrow(PairingError);
  });

  it('run-level differences (engine / policy version, master seed) reject every pair', () => {
    for (const [k, v] of [
      ['engineVersion', 'phase-x'],
      ['aiPolicyVersion', '9.9'],
      ['masterSeed', 1],
      ['experimentId', 'other'],
    ] as const) {
      const bad = withManifest((m) => {
        m[k] = v;
      });
      expect(() => pairRuns(base, bad, POLICY_COMPARISON)).toThrow(new RegExp(`${k} differs`));
      const p = pairRuns(base, bad, POLICY_COMPARISON, 'PARTIAL');
      expect(p.pairs).toHaveLength(0);
      expect(p.report.matchedPairs).toBe(0);
    }
  });

  it('a result that disagrees with its manifest case is rejected', () => {
    const results = cand.results.map((r, i) =>
      i === 2 ? { ...r, versions: { ...r.versions, aiPolicy: 'X' } } : r,
    );
    const e = strictError(base, { manifest: cand.manifest, results });
    expect(e.report.identityMismatches[0]).toMatch(/candidate result AI policy version/);
    const stray = { ...(cand.results[0] as MatchSimulationResult), caseId: 'nope' };
    expect(() =>
      pairRuns(
        base,
        { manifest: cand.manifest, results: [...cand.results, stray] },
        POLICY_COMPARISON,
      ),
    ).toThrow(/unknown case nope/);
  });
});

describe('1D.3a.1 F02 pair completeness', { timeout: 120_000 }, () => {
  it('duplicate pair keys are reported on either side, never silently overwritten', () => {
    const dupC = {
      manifest: cand.manifest,
      results: [...cand.results, cand.results[5] as MatchSimulationResult],
    };
    const e = strictError(base, dupC);
    expect(e.report.duplicateCandidateKeys).toEqual([cand.results[5]?.caseId]);
    const p = pairRuns(base, dupC, POLICY_COMPARISON, 'PARTIAL');
    expect(p.pairs).toHaveLength(23); // the duplicated key is excluded, not "first one wins"
    const dupB = {
      manifest: base.manifest,
      results: [...base.results, base.results[0] as MatchSimulationResult],
    };
    expect(strictError(dupB, cand).report.duplicateBaselineKeys).toHaveLength(1);
    // duplicate design keys (two manifest cases with one case id)
    const dupDesign = withManifest((m) => {
      (m.cases[1] as Record<string, unknown>)['caseId'] = (m.cases[0] as Record<string, unknown>)[
        'caseId'
      ];
    });
    expect(strictError(base, dupDesign).report.duplicateCandidateKeys).toContain(
      cand.manifest.cases[0]?.caseId,
    );
  });

  it('missing results on either side are reported per key', () => {
    const missC = { manifest: cand.manifest, results: cand.results.slice(1) };
    const e1 = strictError(base, missC);
    expect(e1.report.missingCandidateResults).toEqual([cand.results[0]?.caseId]);
    expect(e1.report.expectedPairs).toBe(24);
    expect(e1.report.matchedPairs).toBe(23);
    const missB = { manifest: base.manifest, results: base.results.filter((_, i) => i !== 7) };
    expect(strictError(missB, cand).report.missingBaselineResults).toEqual([
      base.results[7]?.caseId,
    ]);
  });

  it('design cases present on one side only are unmatched (baseline / candidate)', () => {
    const fewer = withManifest((m) => {
      m.cases = m.cases.slice(0, 20);
    });
    const e = strictError(base, { ...fewer, results: cand.results.slice(0, 20) });
    expect(e.report.unmatchedBaseline).toHaveLength(4);
    expect(e.report.unmatchedCandidate).toHaveLength(0);
    const e2 = strictError({ ...fewer, results: cand.results.slice(0, 20) }, base);
    expect(e2.report.unmatchedCandidate).toHaveLength(4);
  });

  it('a failed match keeps its pair: counted separately, excluded from the differences', () => {
    const results = cand.results.map((r, i) =>
      i === 4 ? { ...r, status: 'WORKER_FAILURE' as const, result: null } : r,
    );
    const p = pairRuns(base, { manifest: cand.manifest, results }, POLICY_COMPARISON);
    expect(p.report.status).toBe('COMPLETE');
    expect(p.report.failedPairs).toBe(1);
    expect(p.report.completedPairs).toBe(23);
    const s = pairedComparison(p);
    expect(s.failedPairs).toBe(1);
    expect(s.drawRateDifference.n).toBe(23);
    expect(s.turnsDifference.n).toBe(23);
    expect(s.drawToDecisive + s.decisiveToDraw).toBeLessThanOrEqual(23);
  });

  it('a partial report can never carry the formal label, even when nothing is missing', () => {
    const p = pairedComparison(pairRuns(base, cand, POLICY_COMPARISON, 'PARTIAL'));
    expect(p.evidence).toBe(PARTIAL_EVIDENCE_LABEL);
    expect(p.pairing.status).toBe('PARTIAL');
    const f = pairedComparison(pairRuns(base, cand, POLICY_COMPARISON));
    expect(f.evidence).toBe(FORMAL_EVIDENCE_LABEL);
  });

  it('every estimate reports its valid-pair count; aggregate and mean-of-match ratios are distinct', () => {
    const s = pairedComparison(pairRuns(base, cand, POLICY_COMPARISON));
    expect(s.drawRateDifference.n).toBe(24);
    expect(s.turnsDifference.n).toBe(24);
    expect(s.repetitionDifference.n).toBe(24);
    expect(s.firstDamageTurnDifference.n).toBeLessThanOrEqual(24);
    // no engagement block in these runs: both ratio estimates are empty, never NaN
    expect(s.meanMatchHpDamagePerApDifference).toEqual({ n: 0, mean: null, low: null, high: null });
    expect(s.aggregateHpDamagePerAp.mean).toBeNull();
    expect(() => {
      assertFiniteReport(s);
    }).not.toThrow();
  });
});

/** Exact references: Python `fractions` + `math.comb` (big integers), log10 of the exact rational. */
const MCNEMAR_REFERENCE: readonly [number, number, number][] = [
  [0, 0, 0],
  [1, 0, 0],
  [2, 0, -0.3010299956639812],
  [5, 5, 0],
  [20, 5, -2.38962569988],
  [512, 512, 0],
  [1000, 1000, 0],
  [3000, 2000, -44.8859794836],
  [3600, 3600, 0],
  [7200, 0, -2167.11493879],
  [22, 45, -2.17124685208],
  [100, 140, -1.93314905171],
  [7000, 7400, -3.05375817295],
  [3000, 3301, -3.80459160436],
];

describe('1D.3a.1 F03 numerically stable exact McNemar', () => {
  it('matches exact big-integer references (log10) on small and 7,200-scale inputs', () => {
    for (const [b, c, ref] of MCNEMAR_REFERENCE) {
      const l = mcnemarExactLog10(b, c);
      expect(Number.isFinite(l)).toBe(true);
      expect(Math.abs(l - ref)).toBeLessThan(1e-9 * Math.max(1, Math.abs(ref)));
      const p = mcnemarExact(b, c);
      expect(Number.isFinite(p)).toBe(true);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
      expect(mcnemarExactLog(c, b)).toBe(mcnemarExactLog(b, c)); // symmetry
    }
  });

  it('boundary values and the historical validation p-value', () => {
    expect(mcnemarExact(0, 0)).toBe(1);
    expect(mcnemarExact(5, 5)).toBe(1);
    expect(mcnemarExact(3600, 3600)).toBe(1);
    expect(mcnemarExact(1, 0)).toBe(1);
    expect(mcnemarExact(2, 0)).toBeCloseTo(0.5, 15);
    expect(mcnemarExact(20, 5)).toBeCloseTo(0.004077315330505371, 15);
    // 1D.3a validation (22 / 45): 0.006741447363103127 with the old direct sum
    expect(Math.abs(mcnemarExact(22, 45) - 0.006741447363103127)).toBeLessThan(1e-15);
  });

  it('underflow policy: p below the smallest double is 0, its log10 stays finite', () => {
    expect(mcnemarExact(7200, 0)).toBe(0);
    expect(mcnemarExactLog10(7200, 0)).toBeCloseTo(-2167.1149388, 5);
    expect(mcnemarExact(3000, 2000)).toBeGreaterThan(0);
    // the largest discordant count in a 7,200-case manifest, every split
    for (const b of [0, 1, 100, 3599, 3600, 3601, 7199, 7200]) {
      expect(Number.isFinite(mcnemarExactLog(b, 7200 - b))).toBe(true);
      expect(Number.isNaN(mcnemarExact(b, 7200 - b))).toBe(false);
    }
  });

  it('rejects invalid input (negative, fractional, non-finite, unsafe)', () => {
    for (const [b, c] of [
      [-1, 0],
      [0, 1.5],
      [NaN, 0],
      [0, Infinity],
      [Number.MAX_SAFE_INTEGER, 1],
    ] as const)
      expect(() => mcnemarExact(b, c)).toThrow(RangeError);
  });
});

describe('1D.3a.1 paired bootstrap contract', () => {
  it('validates iterations, seed and differences; reports n', () => {
    expect(() => pairedBootstrap([1], 0)).toThrow(/iterations/);
    expect(() => pairedBootstrap([1], 1.5)).toThrow(/iterations/);
    expect(() => pairedBootstrap([1], 2_000_000)).toThrow(/iterations/);
    expect(() => pairedBootstrap([1], 10, -1)).toThrow(/seed/);
    expect(() => pairedBootstrap([1], 10, 2 ** 32)).toThrow(/seed/);
    expect(() => pairedBootstrap([1, NaN])).toThrow(/finite/);
    expect(() => pairedBootstrap([Infinity])).toThrow(/finite/);
    expect(pairedBootstrap([])).toEqual({ n: 0, mean: null, low: null, high: null });
    const d = [0.3, -0.1, 0.5, 0.2];
    expect(pairedBootstrap(d, 500, 9)).toEqual(pairedBootstrap(d, 500, 9));
    expect(pairedBootstrap(d).n).toBe(4);
  });

  it('aggregate ratio bootstrap: ratio of sums (not mean of ratios), deterministic, null-safe', () => {
    const pairs = [
      { baseNum: 1, baseDen: 10, candNum: 4, candDen: 10 },
      { baseNum: 9, baseDen: 10, candNum: 6, candDen: 30 },
    ];
    const r = pairedRatioBootstrap(pairs, 500, 3);
    expect(r.baseline).toBeCloseTo(10 / 20, 12);
    expect(r.candidate).toBeCloseTo(10 / 40, 12);
    expect(r.mean).toBeCloseTo(-0.25, 12);
    // the mean of per-pair ratio differences is a different estimator
    const meanOfRatios = (4 / 10 - 1 / 10 + (6 / 30 - 9 / 10)) / 2;
    expect(meanOfRatios).not.toBeCloseTo(-0.25, 3);
    expect(pairedRatioBootstrap(pairs, 500, 3)).toEqual(r);
    expect(pairedRatioBootstrap([])).toEqual({
      n: 0,
      baseline: null,
      candidate: null,
      mean: null,
      low: null,
      high: null,
    });
    expect(
      pairedRatioBootstrap([{ baseNum: 0, baseDen: 0, candNum: 1, candDen: 2 }]).mean,
    ).toBeNull();
    expect(() =>
      pairedRatioBootstrap([{ baseNum: -1, baseDen: 1, candNum: 1, candDen: 1 }]),
    ).toThrow(RangeError);
  });

  it('assertFiniteReport rejects NaN / Infinity anywhere in a report', () => {
    expect(() => {
      assertFiniteReport({ a: [1, { b: 2 }], c: null, d: 'x' });
    }).not.toThrow();
    expect(() => {
      assertFiniteReport({ a: [1, { b: NaN }] });
    }).toThrow(/\$\.a\[1\]\.b/);
    expect(() => {
      assertFiniteReport({ p: Infinity });
    }).toThrow(/non-finite/);
  });
});

describe('1D.3b statistics: N/A p-value, stratified bootstrap, Holm', () => {
  it('zero completed pairs → McNemar p is N/A (null), never 1', () => {
    const results = cand.results.map((r) => ({
      ...r,
      status: 'WORKER_FAILURE' as const,
      result: null,
    }));
    const s = pairedComparison(
      pairRuns(base, { manifest: cand.manifest, results }, POLICY_COMPARISON),
    );
    expect(s.completedPairs).toBe(0);
    expect(s.mcnemarP).toBeNull();
    expect(s.mcnemarLog10P).toBeNull();
    const ok = pairedComparison(pairRuns(base, cand, POLICY_COMPARISON));
    expect(ok.mcnemarP).not.toBeNull();
  });

  it('stratified bootstrap resamples within cells: deterministic, keeps n, ignores a constant-within-cell shift', () => {
    const items = [
      ...[1, 1, 1, 1].map((d) => ({ stratum: 'A', d })),
      ...[0, 0, 0, 0].map((d) => ({ stratum: 'B', d })),
    ];
    const r = stratifiedPairedBootstrap(items, 500, 1);
    // every resample keeps 4 A's and 4 B's → the interval collapses to the mean
    expect(r).toEqual({ n: 8, strata: 2, mean: 0.5, low: 0.5, high: 0.5 });
    // a plain case bootstrap mixes cells and varies
    const plain = pairedBootstrap(
      items.map((x) => x.d),
      500,
      1,
    );
    expect(plain.high).toBeGreaterThan(plain.low ?? 1);
    const mixed = [0.4, -0.2, 0.9, 0.1, -0.5, 0.3].map((d, i) => ({
      stratum: i < 3 ? 'X' : 'Y',
      d,
    }));
    expect(stratifiedPairedBootstrap(mixed, 300, 9)).toEqual(
      stratifiedPairedBootstrap(mixed, 300, 9),
    );
    expect(stratifiedPairedBootstrap([])).toEqual({
      n: 0,
      strata: 0,
      mean: null,
      low: null,
      high: null,
    });
    expect(() => stratifiedPairedBootstrap([{ stratum: 'A', d: NaN }])).toThrow(/finite/);
    // the comparison reports the scheme and uses cells as strata
    const s = pairedComparison(pairRuns(base, cand, POLICY_COMPARISON), 'STRATIFIED_BY_CELL');
    expect(s.bootstrap).toBe('STRATIFIED_BY_CELL');
    expect(s.drawRateDifference.n).toBe(24);
    expect(pairedComparison(pairRuns(base, cand, POLICY_COMPARISON)).bootstrap).toBe('CASE');
  });

  it('Holm: step-down, monotone, capped at 1, nulls kept out of the family', () => {
    expect(holmAdjust([0.01, 0.04, 0.03])).toEqual([0.03, 0.06, 0.06]);
    expect(holmAdjust([0.5, 0.6])).toEqual([1, 1]);
    expect(holmAdjust([0.01, null, 0.02])).toEqual([0.02, null, 0.02]);
    expect(holmAdjust([])).toEqual([]);
    expect(holmAdjust([0, 0.2])).toEqual([0, 0.2]);
    expect(() => holmAdjust([1.2])).toThrow(RangeError);
    expect(() => holmAdjust([NaN])).toThrow(RangeError);
  });
});

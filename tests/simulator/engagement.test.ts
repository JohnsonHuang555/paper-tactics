/**
 * Phase 1D.3a: engagement diagnostics (read-only, optional result block), the
 * engagement validator, and the paired-comparison statistics used by the
 * calibration report (exact McNemar, deterministic paired bootstrap, metric
 * denominators). Every check runs on REAL runner results.
 */
import { describe, expect, it } from 'vitest';
import {
  ENGAGEMENT_SCHEMA_VERSION,
  NULLABLE_ENGAGEMENT_KEYS,
  SEAT_ENGAGEMENT_KEYS,
} from '../../src/game/experiment/engagement-analytics';
import { batchContext, runExperiment } from '../../src/game/simulator/batch';
import {
  computeResultDigest,
  type MatchSimulationResult,
} from '../../src/game/simulator/match-runner';
import { validateSimulationResult } from '../../src/game/simulator/result-validation';
import {
  mcnemarExact,
  outcomeOf,
  pairedBootstrap,
  pairedComparison,
  policyMetrics,
} from '../../src/game/simulator/statistics/engagement-summary';
import {
  pairRuns,
  PARTIAL_EVIDENCE_LABEL,
  POLICY_COMPARISON,
  type PairRun,
} from '../../src/game/simulator/statistics/pairing';
import { manifestOf, quickConfig } from './helpers';

/** BALANCED on a king-HP-1, 20-turn ruleset: a mix of wins and draws, quickly. */
const cfg = (engagement: boolean, strategyId = 'BALANCED') =>
  quickConfig({
    rulesets: [
      {
        id: 'exp-short',
        patches: [
          { kind: 'KING_HP', value: 1 },
          { kind: 'TOTAL_TURN_LIMIT', value: 20 },
        ],
      },
    ],
    strategyProfiles: [{ id: 'R', strategyId }],
    formations: ['F03', 'F04'],
    replication: { matchesPerCell: 4 },
    execution: {
      workers: 1,
      replayPolicy: { mode: 'FAILURES_ONLY' },
      ...(engagement ? { engagementDiagnostics: true } : {}),
    },
  });

function run(engagement: boolean, strategyId?: string) {
  const { exp, manifest } = manifestOf(cfg(engagement, strategyId));
  const results = runExperiment(batchContext(exp, manifest)).map((o) => o.result);
  return { manifest, results };
}

const on = run(true);
const off = run(false);
const strip = (r: MatchSimulationResult): MatchSimulationResult => {
  const copy: Record<string, unknown> = { ...r };
  delete copy['engagement'];
  delete copy['digest'];
  return { ...(copy as unknown as MatchSimulationResult), digest: '' };
};
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const redigest = (r: Record<string, unknown>) => ({
  ...r,
  digest: computeResultDigest(r as unknown as MatchSimulationResult),
});
const check = (i: number, v: unknown) => {
  const c = on.manifest.cases[i];
  if (c === undefined) throw new Error('case');
  return validateSimulationResult(v, { case: c, manifest: on.manifest });
};
const issues = (v: ReturnType<typeof check>) => (v.ok ? [] : v.issues).join('\n');

describe('1D.3a engagement diagnostics are read-only', { timeout: 180_000 }, () => {
  it('the fixture covers wins and draws', () => {
    expect(on.results.some((r) => r.result?.kind === 'WIN')).toBe(true);
    expect(on.results.some((r) => r.result?.kind === 'DRAW')).toBe(true);
  });

  it('on / off give identical results apart from the engagement block; off results carry no block', () => {
    expect(on.results).toHaveLength(off.results.length);
    on.results.forEach((r, i) => {
      const o = off.results[i] as MatchSimulationResult;
      expect('engagement' in o).toBe(false);
      expect(r.engagement).toBeDefined();
      expect(strip(r)).toEqual(strip(o));
      // the digest of an "off" result equals the digest of the stripped "on" result
      const body: Record<string, unknown> = { ...r };
      delete body['engagement'];
      expect(computeResultDigest(body as unknown as MatchSimulationResult)).toBe(o.digest);
    });
  });

  it('every block has the schema, all 31 keys, and consistent totals', () => {
    expect(SEAT_ENGAGEMENT_KEYS).toHaveLength(31);
    for (const r of on.results) {
      const e = r.engagement;
      if (e === undefined) throw new Error('missing');
      expect(e.schemaVersion).toBe(ENGAGEMENT_SCHEMA_VERSION);
      for (const s of e.seats) {
        expect(Object.keys(s).sort()).toEqual([...SEAT_ENGAGEMENT_KEYS].sort());
        expect(s.turnsWithLegalAttackNoAttack).toBeLessThanOrEqual(s.turnsWithLegalAttack);
        expect(s.turnsWithLegalAttack).toBeLessThanOrEqual(s.ownTurns);
        expect(s.damageTurns).toBeLessThanOrEqual(s.ownTurns);
        expect(s.moveAp).toBeLessThanOrEqual(s.apSpent);
        expect(s.archerHpDamage).toBeLessThanOrEqual(s.hpDamage);
        expect(s.archersAtEnd).toBeLessThanOrEqual(s.archersAtStart);
        if (s.firstDamageTurn !== null && s.firstAttackTurn !== null)
          expect(s.firstAttackTurn).toBeLessThanOrEqual(s.firstDamageTurn);
      }
      // own turns of both seats = the match's player turns
      expect(e.seats[0].ownTurns + e.seats[1].ownTurns).toBe(r.playerTurns);
    }
  });

  it('a different policy changes engagement but never the schema', () => {
    const rnd = run(true, 'RANDOM');
    for (const r of rnd.results) expect(r.engagement?.schemaVersion).toBe(1);
  });
});

describe('1D.3a engagement validation', { timeout: 120_000 }, () => {
  it('accepts real results with and without the block (JSON round trip)', () => {
    on.results.forEach((r, i) => {
      expect(issues(check(i, clone(r)))).toBe('');
    });
    off.results.forEach((r, i) => {
      expect(issues(check(i, clone(r)))).toBe('');
    });
  });

  const tamper = (f: (e: Record<string, unknown>, s0: Record<string, unknown>) => void) => {
    const r = clone(on.results[0]) as unknown as Record<string, unknown>;
    const e = r['engagement'] as Record<string, unknown>;
    f(e, (e['seats'] as Record<string, unknown>[])[0] as Record<string, unknown>);
    return issues(check(0, redigest(r)));
  };

  it('rejects a malformed block even when the digest is recomputed', () => {
    expect(tamper((e) => (e['schemaVersion'] = 2))).toMatch(/engagement: malformed/);
    expect(tamper((e) => (e['extra'] = 1))).toMatch(/engagement: malformed/);
    expect(tamper((e) => (e['seats'] = []))).toMatch(/two seat records/);
    expect(tamper((_, s) => (s['bogus'] = 0))).toMatch(/missing or unknown fields/);
    expect(tamper((_, s) => delete s['attacks'])).toMatch(/missing or unknown fields/);
    expect(tamper((_, s) => (s['attacks'] = -1))).toMatch(/attacks: malformed/);
    expect(tamper((_, s) => (s['moves'] = 1.5))).toMatch(/moves: malformed/);
    expect(tamper((_, s) => (s['moves'] = null))).toMatch(/moves: malformed/);
  });

  it('nullable keys accept null but not other non-counts', () => {
    for (const k of NULLABLE_ENGAGEMENT_KEYS) {
      expect(tamper((_, s) => (s[k] = null))).toBe('');
      expect(tamper((_, s) => (s[k] = 'x'))).toMatch(new RegExp(`${k}: malformed`));
    }
  });

  it('rejects internally inconsistent counts', () => {
    expect(tamper((_, s) => (s['turnsWithLegalAttack'] = Number(s['ownTurns']) + 1))).toMatch(
      /more legal-attack/,
    );
    expect(tamper((_, s) => (s['damageTurns'] = Number(s['ownTurns']) + 1))).toMatch(
      /inconsistent turn counts/,
    );
    expect(tamper((_, s) => (s['moveAp'] = Number(s['apSpent']) + 1))).toMatch(
      /a part exceeds its total/,
    );
    expect(tamper((_, s) => (s['archersAtEnd'] = Number(s['archersAtStart']) + 1))).toMatch(
      /more archers at the end/,
    );
  });

  it('an edited block without a recomputed digest fails the digest check', () => {
    const r = clone(on.results[0]) as unknown as Record<string, unknown>;
    const s0 = (r['engagement'] as { seats: Record<string, number>[] }).seats[0] as Record<
      string,
      number
    >;
    s0['moves'] = (s0['moves'] ?? 0) + 1;
    expect(issues(check(0, r))).toMatch(/digest does not match/);
  });
});

describe('1D.3a paired statistics', () => {
  it('exact McNemar: boundary values, symmetry and a reference value', () => {
    expect(mcnemarExact(0, 0)).toBe(1);
    expect(mcnemarExact(1, 1)).toBe(1);
    expect(mcnemarExact(0, 5)).toBeCloseTo(0.0625, 12);
    expect(mcnemarExact(5, 0)).toBe(mcnemarExact(0, 5));
    expect(mcnemarExact(22, 45)).toBe(mcnemarExact(45, 22));
    // 2 · P(X ≤ 22 | X ~ Bin(67, 0.5)) — the 1D.3a validation value
    expect(mcnemarExact(22, 45)).toBeCloseTo(0.0067, 4);
    expect(mcnemarExact(10, 11)).toBe(1);
  });

  it('paired bootstrap is deterministic, seed-dependent, and exact for constant differences', () => {
    const d = [1, 0, -1, 0, 0, 1, 1, 0, -1, 1];
    expect(pairedBootstrap(d)).toEqual(pairedBootstrap(d));
    expect(pairedBootstrap(d).mean).toBeCloseTo(0.2, 12);
    const c = [0.13, -0.42, 0.77, 0.05, -0.91, 0.38, 0.6, -0.12, 0.29, 1.4, -0.33, 0.07];
    const a = pairedBootstrap(c, 4000, 1);
    const b = pairedBootstrap(c, 4000, 2);
    expect(a.mean).toBe(b.mean);
    expect([a.low, a.high]).not.toEqual([b.low, b.high]);
    const lo = a.low ?? NaN;
    const hi = a.high ?? NaN;
    const mean = a.mean ?? NaN;
    expect(lo).toBeLessThan(mean);
    expect(hi).toBeGreaterThan(mean);
    expect(pairedBootstrap([0.5, 0.5, 0.5])).toEqual({ n: 3, mean: 0.5, low: 0.5, high: 0.5 });
    expect(pairedBootstrap([])).toEqual({ n: 0, mean: null, low: null, high: null });
  });

  it('policy metrics use the documented denominators', () => {
    const m = policyMetrics(on.results);
    const done = on.results.filter((r) => r.status === 'COMPLETED');
    expect(m.attempted).toBe(on.results.length);
    expect(m.completed).toBe(done.length);
    expect(m.failed).toBe(0);
    const draws = done.filter((r) => r.result?.kind === 'DRAW').length;
    expect(m.draws).toBe(draws);
    expect(m.drawRate).toBeCloseTo(draws / done.length, 12);
    const seats = done.flatMap((r) => r.engagement?.seats ?? []);
    const sum = (k: 'hpDamage' | 'apSpent' | 'ownTurns' | 'damageTurns') =>
      seats.reduce((s, x) => s + x[k], 0);
    expect(m.hpDamagePerAp).toBeCloseTo(sum('hpDamage') / sum('apSpent'), 12);
    expect(m.hpDamagePerTurn).toBeCloseTo(sum('hpDamage') / sum('ownTurns'), 12);
    expect(m.damageTurnRatio).toBeCloseTo(sum('damageTurns') / sum('ownTurns'), 12);
    expect(m.withoutEngagement).toBe(0);
    expect(policyMetrics(off.results).withoutEngagement).toBe(off.results.length);
    expect(policyMetrics(off.results).hpDamagePerAp).toBeNull();
    expect(policyMetrics([]).drawRate).toBeNull();
  });

  const self = (results: readonly MatchSimulationResult[]): PairRun => ({
    manifest: on.manifest,
    results,
  });

  it('a policy compared with itself: no transitions, p = 1, zero differences', () => {
    const p = pairedComparison(pairRuns(self(on.results), self(on.results), POLICY_COMPARISON));
    expect(p.matchedPairs).toBe(on.results.length);
    expect(p.completedPairs).toBe(on.results.length);
    expect(p.drawToDecisive + p.decisiveToDraw + p.winnerChanged).toBe(0);
    expect(p.mcnemarP).toBe(1);
    for (const [t] of Object.entries(p.transitions)) {
      const [a, b] = t.split(' → ');
      expect(a).toBe(b);
    }
    expect(p.drawRateDifference.mean).toBe(0);
    expect(p.turnsDifference.mean).toBe(0);
    expect(p.meanMatchHpDamagePerApDifference.mean).toBe(0);
    expect(p.aggregateHpDamagePerAp.mean).toBe(0);
  });

  it('failed cases are listed as transitions but excluded from every difference', () => {
    const failed = on.results.map((r, i) =>
      i === 0 ? { ...r, status: 'WORKER_FAILURE' as const } : r,
    );
    const f0 = failed[0];
    if (f0 === undefined) throw new Error('fixture');
    expect(outcomeOf(f0)).toBe('FAILED');
    const p = pairedComparison(pairRuns(self(on.results), self(failed), POLICY_COMPARISON));
    expect(p.matchedPairs).toBe(on.results.length);
    expect(p.failedPairs).toBe(1);
    expect(p.completedPairs).toBe(on.results.length - 1);
    const firstOutcome = outcomeOf(on.results[0] as MatchSimulationResult);
    expect(p.transitions[`${firstOutcome} → FAILED`]).toBe(1);
    // differences are over the remaining pairs only, and say so
    expect(p.turnsDifference.mean).toBe(0);
    expect(p.turnsDifference.n).toBe(on.results.length - 1);
    expect(p.drawRateDifference.n).toBe(on.results.length - 1);
    // no candidate results at all: STRICT refuses; PARTIAL reports nothing paired and is labelled
    expect(() => pairRuns(self(on.results), self([]), POLICY_COMPARISON)).toThrow(/STRICT/);
    const unpaired = pairedComparison(
      pairRuns(self(on.results), self([]), POLICY_COMPARISON, 'PARTIAL'),
    );
    expect(unpaired.matchedPairs).toBe(0);
    expect(unpaired.evidence).toBe(PARTIAL_EVIDENCE_LABEL);
    expect(unpaired.drawRateDifference).toEqual({ n: 0, mean: null, low: null, high: null });
  });

  it('off vs on pair perfectly (engagement does not change outcomes); damage-per-AP needs both blocks', () => {
    const p = pairedComparison(
      pairRuns(
        { manifest: off.manifest, results: off.results },
        self(on.results),
        POLICY_COMPARISON,
      ),
    );
    expect(p.drawToDecisive + p.decisiveToDraw + p.winnerChanged).toBe(0);
    expect(p.meanMatchHpDamagePerApDifference).toEqual({ n: 0, mean: null, low: null, high: null });
    expect(p.aggregateHpDamagePerAp.n).toBe(0);
  });
});

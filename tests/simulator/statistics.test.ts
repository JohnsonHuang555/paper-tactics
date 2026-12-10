/** Phase 1D.2 §39 E: statistics definitions, denominators, CIs, mirrors, failures, report formats. */
import { describe, expect, it } from 'vitest';
import { batchContext, runExperiment } from '../../src/game/simulator/batch';
import type { MatchSimulationResult } from '../../src/game/simulator/match-runner';
import { hostFailureResult } from '../../src/game/simulator/match-runner';
import {
  cardCsv,
  csvLine,
  drawCsv,
  matchupCsv,
  MATCHUP_HEADER,
  PILOT_BANNER,
  sideCsv,
  SIDE_HEADER,
  summaryMarkdown,
} from '../../src/game/simulator/report';
import { keepReplay, representativeCases } from '../../src/game/simulator/replay-policy';
import { aggregate } from '../../src/game/simulator/statistics/aggregate';
import {
  mean,
  percentile,
  ratio,
  wilson,
} from '../../src/game/simulator/statistics/confidence-interval';
import type { GameResult } from '../../src/game/domain/game-state';
import { manifestOf, quickConfig } from './helpers';

const { exp, manifest } = manifestOf(quickConfig());
const real = runExperiment(batchContext(exp, manifest)).map((o) => o.result);

/** Same results with a forced outcome (keeps the real analytics report). */
const withResult = (
  r: MatchSimulationResult,
  result: GameResult | null,
  status: MatchSimulationResult['status'] = 'COMPLETED',
): MatchSimulationResult => ({ ...r, status, result, firstSeat: r.firstSeat });

describe('§39 E interval and rate primitives', () => {
  it('Wilson 95 % matches the reference values; n = 0 → null', () => {
    const w = wilson(50, 100);
    expect(w?.low).toBeCloseTo(0.4038, 4);
    expect(w?.high).toBeCloseTo(0.5962, 4);
    const z = wilson(0, 10);
    expect(z?.low).toBe(0);
    expect(z?.high).toBeCloseTo(0.2775, 4);
    expect(wilson(10, 10)?.high).toBeCloseTo(1, 12);
    expect(wilson(0, 0)).toBeNull();
    expect(wilson(3, 2)).toBeNull();
    expect(wilson(1.5, 3)).toBeNull();
  });
  it('ratio / mean / percentile never produce NaN or Infinity', () => {
    expect(ratio(0, 0)).toBeNull();
    expect(mean([])).toBeNull();
    expect(percentile([], 95)).toBeNull();
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
  });
});

describe('§39 E aggregation', { timeout: 120_000 }, () => {
  it('definitions: decisive win rate = W/(W+L); match score = (W + D/2)/completed; draw rate = D/completed', () => {
    const rs = real.map((r, i) =>
      withResult(
        r,
        i % 3 === 0
          ? { kind: 'DRAW', reason: 'DRAW_TURN_LIMIT' }
          : { kind: 'WIN', winner: (i % 2) as 0 | 1, reason: 'KING_KILLED' },
      ),
    );
    const s = aggregate(manifest, rs).rulesets[0];
    if (s === undefined) throw new Error('ruleset');
    const o = s.overall;
    expect(o.completed).toBe(rs.length);
    expect(o.draws).toBe(rs.filter((r) => r.result?.kind === 'DRAW').length);
    expect(o.drawRate).toBeCloseTo(o.draws / o.completed);
    for (const f of s.formations) {
      if (f.wins + f.losses > 0)
        expect(f.decisiveWinRate).toBeCloseTo(f.wins / (f.wins + f.losses));
      if (f.matches > 0) expect(f.matchScoreRate).toBeCloseTo((f.wins + 0.5 * f.draws) / f.matches);
      expect(f.matches).toBe(f.wins + f.losses + f.draws);
    }
  });

  it('all draws: decisive win rates are null, match score rate 0.5, draw rate 1', () => {
    const s = aggregate(
      manifest,
      real.map((r) => withResult(r, { kind: 'DRAW', reason: 'DRAW_NO_PROGRESS' })),
    );
    const r0 = s.rulesets[0];
    if (r0 === undefined) throw new Error('ruleset');
    expect(r0.overall.firstPlayer.decisiveWinRate).toBeNull();
    expect(r0.overall.drawRate).toBe(1);
    for (const f of r0.formations) {
      expect(f.decisiveWinRate).toBeNull();
      expect(f.decisiveWinRateCI).toBeNull();
      expect(f.matchScoreRate).toBe(0.5);
    }
  });

  it('no completed match: completion rate 0, every rate null, failures listed — never NaN', () => {
    const failed = manifest.cases.map((c) =>
      hostFailureResult(
        { caseId: c.caseId, matchId: c.matchId, rulesetId: c.rulesetId, rulesetHash: 'h' },
        'WORKER_FAILURE',
        'x',
      ),
    );
    const s = aggregate(manifest, failed);
    const o = s.rulesets[0]?.overall;
    expect(o?.completed).toBe(0);
    expect(o?.completionRate).toBe(0);
    expect(o?.drawRate).toBeNull();
    expect(o?.turns.mean).toBeNull();
    expect(s.failures).toHaveLength(manifest.cases.length);
    expect(JSON.stringify(s)).not.toMatch(/NaN|Infinity/);
  });

  it('failed cases never enter win / loss / draw figures', () => {
    const mixed = real.map((r, i) => (i < 4 ? withResult(r, null, 'INVALID_ACTION') : r));
    const o = aggregate(manifest, mixed).rulesets[0]?.overall;
    expect(o?.attempted).toBe(real.length);
    expect(o?.failed).toBe(4);
    expect(o?.completed).toBe(real.length - 4);
    expect((o?.decisiveMatches ?? 0) + (o?.draws ?? 0)).toBe(real.length - 4);
    expect(o?.statusCounts.INVALID_ACTION).toBe(4);
  });

  it('mirrors: excluded from per-formation win rates; the matrix shows them once with seat / first-player figures', () => {
    const s = aggregate(manifest, real).rulesets[0];
    if (s === undefined) throw new Error('ruleset');
    const mirrorCases = manifest.cases.filter((c) => c.mirror).length;
    expect(s.formations.reduce((t, f) => t + f.mirrorMatchesExcluded, 0)).toBe(mirrorCases);
    const nonMirror = manifest.cases.length - mirrorCases;
    expect(s.formations.reduce((t, f) => t + f.matches, 0)).toBe(2 * nonMirror); // each non-mirror game counts once per side
    const cells = s.matchupMatrix;
    expect(cells).toHaveLength(6);
    expect(cells.reduce((t, c) => t + c.attempted, 0)).toBe(manifest.cases.length); // no double counting
    for (const c of cells.filter((x) => x.mirror)) expect(c.aVsB).toBeNull();
  });

  it('draw signals are non-exclusive and never summed into a draw count; AP is conserved', () => {
    const s = aggregate(manifest, real).rulesets[0];
    if (s === undefined) throw new Error('ruleset');
    expect(s.overall.ap.conserved).toBe(true);
    const d = s.drawDiagnostics;
    expect(d.note).toMatch(/NOT a draw count/);
    const multi = real.filter((r) => (r.report?.drawSignals.length ?? 0) > 1);
    expect(multi.length).toBeGreaterThan(0);
    expect(Object.values(d.drawCauses).reduce((a, b) => a + b, 0)).toBe(d.draws);
  });

  it('result order does not matter', () => {
    const a = aggregate(manifest, real);
    const b = aggregate(manifest, [...real].reverse());
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(() => aggregate(manifest, [...real, real[0] as MatchSimulationResult])).toThrow(
      /duplicate/,
    );
  });
});

describe('§39 E/F report formats and replay sampling', { timeout: 120_000 }, () => {
  it('CSV headers are fixed, values escaped, rows per entity', () => {
    const s = aggregate(manifest, real);
    expect(matchupCsv(s).split('\n')[0]).toBe(MATCHUP_HEADER.join(','));
    expect(sideCsv(s, 'formations').split('\n')[0]).toBe(SIDE_HEADER.join(','));
    expect(matchupCsv(s).trim().split('\n')).toHaveLength(1 + 6);
    expect(cardCsv(s).trim().split('\n')).toHaveLength(1 + 10);
    expect(drawCsv(s).split('\n')[0]).toMatch(/^ruleset,kind,key/);
    expect(csvLine(['a,b', 'q"x', null, 0.5, 3])).toBe('"a,b","q""x",,0.500000,3');
  });

  it('Markdown carries the pilot banner, definitions and the subset flag', () => {
    const s = aggregate(manifest, real.slice(0, 5));
    const md = summaryMarkdown(s, manifest, 'T', PILOT_BANNER);
    expect(md).toContain('Engineering Pilot — Not Formal Balance Evidence');
    expect(md).toContain('Decisive Win Rate = W / (W + L)');
    expect(md).toContain('SUBSET of the manifest');
  });

  it('SAMPLE_RATE sampling is a pure function of the case id (never of completion order)', () => {
    const ctx = { masterSeed: 7, experimentId: 'x' };
    const p = { mode: 'SAMPLE_RATE' as const, sampleRate: 0.3 };
    const ids = Array.from({ length: 400 }, (_, i) => `case-${i}`);
    const a = ids.map((id) => keepReplay(p, ctx, id, 'COMPLETED'));
    const b = [...ids]
      .reverse()
      .map((id) => keepReplay(p, ctx, id, 'COMPLETED'))
      .reverse();
    expect(b).toEqual(a);
    const kept = a.filter(Boolean).length;
    expect(kept).toBeGreaterThan(80);
    expect(kept).toBeLessThan(160);
    expect(keepReplay(p, ctx, 'any', 'ENGINE_FAILURE')).toBe(true);
    expect(keepReplay({ mode: 'FAILURES_ONLY' }, ctx, 'any', 'COMPLETED')).toBe(false);
    expect(keepReplay({ mode: 'NONE' }, ctx, 'any', 'ENGINE_FAILURE')).toBe(false);
  });

  it('REPRESENTATIVE picks the first case per (ruleset, reason) and per draw cause, in manifest order', () => {
    const rows = [
      {
        index: 5,
        rulesetId: 'r',
        status: 'COMPLETED' as const,
        reason: 'KING_KILLED',
        drawCause: null,
      },
      {
        index: 2,
        rulesetId: 'r',
        status: 'COMPLETED' as const,
        reason: 'KING_KILLED',
        drawCause: null,
      },
      {
        index: 3,
        rulesetId: 'r',
        status: 'COMPLETED' as const,
        reason: 'DRAW_NO_PROGRESS',
        drawCause: 'MULTIPLE_FACTORS',
      },
      {
        index: 1,
        rulesetId: 'r',
        status: 'INVALID_ACTION' as const,
        reason: null,
        drawCause: null,
      },
    ];
    expect(representativeCases(rows, 1)).toEqual([2, 3]);
    expect(representativeCases([...rows].reverse(), 1)).toEqual([2, 3]);
    expect(representativeCases(rows, 2)).toEqual([2, 3, 5]);
  });
});

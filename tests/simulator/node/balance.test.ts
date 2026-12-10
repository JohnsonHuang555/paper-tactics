/**
 * Phase 1D.3b balance configs: committed JSON = generator output (plan §3–§4),
 * declared ruleset diffs validate, seeds never overlap with each other, the
 * calibration stages or the formal 7,200 manifest, and the screening rulesets
 * pair completely (CRN) under the RULESET_COMPARISON contract.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BALANCE_DIR,
  BALANCE_SEEDS,
  chargeConfig,
  confirmationConfig,
  crossPolicyConfig,
  comboConfig,
  kingOnlyConfig,
  screeningConfig,
  VARIANTS,
  volleyConfig,
} from '../../../scripts/simulator/balance-configs';
import {
  analyse,
  matchupOf,
  rulesetMetrics,
  selectScreening,
} from '../../../scripts/simulator/balance-report';
import type { ManifestCase } from '../../../src/game/simulator/experiment-manifest';
import type { MatchSimulationResult } from '../../../src/game/simulator/match-runner';
import type { LoadedRun } from '../../../scripts/simulator/calibration-report';
import { SEEDS } from '../../../scripts/simulator/calibration-configs';
import { readJson } from '../../../scripts/simulator/io';
import { parseExperimentConfig } from '../../../src/game/simulator/experiment-config';
import type { ExperimentManifest } from '../../../src/game/simulator/experiment-manifest';
import { hostFailureResult } from '../../../src/game/simulator/match-runner';
import { pairRuns, RULESET_COMPARISON } from '../../../src/game/simulator/statistics/pairing';
import { manifestOf } from '../helpers';

const roundTrip = (x: unknown): unknown => JSON.parse(JSON.stringify(x));
const committed = {
  'bal-screen-1d3b.json': screeningConfig,
  'bal-kingonly-1d3b.json': kingOnlyConfig,
  'bal-volley-ap-1d3b.json': volleyConfig,
  'bal-charge-cav-1d3b.json': chargeConfig,
  // generated after the screening selection (§6.1: A1, A2, A3)
  'bal-confirm-1d3b.json': () => confirmationConfig(['exp-lk-army', 'exp-lk-3', 'exp-lk-5']),
  'bal-xpolicy-1d3b.json': () => crossPolicyConfig(['exp-lk-army', 'exp-lk-3', 'exp-lk-5']),
};

describe('1D.3b balance configs', { timeout: 300_000 }, () => {
  it('committed configs equal the generator output and parse (declared ruleset diffs validate)', () => {
    for (const [file, gen] of Object.entries(committed)) {
      expect(readJson(join(BALANCE_DIR, file))).toEqual(roundTrip(gen()));
      const p = parseExperimentConfig(gen());
      expect(p.ok ? [] : p.issues).toEqual([]);
    }
    for (const g of [
      confirmationConfig(['exp-lk-5', 'exp-king-hp-3']),
      crossPolicyConfig(['exp-lk-5']),
      comboConfig(['exp-king-hp-3', 'exp-lk-5']),
    ]) {
      const p = parseExperimentConfig(g);
      expect(p.ok ? [] : p.issues).toEqual([]);
    }
  });

  it('every variant declares exactly its changes (a missing declaration rejects the config)', () => {
    expect(VARIANTS.map((v) => v.code)).toEqual([
      'A1',
      'A2',
      'A3',
      'B1',
      'C1',
      'C2',
      'D1',
      'D2',
      'E1',
      'E2',
    ]);
    const cfg = screeningConfig();
    const broken = {
      ...cfg,
      rulesetComparisons: cfg.rulesetComparisons.map((c) =>
        c.candidate === 'exp-zoc-off' ? { ...c, changes: c.changes.slice(1) } : c,
      ),
    };
    const p = parseExperimentConfig(broken);
    expect(p.ok).toBe(false);
    if (!p.ok)
      expect(p.issues.join('\n')).toMatch(
        /undeclared ruleset difference at units\.CAVALRY\.movement\.basic/,
      );
  });

  it('seeds are unique across 1D.3b stages, the 1D.3a calibration and the formal manifest', () => {
    const formal = readJson('experiments/configs/formal-s1-formation-7200.json') as {
      masterSeed: number;
    };
    const all = [...Object.values(BALANCE_SEEDS), ...Object.values(SEEDS), formal.masterSeed];
    expect(new Set(all).size).toBe(all.length);
  });

  it('screening: every variant pairs completely with the baseline (96 pairs, identical seeds)', () => {
    const { manifest } = manifestOf(screeningConfig());
    const sub = (id: string) => {
      const m: ExperimentManifest = {
        ...manifest,
        cases: manifest.cases.filter((c) => c.rulesetId === id),
      };
      return {
        manifest: m,
        results: m.cases.map((c) =>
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
        ),
      };
    };
    for (const v of VARIANTS) {
      const p = pairRuns(sub('v1.2-baseline'), sub(v.id), RULESET_COMPARISON);
      expect(p.report.matchedPairs).toBe(96);
      expect(p.report.comparedVariables).toEqual(['ruleset']);
    }
  });
});

describe('1D.3b balance report helpers', { timeout: 300_000 }, () => {
  it('EXPLICIT seat × first-seat blocks map to their matchup; FORMATION cells stay', () => {
    expect(matchupOf('x-f01-f02-a0f')).toBe('f01-f02');
    expect(matchupOf('x-f04-f04-f1')).toBe('f04-f04');
    expect(matchupOf('F01+BAL~F02+BAL')).toBe('F01+BAL~F02+BAL');
  });

  it('without completed pairs every McNemar p is N/A and nothing can be selected', () => {
    const { manifest } = manifestOf(screeningConfig());
    const results = manifest.cases.map((c) =>
      hostFailureResult(
        {
          caseId: c.caseId,
          matchId: c.matchId,
          rulesetId: c.rulesetId,
          rulesetHash: manifest.rulesets.find((r) => r.id === c.rulesetId)?.hash ?? '',
        },
        'WORKER_FAILURE',
        'placeholder',
      ),
    );
    const run = {
      dir: '',
      manifest,
      manifestHash: manifest.manifestHash,
      configHash: manifest.configHash,
      config: screeningConfig(),
      entries: [],
      results,
    } as unknown as LoadedRun;
    const a = analyse(run, ['A1', 'A2', 'A3', 'B1', 'C1', 'C2', 'D1', 'D2', 'E1', 'E2']);
    expect(a.comparisons).toHaveLength(10);
    for (const c of a.comparisons) {
      expect(c.paired.matchedPairs).toBe(96);
      expect(c.paired.mcnemarP).toBeNull();
      expect(c.holmP).toBeNull();
    }
    expect(selectScreening(a).selected).toEqual([]);
    expect(a.metrics['A0']?.failed).toBe(96);
  });
});

describe('1D.3b.1 F02 formation score: competitive scope excludes mirrors', () => {
  let n = 0;
  const budget = {
    checkedDecisions: 0,
    exhaustions: 0,
    violations: 0,
    exhaustionReasons: {},
    maxWork: {
      generated: 0,
      dryRuns: 0,
      evaluated: 0,
      expanded: 0,
      depth: 0,
      immediateWinChecks: 0,
    },
  };
  /** One synthetic match: seat formations, outcome (winner seat / draw / failure). */
  const game = (f0: string, f1: string, outcome: 0 | 1 | 'D' | 'FAIL') => {
    n += 1;
    const caseId = `c${n}`;
    const c = {
      caseId,
      index: n,
      mirror: f0 === f1,
      seats: [{ formation: f0 }, { formation: f1 }],
    } as unknown as ManifestCase;
    const r = {
      caseId,
      status: outcome === 'FAIL' ? 'WORKER_FAILURE' : 'COMPLETED',
      result:
        outcome === 'FAIL'
          ? null
          : outcome === 'D'
            ? { kind: 'DRAW', reason: 'DRAW_NO_PROGRESS' }
            : { kind: 'WIN', winner: outcome, reason: 'KING_KILLED' },
      firstSeat: 0,
      playerTurns: 20,
      report: null,
      budget: [budget, budget],
    } as unknown as MatchSimulationResult;
    return { c, r };
  };
  const metrics = (games: ReturnType<typeof game>[]) =>
    rulesetMetrics(
      games.map((g) => g.r),
      games.map((g) => g.c),
    );
  const nonMirror = () => [
    game('F01', 'F02', 0),
    game('F02', 'F01', 1),
    game('F01', 'F02', 'D'),
    game('F02', 'F01', 0),
  ];

  it('only mirror matches → no competitive sample: scores, range and matchup are null', () => {
    const m = metrics([game('F01', 'F01', 0), game('F01', 'F01', 1), game('F01', 'F01', 'D')]);
    expect(m.formationMatchScore).toEqual({ F01: null });
    expect(m.competitiveMatchCount).toEqual({ F01: 0 });
    expect(m.formationScoreRange).toBeNull();
    expect(m.maxMatchupScore).toBeNull();
  });

  it('only non-mirror matches: wins 1, draws 0.5, losses 0 per formation', () => {
    const m = metrics(nonMirror());
    // F01: win, win, draw, loss → 2.5 / 4; F02: 1.5 / 4
    expect(m.formationMatchScore).toEqual({ F01: 0.625, F02: 0.375 });
    expect(m.competitiveMatchCount).toEqual({ F01: 4, F02: 4 });
    expect(m.formationScoreRange).toBeCloseTo(0.25, 12);
    expect(m.maxMatchupScore).toBeCloseTo(0.625, 12);
  });

  it('mixed: adding mirror matches changes neither the scores nor the competitive counts', () => {
    const m = metrics([
      ...nonMirror(),
      game('F01', 'F01', 0),
      game('F01', 'F01', 0),
      game('F02', 'F02', 'D'),
    ]);
    expect(m.formationMatchScore).toEqual({ F01: 0.625, F02: 0.375 });
    expect(m.competitiveMatchCount).toEqual({ F01: 4, F02: 4 });
    // behaviour-level figures (here: completed matches) still include the mirrors
    expect(m.completed).toBe(7);
  });

  it('draws count 0.5 for both sides', () => {
    const m = metrics([game('F01', 'F02', 'D'), game('F02', 'F01', 'D')]);
    expect(m.formationMatchScore).toEqual({ F01: 0.5, F02: 0.5 });
    expect(m.formationScoreRange).toBe(0);
  });

  it('failed matches never enter the competitive score', () => {
    const m = metrics([...nonMirror(), game('F01', 'F02', 'FAIL'), game('F02', 'F01', 'FAIL')]);
    expect(m.formationMatchScore).toEqual({ F01: 0.625, F02: 0.375 });
    expect(m.competitiveMatchCount).toEqual({ F01: 4, F02: 4 });
    expect(m.failed).toBe(2);
  });

  it('a duplicated result is refused (one game never counts twice)', () => {
    const g = game('F01', 'F02', 0);
    expect(() => metrics([g, g])).toThrow(/duplicate result for case/);
  });

  it('zero completed competitive matches → null (N/A), never 0 or NaN', () => {
    const m = metrics([game('F01', 'F02', 'FAIL')]);
    expect(m.formationMatchScore).toEqual({ F01: null, F02: null });
    expect(m.formationScoreRange).toBeNull();
    expect(m.maxMatchupScore).toBeNull();
  });
});

describe(
  '1D.3b.1 F03 formal ruleset comparisons require a declared diff contract',
  { timeout: 300_000 },
  () => {
    const placeholderRun = (config: ReturnType<typeof screeningConfig>) => {
      const { manifest } = manifestOf(config);
      const results = manifest.cases.map((c) =>
        hostFailureResult(
          {
            caseId: c.caseId,
            matchId: c.matchId,
            rulesetId: c.rulesetId,
            rulesetHash: manifest.rulesets.find((r) => r.id === c.rulesetId)?.hash ?? '',
          },
          'WORKER_FAILURE',
          'placeholder',
        ),
      );
      return {
        dir: '',
        manifest,
        manifestHash: manifest.manifestHash,
        configHash: manifest.configHash,
        config,
        entries: [],
        results,
      } as unknown as LoadedRun;
    };

    it('a run whose config lacks the contract is refused (no silent formal conclusion)', () => {
      const cfg = { ...screeningConfig() } as Record<string, unknown>;
      delete cfg['rulesetComparisons'];
      const run = placeholderRun(cfg as ReturnType<typeof screeningConfig>);
      expect(() => analyse(run, ['A1'])).toThrow(
        /ruleset comparison refused \(no valid diff contract\)/,
      );
    });

    it('explicitly exploratory: labelled, kept out of the Holm family and never selected', () => {
      const base = screeningConfig();
      const cfg = {
        ...base,
        rulesetComparisons: base.rulesetComparisons.filter((c) => c.candidate !== 'exp-lk-army'),
      };
      const a = analyse(placeholderRun(cfg), ['A1', 'A2'], undefined, true);
      const a1 = a.comparisons.find((c) => c.code === 'A1');
      expect(a1?.contract).toBe('MISSING — EXPLORATORY ONLY');
      expect(a1?.contractIssues[0]).toMatch(/no rulesetComparisons entry/);
      expect(a.family).toEqual(['A2']);
      expect(a.comparisons.find((c) => c.code === 'A2')?.contract).toBe('VERIFIED');
      expect(selectScreening(a).rows.find((r) => r.code === 'A1')?.reasons).toContain(
        'no verified ruleset diff contract',
      );
    });

    it('a pilot config without comparisons still parses (backward compatible)', () => {
      const pilot = readJson('experiments/configs/pilot-c-ruleset-compat.json');
      expect(parseExperimentConfig(pilot).ok).toBe(true);
    });
  },
);

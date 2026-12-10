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

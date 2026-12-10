/**
 * Phase 3A: v1.4-playtest in the simulator (8 small fixed-seed matches, seed 4402 —
 * NOT balance evidence, never used by an experiment):
 * - the shipped object is resolved unpatched; manifests record its id and content hash;
 * - every state validates, 0 invalid actions, 0 budget violations, results validate;
 * - replays reproduce under v1.4-playtest and never run under v1.3.
 */
import { describe, expect, it } from 'vitest';
import { V1_3, V1_4_PLAYTEST } from '../../src/game/config';
import { replayGame } from '../../src/game/replay/replay';
import { batchContext, runManifestCase } from '../../src/game/simulator/batch';
import { validateSimulationResult } from '../../src/game/simulator/result-validation';
import { rulesetContentHash } from '../../src/game/simulator/rulesets';
import { manifestOf, quickConfig } from './helpers';

const side = (formation: string, strategyProfile: string) => ({ formation, strategyProfile });
const { exp, manifest } = manifestOf(
  quickConfig({
    experimentId: 'v14-playtest-compat',
    masterSeed: 4402,
    rulesets: [{ id: 'v1.4-playtest' }],
    formations: ['F01', 'F03'],
    strategyProfiles: [{ id: 'BAL', strategyId: 'BALANCED' }],
    matrix: {
      kind: 'EXPLICIT',
      cases: [
        {
          id: 'c0',
          seat0: side('F03', 'BAL'),
          seat1: side('F01', 'BAL'),
          firstSeat: 0,
          replicates: 4,
        },
        {
          id: 'c1',
          seat0: side('F01', 'BAL'),
          seat1: side('F03', 'BAL'),
          firstSeat: 1,
          replicates: 4,
        },
      ],
    },
    replication: { matchesPerCell: 1 },
    execution: { workers: 1, replayPolicy: { mode: 'ALL' }, validateEveryState: true },
  }),
);
const ctx = batchContext(exp, manifest);
const outs = manifest.cases.map((c) => runManifestCase(ctx, c.index));

describe('simulator under v1.4-playtest', { timeout: 120_000 }, () => {
  it('resolves the shipped ruleset object and records its id / content hash', () => {
    expect(manifest.cases).toHaveLength(8);
    expect(exp.rulesets[0]?.rules).toBe(V1_4_PLAYTEST);
    expect(exp.rulesets[0]?.hash).toBe(rulesetContentHash(V1_4_PLAYTEST));
    expect(JSON.stringify(manifest)).toContain(rulesetContentHash(V1_4_PLAYTEST));
  });

  it('completes every match with valid results and no failures', () => {
    manifest.cases.forEach((c, i) => {
      const r = outs[i]?.result;
      expect(r?.status, c.caseId).toBe('COMPLETED');
      expect(validateSimulationResult(r, { case: c, manifest }).ok).toBe(true);
    });
  });

  it('replays reproduce under v1.4-playtest and are refused under v1.3', () => {
    for (const o of outs) {
      const rec = o.replay;
      expect(rec).toBeDefined();
      expect(replayGame(rec, V1_4_PLAYTEST).ok).toBe(true);
      expect(replayGame(rec, V1_3).ok).toBe(false);
    }
  });
});

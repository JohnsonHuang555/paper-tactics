/**
 * Phase 1D.3b.1 F01 items 11–12: real A3 (COUNTDOWN 5) matches with
 * `validateEveryState` on — a lone king killed during its countdown used to
 * produce a state the validator rejected (it would now be an ENGINE_FAILURE).
 * 8 fixed-seed matches (seed 4199, never used by any experiment).
 */
import { describe, expect, it } from 'vitest';
import { replayGame } from '../../src/game/replay/replay';
import { validateMatchState } from '../../src/game/match/match-validation';
import { batchContext, runManifestCase } from '../../src/game/simulator/batch';
import { validateSimulationResult } from '../../src/game/simulator/result-validation';
import { manifestOf, quickConfig } from './helpers';

const side = (formation: string, strategyProfile: string) => ({ formation, strategyProfile });
const cfg = quickConfig({
  experimentId: 'lk-term',
  masterSeed: 4199,
  rulesets: [{ id: 'exp-lk-5', patches: [{ kind: 'LONE_KING', mode: 'COUNTDOWN', ownTurns: 5 }] }],
  formations: [
    'F01',
    { id: 'W2', name: 'two archers', composition: { INFANTRY: 0, ARCHER: 2, CAVALRY: 0 } },
  ],
  strategyProfiles: [{ id: 'BAL', strategyId: 'BALANCED' }],
  matrix: {
    kind: 'EXPLICIT',
    cases: [
      {
        id: 'c0',
        seat0: side('F01', 'BAL'),
        seat1: side('W2', 'BAL'),
        firstSeat: 0,
        replicates: 4,
      },
      {
        id: 'c1',
        seat0: side('W2', 'BAL'),
        seat1: side('F01', 'BAL'),
        firstSeat: 1,
        replicates: 4,
      },
    ],
  },
  replication: { matchesPerCell: 1 },
  execution: {
    workers: 1,
    replayPolicy: { mode: 'ALL' },
    endgameDiagnostics: true,
    validateEveryState: true,
  },
});
const { exp, manifest } = manifestOf(cfg);
const ctx = batchContext(exp, manifest);
const rules = exp.rulesets[0]?.rules;
if (rules === undefined) throw new Error('rules');
const outs = manifest.cases.map((c) => runManifestCase(ctx, c.index));

describe('1D.3b.1 F01 terminal lone-king states in the simulator', { timeout: 300_000 }, () => {
  it('12. every match completes with every state validated; a counting-down lone king is killed (KING_KILLED)', () => {
    for (const o of outs) expect(o.result.status).toBe('COMPLETED');
    const killedLone = outs.filter((o) => {
      const r = o.result.result;
      if (r?.kind !== 'WIN' || r.reason !== 'KING_KILLED') return false;
      const at = o.result.endgame?.seats[1 - r.winner]?.loneAtTurn;
      return at !== null && at !== undefined;
    });
    expect(killedLone.length).toBeGreaterThanOrEqual(1);
    outs.forEach((o, i) => {
      const c = manifest.cases[i];
      if (c === undefined) throw new Error('case');
      const v = validateSimulationResult(JSON.parse(JSON.stringify(o.result)), {
        case: c,
        manifest,
        rules,
      });
      expect(v.ok ? '' : v.issues.join('\n')).toBe('');
    });
  });

  it('11. replay round trip: every match replays to the same result and a valid FINISHED state', () => {
    for (const o of outs) {
      if (o.replay === null) throw new Error('replay');
      const rp = replayGame(o.replay, rules);
      expect(rp.ok).toBe(true);
      if (!rp.ok) continue;
      expect(rp.state.kind).toBe('FINISHED');
      if (rp.state.kind === 'FINISHED') {
        expect(rp.state.battle.result).toEqual(o.result.result);
        expect(validateMatchState(rp.state, rules)).toEqual([]);
      }
    }
  });
});

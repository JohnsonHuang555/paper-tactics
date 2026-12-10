/**
 * Phase 1E version compatibility in the simulator (20 small fixed-seed matches,
 * seed 4301 — never used by any experiment):
 * - v1.3 and exp-lk-5 (A3) play IDENTICAL games from identical inputs (8 + 8);
 * - every state validates, 0 invalid actions, 0 budget violations, legal
 *   lone-king endings occur;
 * - v1.3 / v1.2 replays reproduce, and a replay never runs under the other
 *   ruleset (no silent v1.3);
 * - manifests / results record the ruleset id and content hash, and the two
 *   versions never share a manifest identity (so never a checkpoint).
 */
import { describe, expect, it } from 'vitest';
import { V1_2_BASELINE, V1_3 } from '../../src/game/config';
import { validateMatchState } from '../../src/game/match/match-validation';
import { projectPlayerState } from '../../src/game/view/player-view';
import { replayGame } from '../../src/game/replay/replay';
import { batchContext, runManifestCase } from '../../src/game/simulator/batch';
import type { MatchSimulationResult } from '../../src/game/simulator/match-runner';
import { validateSimulationResult } from '../../src/game/simulator/result-validation';
import { rulesetContentHash } from '../../src/game/simulator/rulesets';
import { manifestOf, quickConfig } from './helpers';

const side = (formation: string, strategyProfile: string) => ({ formation, strategyProfile });
const cfg = (ruleset: Record<string, unknown>, replicates: number) =>
  quickConfig({
    experimentId: 'v13-compat',
    masterSeed: 4301,
    rulesets: [ruleset],
    formations: [
      'F01',
      { id: 'W2', name: 'two archers', composition: { INFANTRY: 0, ARCHER: 2, CAVALRY: 0 } },
    ],
    strategyProfiles: [{ id: 'BAL', strategyId: 'BALANCED' }],
    matrix: {
      kind: 'EXPLICIT',
      cases: [
        { id: 'c0', seat0: side('F01', 'BAL'), seat1: side('W2', 'BAL'), firstSeat: 0, replicates },
        { id: 'c1', seat0: side('W2', 'BAL'), seat1: side('F01', 'BAL'), firstSeat: 1, replicates },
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
function run(c: unknown) {
  const { exp, manifest } = manifestOf(c);
  const ctx = batchContext(exp, manifest);
  const rules = exp.rulesets[0]?.rules;
  if (rules === undefined) throw new Error('rules');
  return { manifest, rules, outs: manifest.cases.map((x) => runManifestCase(ctx, x.index)) };
}

const v13 = run(cfg({ id: 'v1.3' }, 4));
const a3 = run(
  cfg({ id: 'exp-lk-5', patches: [{ kind: 'LONE_KING', mode: 'COUNTDOWN', ownTurns: 5 }] }, 4),
);
const v12 = run(cfg({ id: 'v1.2-baseline' }, 2));

/** Everything that describes the GAME (ids, versions and the digest removed). */
const NON_GAME = new Set(['caseId', 'matchId', 'versions', 'digest']);
const game = (r: MatchSimulationResult) =>
  Object.fromEntries(Object.entries(r).filter(([k]) => !NON_GAME.has(k)));

describe('Phase 1E v1.3 in the simulator', { timeout: 300_000 }, () => {
  it('v1.3 and exp-lk-5 play identical games (same seeds → same moves, results, analytics)', () => {
    expect(v13.outs).toHaveLength(8);
    v13.outs.forEach((o, i) => {
      expect(game(o.result)).toEqual(game((a3.outs[i] as (typeof a3.outs)[number]).result));
    });
  });

  it('0 failures / invalid actions / budget violations; every state validated; legal lone-king endings', () => {
    for (const o of [...v13.outs, ...v12.outs]) {
      expect(o.result.status).toBe('COMPLETED');
      expect(o.result.budget[0].violations + o.result.budget[1].violations).toBe(0);
    }
    const reasons = v13.outs.map((o) => o.result.result?.reason);
    expect(reasons.some((r) => r === 'LONE_KING_TIMEOUT')).toBe(true);
    expect(v12.outs.every((o) => o.result.result?.reason !== 'LONE_KING_TIMEOUT')).toBe(true);
    for (const run_ of [v13, v12])
      run_.outs.forEach((o, i) => {
        const c = run_.manifest.cases[i];
        if (c === undefined) throw new Error('case');
        const v = validateSimulationResult(JSON.parse(JSON.stringify(o.result)), {
          case: c,
          manifest: run_.manifest,
          rules: run_.rules,
        });
        expect(v.ok ? '' : v.issues.join('\n')).toBe('');
      });
  });

  it('results and manifests record the ruleset id and content hash; the versions never share an identity', () => {
    for (const o of v13.outs) {
      expect(o.result.versions.rulesetId).toBe('v1.3');
      expect(o.result.versions.rulesetHash).toBe(rulesetContentHash(V1_3));
    }
    for (const o of v12.outs)
      expect(o.result.versions.rulesetHash).toBe(rulesetContentHash(V1_2_BASELINE));
    expect(v13.manifest.rulesets).toEqual([{ id: 'v1.3', hash: rulesetContentHash(V1_3) }]);
    expect(v13.manifest.manifestHash).not.toBe(v12.manifest.manifestHash);
    expect(v13.manifest.manifestHash).not.toBe(a3.manifest.manifestHash);
  });

  it('replays reproduce under their own ruleset only (v1.2 and v1.3 are never mixed)', () => {
    for (const [run_, other] of [
      [v13, V1_2_BASELINE],
      [v12, V1_3],
    ] as const)
      for (const o of run_.outs) {
        if (o.replay === null) throw new Error('replay');
        const rp = replayGame(o.replay, run_.rules);
        expect(rp.ok).toBe(true);
        if (rp.ok && rp.state.kind === 'FINISHED') {
          expect(rp.state.battle.result).toEqual(o.result.result);
          expect(validateMatchState(rp.state, run_.rules)).toEqual([]);
          // PlayerView exposes the countdown under v1.3 only
          const view = projectPlayerState(rp.state, run_.rules, 0);
          const hasLk = view.phase === 'FINISHED' && 'loneKing' in view;
          expect(hasLk).toBe(run_ === v13);
        }
        const wrong = replayGame(o.replay, other);
        expect(wrong.ok).toBe(false);
        if (!wrong.ok) expect(wrong.error.message).toMatch(/ruleset/);
      }
    // an exp-lk-5 replay is not a v1.3 replay either (different ruleset id)
    const a3Replay = a3.outs[0]?.replay;
    if (a3Replay === null || a3Replay === undefined) throw new Error('replay');
    expect(replayGame(a3Replay, V1_3).ok).toBe(false);
  });
});

/**
 * Phase 1D.3b simulator integration of the experimental lone-king rules:
 * real headless matches (BALANCED vs RANDOM, which loses units quickly),
 * endgame diagnostics, result validation (incl. tampering), replay
 * reproduction, the initial King-only formation, and the on/off
 * non-interference of the endgame block.
 */
import { describe, expect, it } from 'vitest';
import { replayGame } from '../../src/game/replay/replay';
import { batchContext, matchConfigForCase, runManifestCase } from '../../src/game/simulator/batch';
import {
  computeResultDigest,
  runHeadlessMatch,
  type MatchSimulationResult,
} from '../../src/game/simulator/match-runner';
import { validateSimulationResult } from '../../src/game/simulator/result-validation';
import { manifestOf, quickConfig } from './helpers';

const side = (formation: string, strategyProfile: string) => ({ formation, strategyProfile });
const cfg = (rulesetPatches: unknown[] | null, endgame = true, k0 = false) =>
  quickConfig({
    experimentId: 'lk-sim',
    rulesets: [
      rulesetPatches === null
        ? { id: 'v1.2-baseline' }
        : { id: 'exp-lk-test', patches: rulesetPatches },
    ],
    // the weak side brings one archer only, so it is often reduced to a lone king
    formations: [
      'F03',
      k0
        ? { id: 'K0', name: 'King only', composition: { INFANTRY: 0, ARCHER: 0, CAVALRY: 0 } }
        : { id: 'W1', name: 'One archer', composition: { INFANTRY: 0, ARCHER: 1, CAVALRY: 0 } },
    ],
    strategyProfiles: [
      { id: 'BAL', strategyId: 'BALANCED' },
      { id: 'RND', strategyId: 'RANDOM' },
    ],
    matrix: {
      kind: 'EXPLICIT',
      cases: [
        {
          id: 'c0',
          seat0: side('F03', 'BAL'),
          seat1: side(k0 ? 'K0' : 'W1', 'RND'),
          firstSeat: 0,
          replicates: 3,
        },
        {
          id: 'c1',
          seat0: side(k0 ? 'K0' : 'W1', 'RND'),
          seat1: side('F03', 'BAL'),
          firstSeat: 1,
          replicates: 3,
        },
      ],
    },
    replication: { matchesPerCell: 1 },
    execution: {
      workers: 1,
      replayPolicy: { mode: 'ALL' },
      ...(endgame ? { endgameDiagnostics: true } : {}),
    },
  });

function run(c: unknown) {
  const { exp, manifest } = manifestOf(c);
  const ctx = batchContext(exp, manifest);
  const outs = manifest.cases.map((x) => runManifestCase(ctx, x.index));
  return { exp, manifest, ctx, outs, results: outs.map((o) => o.result) };
}

const ARMY = run(cfg([{ kind: 'LONE_KING', mode: 'ARMY_ELIMINATED' }]));
const CD3 = run(cfg([{ kind: 'LONE_KING', mode: 'COUNTDOWN', ownTurns: 3 }]));
const rulesOf = (r: {
  exp: { rulesets: readonly { rules: import('../../src/game/config/ruleset').Ruleset }[] };
}) => {
  const rules = r.exp.rulesets[0]?.rules;
  if (rules === undefined) throw new Error('rules');
  return { rules };
};
const reasons = (rs: readonly MatchSimulationResult[]) =>
  rs.map((r) => r.result?.reason ?? r.status);

describe('1D.3b lone king in the simulator', { timeout: 300_000 }, () => {
  it('matches complete under both modes; lone-king wins occur and carry consistent endgame data', () => {
    for (const r of [...ARMY.results, ...CD3.results]) expect(r.status).toBe('COMPLETED');
    const all = [...ARMY.results, ...CD3.results];
    const lk = all.filter(
      (r) => r.result?.reason === 'ARMY_ELIMINATED' || r.result?.reason === 'LONE_KING_TIMEOUT',
    );
    expect(lk.length).toBeGreaterThan(0);
    for (const r of lk) {
      const loser = r.result?.kind === 'WIN' ? 1 - r.result.winner : -1;
      const e = r.endgame?.seats[loser];
      expect(e?.loneAtTurn).not.toBeNull();
    }
    expect(ARMY.results.every((r) => r.result?.reason !== 'LONE_KING_TIMEOUT')).toBe(true);
    expect(CD3.results.every((r) => r.result?.reason !== 'ARMY_ELIMINATED')).toBe(true);
    // ARMY_ELIMINATED ends the game on the turn the army fell
    for (const r of ARMY.results.filter((x) => x.result?.reason === 'ARMY_ELIMINATED')) {
      const loser = r.result?.kind === 'WIN' ? 1 - r.result.winner : 0;
      expect(r.endgame?.seats[loser]?.loneTurns).toBe(0);
    }
    // a COUNTDOWN timeout comes 1..6 player turns after the army fell (3 own turns)
    for (const r of CD3.results.filter((x) => x.result?.reason === 'LONE_KING_TIMEOUT')) {
      const loser = r.result?.kind === 'WIN' ? 1 - r.result.winner : 0;
      const t = r.endgame?.seats[loser]?.loneTurns ?? -1;
      expect(t).toBeGreaterThanOrEqual(5);
      expect(t).toBeLessThanOrEqual(6);
    }
  });

  it('every result validates (JSON round trip); a tampered endgame block is rejected', () => {
    for (const run_ of [ARMY, CD3])
      run_.results.forEach((r, i) => {
        const c = run_.manifest.cases[i];
        if (c === undefined) throw new Error('case');
        const v = validateSimulationResult(JSON.parse(JSON.stringify(r)), {
          case: c,
          manifest: run_.manifest,
          ...rulesOf(run_),
        });
        expect(v.ok ? '' : v.issues.join('\n')).toBe('');
      });
    const r = JSON.parse(JSON.stringify(ARMY.results[0])) as Record<string, unknown>;
    const seats = (r['endgame'] as { seats: Record<string, unknown>[] }).seats;
    (seats[0] as Record<string, unknown>)['loneTurns'] = 99;
    (seats[0] as Record<string, unknown>)['loneAtTurn'] = 1;
    const redigested = { ...r, digest: computeResultDigest(r as unknown as MatchSimulationResult) };
    const c0 = ARMY.manifest.cases[0];
    if (c0 === undefined) throw new Error('case');
    const v = validateSimulationResult(redigested, {
      case: c0,
      manifest: ARMY.manifest,
      ...rulesOf(ARMY),
    });
    expect(v.ok ? '' : v.issues.join('\n')).toMatch(/endgame\.seats\[0\]/);
  });

  it('replays reproduce every lone-king match exactly', () => {
    for (const run_ of [ARMY, CD3])
      run_.outs.forEach((o, i) => {
        const c = run_.manifest.cases[i];
        if (c === undefined || o.replay === null) throw new Error('replay');
        const rules = run_.exp.rulesets[0]?.rules;
        if (rules === undefined) throw new Error('rules');
        const rp = replayGame(o.replay, rules);
        expect(rp.ok).toBe(true);
        if (rp.ok && rp.state.kind === 'FINISHED')
          expect(rp.state.battle.result).toEqual(o.result.result);
      });
  });

  it('the endgame block is read-only: off / on differ only by the block', () => {
    const off = run(cfg([{ kind: 'LONE_KING', mode: 'ARMY_ELIMINATED' }], false));
    off.results.forEach((r, i) => {
      const on = ARMY.results[i] as MatchSimulationResult;
      expect('endgame' in r).toBe(false);
      const body: Record<string, unknown> = { ...on };
      delete body['endgame'];
      expect(computeResultDigest(body as unknown as MatchSimulationResult)).toBe(r.digest);
    });
  });

  it('baseline: lone kings are observed by the endgame block but never decide the game', () => {
    const base = run(cfg(null));
    expect(
      reasons(base.results).some((x) => x === 'ARMY_ELIMINATED' || x === 'LONE_KING_TIMEOUT'),
    ).toBe(false);
    expect(base.results.every((r) => r.endgame !== undefined)).toBe(true);
  });

  it('initial King-only (K0) armies are legal, exempt, and never lose by the lone-king rule', () => {
    const k0 = run(cfg([{ kind: 'LONE_KING', mode: 'COUNTDOWN', ownTurns: 3 }], true, true));
    for (const [i, r] of k0.results.entries()) {
      expect(r.status).toBe('COMPLETED');
      const c = k0.manifest.cases[i];
      const k0Seat = c?.seats[0].formation === 'K0' ? 0 : 1;
      expect(r.endgame?.seats[k0Seat]).toMatchObject({ armyAtStart: 0, loneAtTurn: null });
      if (r.result?.kind === 'WIN' && r.result.winner !== k0Seat)
        expect(r.result.reason).not.toBe('LONE_KING_TIMEOUT');
    }
  });

  it('headless runs are deterministic under the experimental rules', () => {
    const c = ARMY.manifest.cases[2];
    if (c === undefined) throw new Error('case');
    const rules = ARMY.exp.rulesets[0]?.rules;
    if (rules === undefined) throw new Error('rules');
    const again = runHeadlessMatch(matchConfigForCase(ARMY.ctx, c, false), rules).result;
    expect(again.digest).toBe(ARMY.results[2]?.digest);
  });
});

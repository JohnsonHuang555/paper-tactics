/** Phase 1D.2 §39 C / F / H: headless runner lifecycle, failure classification, replay, privacy. */
import { describe, expect, it, vi } from 'vitest';
import { replayGame } from '../../src/game/replay/replay';
import { batchContext, matchConfigForCase, runManifestCase } from '../../src/game/simulator/batch';
import {
  hostFailureResult,
  runHeadlessMatch,
  type SimulationMatchConfig,
} from '../../src/game/simulator/match-runner';
import { chooseAgentAction } from '../../src/game/ai/strategy';
import type { Ruleset } from '../../src/game/config/ruleset';
import { manifestOf, quickConfig } from './helpers';

vi.mock('../../src/game/ai/strategy', async (orig) => {
  const m = await orig<typeof import('../../src/game/ai/strategy')>();
  return { ...m, chooseAgentAction: vi.fn(m.chooseAgentAction) };
});

function setup(over: Record<string, unknown> = {}) {
  const { exp, manifest } = manifestOf(quickConfig(over));
  const ctx = batchContext(exp, manifest);
  const rules = (i: number): Ruleset => {
    const c = manifest.cases[i];
    const r = exp.rulesets.find((x) => x.id === c?.rulesetId);
    if (r === undefined) throw new Error('ruleset');
    return r.rules;
  };
  const cfg = (i: number, record = false): SimulationMatchConfig => {
    const c = manifest.cases[i];
    if (c === undefined) throw new Error('case');
    return matchConfigForCase(ctx, c, record);
  };
  return { exp, manifest, ctx, rules, cfg };
}

describe('§39 C full lifecycle', { timeout: 120_000 }, () => {
  it('CREATE → DEPLOYMENT → REVEAL (formation verified) → BATTLE → FINISHED with a formal result', () => {
    const { cfg, rules } = setup();
    const out = runHeadlessMatch(cfg(5), rules(5));
    const r = out.result;
    expect(r.status).toBe('COMPLETED');
    expect(r.failure).toBeNull();
    expect(r.result?.reason).toMatch(
      /^(KING_KILLED|BASE_CAPTURED|DRAW_NO_PROGRESS|DRAW_TURN_LIMIT)$/,
    );
    expect(r.deploymentDecisions).toBeGreaterThan(0);
    expect(r.systemCommands).toBe(1);
    expect(r.formation?.every((f) => f.verified)).toBe(true);
    expect(r.firstSeat).toBe(cfg(5).expectedFirstSeat);
    const t = r.report?.totals;
    if (t === undefined) throw new Error('report');
    expect(t.apGranted).toBe(t.apSpent + t.apForfeited + t.apUnusedAtFinish);
    expect(r.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(runHeadlessMatch(cfg(5), rules(5)).result.digest).toBe(r.digest); // deterministic
  });

  it('a normal draw (turn limit of the experimental ruleset) is COMPLETED with DRAW_TURN_LIMIT', () => {
    const { manifest, ctx } = setup();
    const outs = manifest.cases.map((c) => runManifestCase(ctx, c.index).result);
    expect(outs.every((o) => o.status === 'COMPLETED')).toBe(true);
    const draws = outs.filter((o) => o.result?.reason === 'DRAW_TURN_LIMIT');
    expect(draws.length).toBeGreaterThan(0);
    for (const d of draws) expect(d.playerTurns).toBe(6);
  });

  it('an immediate win ends the match (king HP 1): COMPLETED with a WIN, immediate-win checks recorded', () => {
    const { cfg, rules } = setup({
      rulesets: [{ id: 'exp-king-1', patches: [{ kind: 'KING_HP', value: 1 }] }],
      strategyProfiles: [{ id: 'R', strategyId: 'BALANCED' }],
      formations: ['F03'],
      replication: { matchesPerCell: 4 },
    });
    const r = runHeadlessMatch(cfg(0), rules(0)).result;
    expect(r.status).toBe('COMPLETED');
    expect(r.result?.kind).toBe('WIN');
    expect(
      Math.max(r.budget[0].maxWork.immediateWinChecks, r.budget[1].maxWork.immediateWinChecks),
    ).toBeGreaterThan(0);
  });
});

describe('§39 C failures are classified, never counted as draws', { timeout: 120_000 }, () => {
  it('INVALID_ACTION: an action outside the legal list', () => {
    const { cfg, rules } = setup();
    let n = 0;
    const r = runHeadlessMatch(cfg(0), rules(0), {
      transformDecision: (seat, d) => {
        n += 1;
        if (n === 20 && d.ok)
          return { ...d, action: { type: 'END_TURN', seat: seat === 0 ? 1 : 0 } };
        return d;
      },
    }).result;
    expect(r.status).toBe('INVALID_ACTION');
    expect(r.result).toBeNull();
    expect(r.failure?.reason).toMatch(/outside its legal list/);
    expect(r.failure?.lastAcceptedStateVersion).toBeGreaterThan(0);
    expect(r.failure?.lastAction).toEqual(expect.objectContaining({ type: 'END_TURN' }));
  });

  it('AGENT_FAILURE: the agent refuses (illegal formation for this ruleset → no fallback)', () => {
    const { cfg, rules } = setup();
    const base = cfg(0);
    const bad = {
      ...base.seats[0],
      strategyConfig: {
        ...base.seats[0].strategyConfig,
        deployment: {
          mode: 'FIXED_COMPOSITION' as const,
          composition: { INFANTRY: 4, ARCHER: 4, CAVALRY: 4 },
        },
      },
    };
    const r = runHeadlessMatch({ ...base, seats: [bad, base.seats[1]] }, rules(0)).result;
    expect(r.status).toBe('AGENT_FAILURE');
    expect(r.result).toBeNull();
  });

  it('AGENT_FAILURE: a surrender when the experiment does not allow it', () => {
    const { cfg, rules } = setup();
    const r = runHeadlessMatch(cfg(0), rules(0), {
      transformDecision: (seat, d) =>
        d.ok && d.action.type === 'END_TURN' ? { ...d, action: { type: 'SURRENDER', seat } } : d,
    }).result;
    expect(['AGENT_FAILURE', 'INVALID_ACTION']).toContain(r.status);
    expect(r.result).toBeNull();
  });

  it.each([
    ['total decisions', { maxTotalDecisions: 15 }, /more than 15 decisions/],
    ['deployment decisions', { maxDeploymentDecisions: 2 }, /more than 2 deployment decisions/],
    ['system commands', { maxSystemCommands: 0 }, /more than 0 system commands/],
  ])('SAFETY_CAP_EXCEEDED: %s', (_n, limit, re) => {
    const { cfg, rules } = setup();
    const c = cfg(0);
    const r = runHeadlessMatch(
      { ...c, safetyLimits: { ...c.safetyLimits, ...limit } },
      rules(0),
    ).result;
    expect(r.status).toBe('SAFETY_CAP_EXCEEDED');
    expect(r.failure?.reason).toMatch(re);
    expect(r.result).toBeNull();
  });

  it('BUDGET_VIOLATION when a decision reports work above its configured budget', () => {
    const { cfg, rules } = setup();
    let n = 0;
    const r = runHeadlessMatch(cfg(0), rules(0), {
      transformDecision: (_s, d) => {
        n += 1;
        if (n !== 12 || !d.ok || d.diagnostics?.work === undefined) return d;
        return {
          ...d,
          diagnostics: {
            ...d.diagnostics,
            work: { ...d.diagnostics.work, generatedCandidateCount: 1e9 },
          },
        };
      },
    }).result;
    expect(r.status).toBe('BUDGET_VIOLATION');
    expect(r.budget[0].violations + r.budget[1].violations).toBe(1);
    expect(r.result).toBeNull();
  });

  it('EXPERIMENT_CONFIGURATION_MISMATCH: wrong expected formation or wrong expected first seat', () => {
    const { cfg, rules } = setup();
    const base = cfg(4);
    const wrongForm = {
      ...base,
      seats: [
        { ...base.seats[0], expectedComposition: { INFANTRY: 1, ARCHER: 1, CAVALRY: 1 } },
        base.seats[1],
      ] as const,
    };
    expect(runHeadlessMatch(wrongForm, rules(4)).result.status).toBe(
      'EXPERIMENT_CONFIGURATION_MISMATCH',
    );
    const wrongFirst = {
      ...base,
      expectedFirstSeat: base.expectedFirstSeat === 0 ? (1 as const) : (0 as const),
    };
    const r = runHeadlessMatch(wrongFirst, rules(4)).result;
    expect(r.status).toBe('EXPERIMENT_CONFIGURATION_MISMATCH');
    expect(r.failure?.reason).toMatch(/first seat/);
  });

  it('host failure results (worker death) are failures with reproduction identity', () => {
    const r = hostFailureResult(
      { caseId: 'c', matchId: 'm', rulesetId: 'v1.2-baseline', rulesetHash: 'h' },
      'WORKER_FAILURE',
      'died',
    );
    expect(r).toMatchObject({ status: 'WORKER_FAILURE', result: null, caseId: 'c', report: null });
  });
});

describe('§39 F replay recording', { timeout: 120_000 }, () => {
  it('recording never changes the result; the replay re-executes to the same final state', () => {
    const { cfg, rules } = setup();
    const plain = runHeadlessMatch(cfg(7), rules(7));
    const rec = runHeadlessMatch(cfg(7, true), rules(7));
    expect(rec.result.digest).toBe(plain.result.digest);
    expect(rec.replay).not.toBeNull();
    expect(rec.replayError).toBeNull();
    if (rec.replay === null) throw new Error('replay');
    const again = replayGame(rec.replay, rules(7));
    expect(again.ok).toBe(true);
  });

  it('the replay entry limit produces a replay error, not a game failure', () => {
    const { cfg, rules } = setup();
    const c = cfg(7, true);
    const r = runHeadlessMatch(
      { ...c, safetyLimits: { ...c.safetyLimits, maxReplayEntries: 10 } },
      rules(7),
    );
    expect(r.result.status).toBe('COMPLETED');
    expect(r.replay).toBeNull();
    expect(r.replayError).toMatch(/REPLAY_LIMIT_EXCEEDED/);
  });

  it('DETAILED diagnostics keep the same game (decisions never depend on diagnostics), within the record cap', () => {
    const { cfg, rules } = setup();
    const a = runHeadlessMatch(cfg(2), rules(2)).result;
    const b = runHeadlessMatch({ ...cfg(2), diagnostics: 'DETAILED' }, rules(2)).result;
    expect(b.detailedDecisions?.length).toBe(a.decisions[0] + a.decisions[1]);
    expect({ ...b, detailedDecisions: null, digest: '' }).toEqual({ ...a, digest: '' });
    const capped = runHeadlessMatch(
      {
        ...cfg(2),
        diagnostics: 'DETAILED',
        safetyLimits: { ...cfg(2).safetyLimits, maxDiagnosticRecords: 5 },
      },
      rules(2),
    ).result;
    expect(capped.status).toBe('SAFETY_CAP_EXCEEDED');
  });
});

describe(
  '§39 H privacy: agents only ever receive their own AgentContext',
  { timeout: 120_000 },
  () => {
    it('chooseAgentAction gets {context, rules, randomState, config} — never the authoritative state', () => {
      const { cfg, rules } = setup();
      const spy = vi.mocked(chooseAgentAction);
      spy.mockClear();
      runHeadlessMatch(cfg(1), rules(1));
      expect(spy.mock.calls.length).toBeGreaterThan(10);
      for (const [input] of spy.mock.calls.slice(0, 40)) {
        expect(Object.keys(input).sort()).toEqual(['config', 'context', 'randomState', 'rules']);
        const ctx = input.context as unknown as Record<string, unknown>;
        expect(Object.keys(ctx).sort()).toEqual(['legalActions', 'observation', 'seat']);
        const text = JSON.stringify(ctx);
        expect(text).not.toMatch(/"seed"|"rng|"deck"/);
      }
    });
  },
);

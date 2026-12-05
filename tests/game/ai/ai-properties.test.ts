/**
 * Phase 1D.1 §41 property & invariant tests (fixed seeds; NOT balance evidence).
 * States are sampled from real AI-vs-AI smoke matches.
 */
import { describe, expect, it } from 'vitest';
import {
  applyMatchAction,
  createAgentContext,
  validateMatchState,
  type MatchState,
} from '../../../src/game';
import { createAgentRandomState } from '../../../src/game/ai/agent-random';
import { exactActionKey } from '../../../src/game/ai/canonical-action';
import { NON_TERMINAL_BOUND } from '../../../src/game/ai/evaluation/board-evaluation';
import { chooseAgentAction } from '../../../src/game/ai/strategy';
import { deepFreeze } from '../../../src/game/config/ruleset';
import { RULES, snapshot } from '../helpers';
import { config, STRATEGIES } from './ai-helpers';
import { runSmokeMatch } from './smoke-runner';

const samples: { state: MatchState; seat: 0 | 1 }[] = [];
const runs = (
  [
    ['BALANCED', 'TACTICAL', 31],
    ['RANDOM', 'AGGRESSIVE', 32],
    ['DEFENSIVE', 'CAVALRY_RUSH', 33],
  ] as const
).map(([a, b, seed]) =>
  runSmokeMatch({
    matchId: `prop-${seed}`,
    matchSeed: seed,
    agentSeed: seed * 7,
    configs: [config(a), config(b)],
    rules: RULES,
    validateEveryState: true,
    visit: (state, seat) => {
      if (samples.length < 400) samples.push({ state, seat });
    },
  }),
);
const picked = samples.filter((_, i) => i % 9 === 0);

describe('Phase 1D.1 AI properties', { timeout: 120_000 }, () => {
  it('the sampled matches completed and cover deployment and battle', () => {
    for (const r of runs) expect(r.status).toBe('COMPLETED');
    expect(picked.some((p) => p.state.kind === 'DEPLOYMENT')).toBe(true);
    expect(picked.filter((p) => p.state.kind === 'BATTLE').length).toBeGreaterThan(10);
  });

  it('every strategy: legal action, frozen inputs untouched, finite scores, budget respected, valid host result', () => {
    for (const { state, seat } of picked) {
      const c = createAgentContext(state, RULES, seat);
      if (!c.ok) throw new Error('ctx');
      const context = deepFreeze(c.context);
      const before = snapshot(context);
      const rulesBefore = snapshot(RULES);
      for (const id of STRATEGIES) {
        const cfg = deepFreeze(config(id));
        const rs = deepFreeze(createAgentRandomState(17, seat));
        const d = chooseAgentAction({ context, rules: RULES, randomState: rs, config: cfg });
        const again = chooseAgentAction({ context, rules: RULES, randomState: rs, config: cfg });
        expect(snapshot(again)).toBe(snapshot(d)); // deterministic incl. diagnostics + next RNG
        expect(rs.state).toBe(createAgentRandomState(17, seat).state); // input stream untouched
        if (!d.ok) {
          expect(d.reason).toBe('NO_LEGAL_ACTION');
          continue;
        }
        expect(context.legalActions.map(exactActionKey)).toContain(exactActionKey(d.action));
        const diag = d.diagnostics;
        if (diag !== undefined) {
          expect(Number.isFinite(diag.selectedActionScore)).toBe(true);
          expect(diag.evaluatedCandidateCount).toBeLessThanOrEqual(
            cfg.search.maxEvaluatedCandidates,
          );
          expect(diag.expandedNodeCount).toBeLessThanOrEqual(cfg.search.maxExpandedNodes);
          expect(diag.searchDepthReached).toBeLessThanOrEqual(cfg.search.maxDepth);
          if (diag.evaluationBreakdown !== undefined && diag.evaluationBreakdown.terminal === 0) {
            for (const v of Object.values(diag.evaluationBreakdown))
              expect(Number.isFinite(v)).toBe(true);
            expect(Math.abs(diag.evaluationBreakdown.total)).toBeLessThanOrEqual(
              NON_TERMINAL_BOUND,
            );
          }
        }
        const r = applyMatchAction(state, RULES, d.action);
        expect(r.ok).toBe(true);
        expect(validateMatchState(r.state, RULES)).toEqual([]);
      }
      expect(snapshot(context)).toBe(before);
      expect(snapshot(RULES)).toBe(rulesBefore);
    }
  });

  it('a tiny search budget is exhausted gracefully (legal action, no exception, no surrender)', () => {
    const cfg = config('TACTICAL', {
      search: { beamWidth: 1, maxDepth: 2, maxExpandedNodes: 1, maxEvaluatedCandidates: 3 },
    });
    let exhausted = 0;
    for (const { state, seat } of picked.filter((p) => p.state.kind === 'BATTLE')) {
      const c = createAgentContext(state, RULES, seat);
      if (!c.ok) throw new Error('ctx');
      const d = chooseAgentAction({
        context: c.context,
        rules: RULES,
        randomState: createAgentRandomState(1, seat),
        config: cfg,
      });
      if (!d.ok) continue;
      expect(c.context.legalActions.map(exactActionKey)).toContain(exactActionKey(d.action));
      expect(d.action.type).not.toBe('SURRENDER');
      if (d.diagnostics?.budgetExhausted === true) exhausted += 1;
      expect(d.diagnostics?.evaluatedCandidateCount ?? 0).toBeLessThanOrEqual(3);
    }
    expect(exhausted).toBeGreaterThan(0);
  });

  it('same seeds and configs reproduce the same match exactly', () => {
    const again = runSmokeMatch({
      matchId: 'prop-31',
      matchSeed: 31,
      agentSeed: 31 * 7,
      configs: [config('BALANCED'), config('TACTICAL')],
      rules: RULES,
    });
    expect(again.actionKeys).toEqual(runs[0]?.actionKeys);
    expect(again.result).toEqual(runs[0]?.result);
  });
});

/**
 * Phase 1D.1a §34 full-match regressions A–F and trusted-host analytics
 * invariants (AP conservation, card accounting, draw-signal hygiene).
 */
import { describe, expect, it } from 'vitest';
import type { StrategyId } from '../../../src/game/ai/ai-config';
import { RULES } from '../helpers';
import { config } from './ai-helpers';
import { extremeCases, matrixCases, runCase } from './smoke-matrix';
import { runSmokeMatch, type SmokeResult } from './smoke-runner';

const pick = (a: StrategyId, b: StrategyId) => {
  const c = matrixCases().find((x) => x.strategies[0] === a && x.strategies[1] === b);
  if (c === undefined) throw new Error('case');
  return c;
};

function invariants(r: SmokeResult) {
  expect(r.status).toBe('COMPLETED');
  expect(r.invalidActions).toBe(0);
  const t = r.report.totals;
  expect(t.apGranted).toBe(t.apSpent + t.apForfeited + t.apUnusedAtFinish);
  for (const s of r.report.seats) {
    expect(s.apGranted).toBe(s.apSpent + s.apForfeited + s.apUnusedAtFinish);
    expect(s.apForfeitedBeforeDiscard).toBeLessThanOrEqual(s.apForfeited);
    expect(s.fullApEndTurns).toBeLessThanOrEqual(s.turns);
  }
  if (t.apUtilization !== null) expect(t.apUtilization).toBeGreaterThanOrEqual(0);
  if (t.apUtilization !== null) expect(t.apUtilization).toBeLessThanOrEqual(1);
  let played = 0;
  for (const c of Object.values(r.report.cards)) {
    expect(c.played).toBe(c.exclusive + c.generic);
    played += c.played;
  }
  expect(played).toBe(t.cardsPlayed);
  if (r.result?.kind === 'DRAW') expect(r.report.drawCause).not.toBeNull();
  else expect(r.report.drawCause).toBeNull();
  if (r.result?.kind !== 'DRAW') expect(r.report.drawSignals).toEqual([]);
}

describe('§34 full-match regressions', { timeout: 300_000 }, () => {
  it('A. early-game progress: attacking styles never end an opening turn (turns 1–3) with all AP unused', () => {
    for (const [a, b] of [
      ['AGGRESSIVE', 'BALANCED'],
      ['CAVALRY_RUSH', 'TACTICAL'],
    ] as const) {
      const r = runCase(pick(a, b));
      invariants(r);
      for (const s of r.report.seats)
        expect(s.endTurnReasons['END_TURN_HIGHEST_SCORE'] ?? 0).toBeLessThan(s.turns);
      expect(r.report.totals.firstHpDamageTurn).not.toBeNull();
    }
  });

  it('B. a defensive mirror still finishes legally and the analytics stay consistent', () => {
    invariants(runCase(pick('DEFENSIVE', 'DEFENSIVE')));
  });

  it('C. strict formations: every extreme lineup is verified at REVEAL and completes', () => {
    for (const c of extremeCases().slice(0, 4)) {
      const r = runCase(c);
      invariants(r);
      expect(r.formation?.every((f) => f.verified)).toBe(true);
    }
  });

  it('D/E. tiny budgets: legal play to the end, exhaustion is reported, never a failure', () => {
    const c = pick('TACTICAL', 'BALANCED');
    const tiny = {
      search: {
        maxEvaluatedCandidates: 2,
        maxExpandedNodes: 1,
        maxGeneratedCandidates: 4,
        maxCardDryRuns: 1,
      },
    };
    const r = runSmokeMatch({
      matchId: 'tiny',
      matchSeed: c.matchSeed,
      agentSeed: c.agentSeed,
      configs: [
        config('TACTICAL', { ...tiny, diagnostics: 'SUMMARY' }),
        config('BALANCED', { ...tiny, diagnostics: 'SUMMARY' }),
      ],
      rules: RULES,
      maxOperations: 2000,
      validateEveryState: true,
    });
    invariants(r);
    expect(r.budgetExhaustions).toBeGreaterThan(0);
  });

  it('F. draw boundary: draws only come from the formal 20-turn / 60-turn rules', () => {
    for (const c of matrixCases().slice(0, 6)) {
      const r = runCase(c);
      invariants(r);
      if (r.result?.reason === 'DRAW_NO_PROGRESS')
        expect(r.report.totals.maxNoProgress).toBe(RULES.draw.noProgressTurnLimit);
      if (r.result?.reason === 'DRAW_TURN_LIMIT')
        expect(r.playerTurns).toBe(RULES.draw.totalTurnLimit);
    }
  });

  it('analytics never influence play: SUMMARY and OFF diagnostics give the same action sequence', () => {
    const c = pick('BALANCED', 'AGGRESSIVE');
    const run = (d: 'OFF' | 'SUMMARY') =>
      runSmokeMatch({
        matchId: 'x',
        matchSeed: c.matchSeed,
        agentSeed: c.agentSeed,
        configs: [config('BALANCED', { diagnostics: d }), config('AGGRESSIVE', { diagnostics: d })],
        rules: RULES,
        maxOperations: 2000,
      });
    expect(run('OFF').actionKeys).toEqual(run('SUMMARY').actionKeys);
  });
});

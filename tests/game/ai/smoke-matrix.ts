/** Phase 1D.1 smoke-match matrix (TEST-ONLY; engineering smoke, NOT balance evidence). */
import type { StrategyId } from '../../../src/game/ai/ai-config';
import { deriveFirstSeat } from '../../../src/game/random/prng';
import { RULES } from '../helpers';
import { config, STRATEGIES } from './ai-helpers';
import { runSmokeMatch, type SmokeResult } from './smoke-runner';

export interface SmokeCase {
  readonly name: string;
  readonly strategies: readonly [StrategyId, StrategyId];
  readonly lineups: readonly [Record<string, unknown>, Record<string, unknown>];
  readonly matchSeed: number;
  readonly agentSeed: number;
  readonly group?: 'MATRIX' | 'EXTREME';
}

/** Seed bases of a manifest. IN_SAMPLE = the PR #5 96-match smoke (unchanged). */
export interface SeedPlan {
  readonly matrixBase: number;
  readonly extremeSeat0Base: number;
  readonly extremeSeat1Base: number;
  readonly extremeAgentBase0: number;
  readonly extremeAgentBase1: number;
}
export const IN_SAMPLE: SeedPlan = {
  matrixBase: 1000,
  extremeSeat0Base: 5000,
  extremeSeat1Base: 6000,
  extremeAgentBase0: 77,
  extremeAgentBase1: 99,
};
/**
 * Out-of-sample validation seeds (Phase 1D.1a §37), fixed BEFORE any
 * Experiment C result was seen; same pairing / lineup design, other seeds.
 */
export const OUT_OF_SAMPLE: SeedPlan = {
  matrixBase: 52_000,
  extremeSeat0Base: 71_000,
  extremeSeat1Base: 72_000,
  extremeAgentBase0: 3_001,
  extremeAgentBase1: 4_001,
};

const BALANCED_PRESET = { mode: 'FIXED_PRESET', presetId: 'BALANCED' } as const;

/** Two seeds per first seat value, deterministic. */
function seedsByFirstSeat(from: number): [number, number] {
  let a = from;
  while (deriveFirstSeat(a) !== 0) a += 1;
  let b = from;
  while (deriveFirstSeat(b) !== 1) b += 1;
  return [a, b];
}

/** 21 strategy pairings (mirrors included) × 4 = 84 matches: both seat orders × both first seats. */
export function matrixCases(plan: SeedPlan = IN_SAMPLE): SmokeCase[] {
  const out: SmokeCase[] = [];
  let k = 0;
  for (let i = 0; i < STRATEGIES.length; i += 1) {
    for (let j = i; j < STRATEGIES.length; j += 1) {
      const a = STRATEGIES[i] as StrategyId;
      const b = STRATEGIES[j] as StrategyId;
      const [s0, s1] = seedsByFirstSeat(plan.matrixBase + 37 * k);
      k += 1;
      for (const [x, y] of [
        [a, b],
        [b, a],
      ] as const) {
        for (const seed of [s0, s1]) {
          out.push({
            name: `${x} vs ${y} seed ${seed}`,
            strategies: [x, y],
            lineups: [BALANCED_PRESET, BALANCED_PRESET],
            matchSeed: seed,
            agentSeed: seed * 13 + 1,
            group: 'MATRIX',
          });
        }
      }
    }
  }
  return out;
}

export const EXTREME_LINEUPS: readonly [string, Record<string, number>][] = [
  ['king only', { INFANTRY: 0, ARCHER: 0, CAVALRY: 0 }],
  ['no cavalry', { INFANTRY: 4, ARCHER: 2, CAVALRY: 0 }],
  ['no archer', { INFANTRY: 2, ARCHER: 0, CAVALRY: 3 }],
  ['no infantry', { INFANTRY: 0, ARCHER: 2, CAVALRY: 3 }],
  ['archer-heavy', { INFANTRY: 0, ARCHER: 4, CAVALRY: 2 }],
  ['cavalry-heavy', { INFANTRY: 0, ARCHER: 1, CAVALRY: 4 }],
];

/** Each extreme lineup twice (both seats), strategies rotating through all six. */
export function extremeCases(plan: SeedPlan = IN_SAMPLE): SmokeCase[] {
  const out: SmokeCase[] = [];
  EXTREME_LINEUPS.forEach(([name, composition], i) => {
    const x = STRATEGIES[i % 6] as StrategyId;
    const y = STRATEGIES[(i + 3) % 6] as StrategyId;
    const fixed = { mode: 'FIXED_COMPOSITION', composition };
    out.push({
      name: `${name} (seat 0, ${x} vs ${y})`,
      strategies: [x, y],
      lineups: [fixed, BALANCED_PRESET],
      matchSeed: plan.extremeSeat0Base + i,
      agentSeed: plan.extremeAgentBase0 + i,
      group: 'EXTREME',
    });
    out.push({
      name: `${name} (seat 1, ${y} vs ${x})`,
      strategies: [y, x],
      lineups: [BALANCED_PRESET, fixed],
      matchSeed: plan.extremeSeat1Base + i,
      agentSeed: plan.extremeAgentBase1 + i,
      group: 'EXTREME',
    });
  });
  return out;
}

/** `extra` = experiment-wide config keys (e.g. `{evaluationModel: 'LEGACY_1D1'}` for Experiment B). */
export function runCase(c: SmokeCase, extra: Record<string, unknown> = {}): SmokeResult {
  return runSmokeMatch({
    extremeLineup: c.group === 'EXTREME',
    matchId: `smoke-${c.matchSeed}`,
    matchSeed: c.matchSeed,
    agentSeed: c.agentSeed,
    configs: [
      config(c.strategies[0], { ...extra, deployment: c.lineups[0], diagnostics: 'SUMMARY' }),
      config(c.strategies[1], { ...extra, deployment: c.lineups[1], diagnostics: 'SUMMARY' }),
    ],
    rules: RULES,
    maxOperations: 2000,
  });
}

export function summarize(results: readonly SmokeResult[]) {
  const done = results.filter((r) => r.status === 'COMPLETED');
  const reason = (x: string) => done.filter((r) => r.result?.reason === x).length;
  const mean = (f: (r: SmokeResult) => number) =>
    results.length === 0 ? 0 : results.reduce((s, r) => s + f(r), 0) / results.length;
  const cards: Record<string, number> = {};
  for (const r of results)
    for (const [k, v] of Object.entries(r.cardDefinitions)) cards[k] = (cards[k] ?? 0) + v;
  return {
    totalMatches: results.length,
    completedMatches: done.length,
    failures: results.length - done.length,
    invalidActions: results.reduce((s, r) => s + r.invalidActions, 0),
    unexpectedSurrenders: results.reduce((s, r) => s + r.unexpectedSurrenders, 0),
    safetyCapExceeded: results.filter((r) => r.safetyCapExceeded).length,
    kingKilled: reason('KING_KILLED'),
    baseCaptured: reason('BASE_CAPTURED'),
    drawNoProgress: reason('DRAW_NO_PROGRESS'),
    drawTurnLimit: reason('DRAW_TURN_LIMIT'),
    otherResults:
      done.length -
      reason('KING_KILLED') -
      reason('BASE_CAPTURED') -
      reason('DRAW_NO_PROGRESS') -
      reason('DRAW_TURN_LIMIT'),
    averagePlayerTurns: mean((r) => r.playerTurns),
    averageDecisions: mean((r) => r.decisions[0] + r.decisions[1]),
    averageSearchNodes: mean((r) => r.searchNodes),
    averageEvaluated: mean((r) => r.evaluated),
    budgetExhaustions: results.reduce((s, r) => s + r.budgetExhaustions, 0),
    budgetViolations: results.reduce((s, r) => s + r.budgetViolations, 0),
    workCheckedDecisions: results.reduce((s, r) => s + r.workCheckedDecisions, 0),
    maxGeneratedPerDecision: Math.max(0, ...results.map((r) => r.maxWork.generated)),
    maxDryRunsPerDecision: Math.max(0, ...results.map((r) => r.maxWork.dryRuns)),
    fallbacks: results.reduce((s, r) => s + r.fallbacks, 0),
    cardPlaysByDefinition: cards,
    conversions: results.reduce((s, r) => s + r.conversions, 0),
    discards: results.reduce((s, r) => s + r.discards, 0),
  };
}

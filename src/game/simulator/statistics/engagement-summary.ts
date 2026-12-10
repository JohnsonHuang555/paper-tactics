/**
 * Calibration statistics (Phase 1D.3a, AI_CALIBRATION_REPORT.md). Pure and
 * deterministic. Two parts:
 *
 * 1. `policyMetrics` — comparative metrics of ONE policy over a set of
 *    results (completed matches only; failures are counted, never in a rate).
 *    Every ratio states its unit in the field name / doc and is null for a
 *    zero denominator.
 * 2. `pairedComparison` — the SAME cases (identical seeds, seats, first seat,
 *    formations) played by two policies (common random numbers). The pairs
 *    are NOT independent samples of two policies: inference uses the paired
 *    structure — exact McNemar for the paired draw / not-draw outcome and a
 *    deterministic paired bootstrap (fixed seed, case-level resampling) for
 *    mean differences. Wilson intervals of the two marginal rates are NOT a
 *    confidence interval of their difference.
 */
import type { MatchSimulationResult } from '../match-runner';
import { mean, percentile, ratio } from './confidence-interval';

export interface PolicyMetrics {
  readonly attempted: number;
  readonly completed: number;
  readonly failed: number;
  readonly draws: number;
  readonly drawRate: number | null;
  /** DRAW_NO_PROGRESS / completed. */
  readonly noProgressDrawRate: number | null;
  readonly turnLimitDrawRate: number | null;
  readonly kingKills: number;
  readonly baseCaptures: number;
  readonly baseCaptureRate: number | null;
  /** Mean global player turn of the first HP damage, over completed matches WITH damage. */
  readonly firstHpDamageTurnMean: number | null;
  readonly matchesWithoutDamage: number;
  readonly averageTurns: number | null;
  readonly medianTurns: number | null;
  /** Σ HP damage / Σ AP spent (engagement diagnostics; both seats). */
  readonly hpDamagePerAp: number | null;
  /** Σ HP damage / Σ own turns. */
  readonly hpDamagePerTurn: number | null;
  /** Σ damage-producing own turns / Σ own turns. */
  readonly damageTurnRatio: number | null;
  /** Σ own turns with a legal basic attack but no attack / Σ own turns with a legal basic attack. */
  readonly legalAttackUnusedTurnRatio: number | null;
  /** Repeated public turn-start boards / turn starts (MatchAnalytics repetition). */
  readonly repetitionRate: number | null;
  /** Completed matches whose draw signals include REPETITIVE_BOARD / completed. */
  readonly repetitiveBoardDrawRate: number | null;
  readonly apUtilization: number | null;
  /** Σ exclusive plays / Σ exclusive opportunity decisions, all cards (decision × instance units). */
  readonly exclusiveUtilization: number | null;
  readonly arrowVolley: {
    readonly drawn: number;
    readonly exclusiveOpportunities: number;
    readonly exclusivePlays: number;
    readonly genericPlays: number;
    readonly converted: number;
    readonly hpDamage: number;
    readonly kills: number;
    readonly immediateWins: number;
  };
  /** BASIC_MOVEs creating an attack opportunity (heuristic) / BASIC_MOVEs. */
  readonly attackCreatingMoveRatio: number | null;
  readonly moveReversalRatio: number | null;
  readonly kingThreatTurnRatio: number | null;
  readonly budgetExhaustions: number;
  readonly budgetViolations: number;
  /** Completed matches lacking engagement diagnostics (then the engagement ratios exclude them). */
  readonly withoutEngagement: number;
}

const sumOf = <T>(xs: readonly T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);

export function policyMetrics(results: readonly MatchSimulationResult[]): PolicyMetrics {
  const done = results.filter((r) => r.status === 'COMPLETED' && r.report !== null);
  const failed = results.length - done.length;
  const draws = done.filter((r) => r.result?.kind === 'DRAW');
  const reason = (k: string) => done.filter((r) => r.result?.reason === k).length;
  const fd = done.map((r) => r.report?.totals.firstHpDamageTurn ?? null);
  const eng = done.filter((r) => r.engagement !== undefined);
  const seatSum = (k: keyof NonNullable<MatchSimulationResult['engagement']>['seats'][0]) =>
    sumOf(eng, (r) => (r.engagement?.seats[0][k] ?? 0) + (r.engagement?.seats[1][k] ?? 0));
  const turnStarts = sumOf(
    done,
    (r) => (r.report?.seats[0].turns ?? 0) + (r.report?.seats[1].turns ?? 0),
  );
  const distinct = sumOf(done, (r) => r.report?.repetition.distinctBoards ?? 0);
  const card = (id: string, k: string) =>
    sumOf(
      done,
      (r) => (r.report?.cards[id] as unknown as Record<string, number> | undefined)?.[k] ?? 0,
    );
  const allCards = (k: string) =>
    sumOf(done, (r) =>
      Object.values(r.report?.cards ?? {}).reduce(
        (s, c) => s + ((c as unknown as Record<string, number>)[k] ?? 0),
        0,
      ),
    );
  const granted = sumOf(done, (r) => r.report?.totals.apGranted ?? 0);
  const spent = sumOf(done, (r) => r.report?.totals.apSpent ?? 0);
  return {
    attempted: results.length,
    completed: done.length,
    failed,
    draws: draws.length,
    drawRate: ratio(draws.length, done.length),
    noProgressDrawRate: ratio(reason('DRAW_NO_PROGRESS'), done.length),
    turnLimitDrawRate: ratio(reason('DRAW_TURN_LIMIT'), done.length),
    kingKills: reason('KING_KILLED'),
    baseCaptures: reason('BASE_CAPTURED'),
    baseCaptureRate: ratio(reason('BASE_CAPTURED'), done.length),
    firstHpDamageTurnMean: mean(fd.filter((v): v is number => v !== null)),
    matchesWithoutDamage: fd.filter((v) => v === null).length,
    averageTurns: mean(done.map((r) => r.playerTurns)),
    medianTurns: percentile(
      done.map((r) => r.playerTurns),
      50,
    ),
    hpDamagePerAp: ratio(seatSum('hpDamage'), seatSum('apSpent')),
    hpDamagePerTurn: ratio(seatSum('hpDamage'), seatSum('ownTurns')),
    damageTurnRatio: ratio(seatSum('damageTurns'), seatSum('ownTurns')),
    legalAttackUnusedTurnRatio: ratio(
      seatSum('turnsWithLegalAttackNoAttack'),
      seatSum('turnsWithLegalAttack'),
    ),
    repetitionRate: ratio(turnStarts - distinct, turnStarts),
    repetitiveBoardDrawRate: ratio(
      done.filter((r) => r.report?.drawSignals.includes('REPETITIVE_BOARD') === true).length,
      done.length,
    ),
    apUtilization: ratio(spent, granted),
    exclusiveUtilization: ratio(allCards('exclusive'), allCards('exclusiveOpportunityDecisions')),
    arrowVolley: {
      drawn: card('ARROW_VOLLEY', 'drawn'),
      exclusiveOpportunities: card('ARROW_VOLLEY', 'exclusiveOpportunityDecisions'),
      exclusivePlays: card('ARROW_VOLLEY', 'exclusive'),
      genericPlays: card('ARROW_VOLLEY', 'generic'),
      converted: card('ARROW_VOLLEY', 'converted'),
      hpDamage: card('ARROW_VOLLEY', 'hpDamage'),
      kills: card('ARROW_VOLLEY', 'kills'),
      immediateWins: card('ARROW_VOLLEY', 'immediateWins'),
    },
    attackCreatingMoveRatio: ratio(seatSum('movesCreatingAttack'), seatSum('moves')),
    moveReversalRatio: ratio(seatSum('moveReversals'), seatSum('moves')),
    kingThreatTurnRatio: ratio(seatSum('kingThreatTurns'), seatSum('ownTurns')),
    budgetExhaustions: sumOf(results, (r) => r.budget[0].exhaustions + r.budget[1].exhaustions),
    budgetViolations: sumOf(results, (r) => r.budget[0].violations + r.budget[1].violations),
    withoutEngagement: done.length - eng.length,
  };
}

/** Outcome of one case: DRAW or the win reason, or FAILED. */
export const outcomeOf = (r: MatchSimulationResult): string =>
  r.status !== 'COMPLETED' || r.result === null
    ? 'FAILED'
    : r.result.reason === 'DRAW_NO_PROGRESS' || r.result.reason === 'DRAW_TURN_LIMIT'
      ? 'DRAW'
      : r.result.reason;

/** Exact two-sided McNemar p-value for b discordant one way, c the other (binomial, p = 0.5). */
export function mcnemarExact(b: number, c: number): number {
  const n = b + c;
  if (n === 0) return 1;
  const k = Math.min(b, c);
  let tail = 0;
  let coef = 1; // C(n, 0)
  for (let i = 0; i <= k; i += 1) {
    if (i > 0) coef = (coef * (n - i + 1)) / i;
    tail += coef;
  }
  return Math.min(1, (2 * tail) / 2 ** n);
}

/** mulberry32 — deterministic bootstrap stream (analysis only, unrelated to any game RNG). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic paired bootstrap 95 % percentile interval of mean(d). */
export function pairedBootstrap(
  diffs: readonly number[],
  iterations = 4000,
  seed = 20261210,
): { readonly mean: number | null; readonly low: number | null; readonly high: number | null } {
  if (diffs.length === 0) return { mean: null, low: null, high: null };
  const next = rng(seed);
  const means: number[] = [];
  for (let i = 0; i < iterations; i += 1) {
    let s = 0;
    for (let j = 0; j < diffs.length; j += 1) s += diffs[Math.floor(next() * diffs.length)] ?? 0;
    means.push(s / diffs.length);
  }
  means.sort((a, b) => a - b);
  return {
    mean: sumOf(diffs, (d) => d) / diffs.length,
    low: means[Math.floor(0.025 * iterations)] ?? null,
    high: means[Math.ceil(0.975 * iterations) - 1] ?? null,
  };
}

export interface PairedComparison {
  readonly pairs: number;
  /** before → after outcome transitions (DRAW, KING_KILLED, BASE_CAPTURED, …, FAILED). */
  readonly transitions: Readonly<Record<string, number>>;
  readonly sameWinner: number;
  readonly winnerChanged: number;
  /** draw → decisive / decisive → draw (McNemar's discordant cells). */
  readonly drawToDecisive: number;
  readonly decisiveToDraw: number;
  readonly mcnemarP: number;
  readonly drawRateDifference: ReturnType<typeof pairedBootstrap>;
  readonly turnsDifference: ReturnType<typeof pairedBootstrap>;
  /** Per case: first HP damage turn (cases where both damaged). */
  readonly firstDamageTurnDifference: ReturnType<typeof pairedBootstrap>;
  /** Per case: HP damage per AP (cases with engagement data and AP > 0 in both). */
  readonly hpDamagePerApDifference: ReturnType<typeof pairedBootstrap>;
  /** Per case: repeated turn-start boards / turn starts. */
  readonly repetitionDifference: ReturnType<typeof pairedBootstrap>;
}

/**
 * Compare policy `before` and `after` on the SAME cases. `key` maps a result to
 * its pairing key (the case slot shared by both policies). Pairs where either
 * side failed are reported in `transitions` (FAILED) but excluded from every
 * difference.
 */
export function pairedComparison(
  before: readonly MatchSimulationResult[],
  after: readonly MatchSimulationResult[],
  key: (r: MatchSimulationResult) => string,
  /** Seat of side "A" for the winner comparison (same seat in both policies). */
): PairedComparison {
  const b = new Map(before.map((r) => [key(r), r]));
  const transitions: Record<string, number> = {};
  let sameWinner = 0;
  let winnerChanged = 0;
  let drawToDecisive = 0;
  let decisiveToDraw = 0;
  const dDraw: number[] = [];
  const dTurns: number[] = [];
  const dFirst: number[] = [];
  const dDpa: number[] = [];
  const dRep: number[] = [];
  let pairs = 0;
  for (const a of after) {
    const x = b.get(key(a));
    if (x === undefined) continue;
    pairs += 1;
    const t = `${outcomeOf(x)} → ${outcomeOf(a)}`;
    transitions[t] = (transitions[t] ?? 0) + 1;
    if (outcomeOf(x) === 'FAILED' || outcomeOf(a) === 'FAILED') continue;
    const xDraw = x.result?.kind === 'DRAW';
    const aDraw = a.result?.kind === 'DRAW';
    if (xDraw && !aDraw) drawToDecisive += 1;
    if (!xDraw && aDraw) decisiveToDraw += 1;
    if (!xDraw && !aDraw) {
      const wx = x.result?.kind === 'WIN' ? x.result.winner : -1;
      const wa = a.result?.kind === 'WIN' ? a.result.winner : -1;
      if (wx === wa) sameWinner += 1;
      else winnerChanged += 1;
    }
    dDraw.push((aDraw ? 1 : 0) - (xDraw ? 1 : 0));
    dTurns.push(a.playerTurns - x.playerTurns);
    const fx = x.report?.totals.firstHpDamageTurn ?? null;
    const fa = a.report?.totals.firstHpDamageTurn ?? null;
    if (fx !== null && fa !== null) dFirst.push(fa - fx);
    const dpa = (r: MatchSimulationResult) => {
      const e = r.engagement;
      if (e === undefined) return null;
      const ap = e.seats[0].apSpent + e.seats[1].apSpent;
      return ap > 0 ? (e.seats[0].hpDamage + e.seats[1].hpDamage) / ap : null;
    };
    const px = dpa(x);
    const pa = dpa(a);
    if (px !== null && pa !== null) dDpa.push(pa - px);
    const rep = (r: MatchSimulationResult) => {
      const starts = (r.report?.seats[0].turns ?? 0) + (r.report?.seats[1].turns ?? 0);
      return starts > 0 ? (starts - (r.report?.repetition.distinctBoards ?? 0)) / starts : 0;
    };
    dRep.push(rep(a) - rep(x));
  }
  return {
    pairs,
    transitions,
    sameWinner,
    winnerChanged,
    drawToDecisive,
    decisiveToDraw,
    mcnemarP: mcnemarExact(drawToDecisive, decisiveToDraw),
    drawRateDifference: pairedBootstrap(dDraw),
    turnsDifference: pairedBootstrap(dTurns),
    firstDamageTurnDifference: pairedBootstrap(dFirst),
    hpDamagePerApDifference: pairedBootstrap(dDpa),
    repetitionDifference: pairedBootstrap(dRep),
  };
}

/**
 * Calibration statistics (Phase 1D.3a, AI_CALIBRATION_REPORT.md). Pure and
 * deterministic. Two parts:
 *
 * 1. `policyMetrics` — comparative metrics of ONE policy over a set of
 *    results (completed matches only; failures are counted, never in a rate).
 *    Every ratio states its unit in the field name / doc and is null for a
 *    zero denominator.
 * 2. `pairedComparison` — the SAME cases (identical seeds, seats, first seat,
 *    formations) played under two conditions (common random numbers). It only
 *    accepts pairs built and VERIFIED by `pairRuns` (pairing.ts, Phase
 *    1D.3a.1 F01 / F02): seeds and control variables are checked, duplicate
 *    and missing pair keys are reported, never silently dropped. The pairs
 *    are NOT independent samples of two policies: inference uses the paired
 *    structure — exact McNemar for the paired draw / not-draw outcome and a
 *    deterministic paired bootstrap (fixed seed, CASE-LEVEL resampling) for
 *    mean differences. Wilson intervals of the two marginal rates are NOT a
 *    confidence interval of their difference.
 *
 *    Case-level resampling treats the matched cases as exchangeable. The
 *    formal designs are stratified (cells × seat × first seat, fixed balanced
 *    blocks); the plain bootstrap does NOT model that stratification and does
 *    NOT correct for multiple comparisons. Stratified resampling and
 *    multiplicity control are Phase 1D.3b work (BALANCE_SIMULATION_SPEC §7).
 */
import type { MatchSimulationResult } from '../match-runner';
import { mean, percentile, ratio } from './confidence-interval';
import type { PairingReport, PairingResult } from './pairing';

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
  /** AGGREGATE ratio: Σ HP damage / Σ AP spent over all matches (engagement; both seats). */
  readonly hpDamagePerAp: number | null;
  /** Σ HP damage / Σ own turns. */
  readonly hpDamagePerTurn: number | null;
  /** Σ damage-producing own turns / Σ own turns. */
  readonly damageTurnRatio: number | null;
  /**
   * BASIC ATTACK only (F05): Σ own turns with a legal BASIC_ATTACK but no attack / Σ own turns
   * with a legal BASIC_ATTACK. Attack cards and card-created opportunities are NOT counted.
   */
  readonly basicAttackUnusedTurnRatio: number | null;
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
  /** BASIC_MOVEs creating a BASIC_ATTACK opportunity (heuristic) / BASIC_MOVEs. Card moves excluded. */
  readonly basicMovesCreatingAttackRatio: number | null;
  /** BASIC_MOVEs returning a unit to the cell it left on its previous BASIC_MOVE / BASIC_MOVEs. */
  readonly basicMoveReversalRatio: number | null;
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
    basicAttackUnusedTurnRatio: ratio(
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
    basicMovesCreatingAttackRatio: ratio(seatSum('movesCreatingAttack'), seatSum('moves')),
    basicMoveReversalRatio: ratio(seatSum('moveReversals'), seatSum('moves')),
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

const assertCount = (x: number, name: string): void => {
  if (!Number.isSafeInteger(x) || x < 0)
    throw new RangeError(`${name} must be a non-negative safe integer (got ${String(x)})`);
};

/**
 * Natural log of the exact two-sided McNemar p-value
 * p = min(1, 2 · P(X ≤ min(b, c))), X ~ Binomial(b + c, 1/2)   (F03).
 *
 * Computed in log space: ln C(n, i) by a running sum of logs (no factorials,
 * no 2^n), then log-sum-exp over the tail. Every intermediate is finite for
 * any safe-integer input, so the result is a finite number ≤ 0 (never NaN or
 * ±Infinity). Cost O(min(b, c)). b = c, or no discordant pair, gives 0 (p = 1).
 */
export function mcnemarExactLog(b: number, c: number): number {
  assertCount(b, 'b');
  assertCount(c, 'c');
  const n = b + c;
  assertCount(n, 'b + c');
  const k = Math.min(b, c);
  if (n === 0 || 2 * k >= n - 1) return 0; // tail ≥ 1/2 → p = 1 (b = c, or |b − c| = 1)
  // ln C(n, k)
  let lcK = 0;
  for (let i = 1; i <= k; i += 1) lcK += Math.log(n - i + 1) - Math.log(i);
  // Σ_{i ≤ k} C(n, i) / C(n, k): terms shrink geometrically below k (ratio (i+1)/(n−i) < 1).
  let rel = 1;
  let term = 1;
  for (let i = k - 1; i >= 0; i -= 1) {
    term *= (i + 1) / (n - i);
    rel += term;
    if (term < 1e-18 * rel) break; // further terms cannot change the double
  }
  const logTail = lcK + Math.log(rel) - n * Math.LN2;
  return Math.min(0, Math.LN2 + logTail);
}

/**
 * Exact two-sided McNemar p-value in [0, 1] (F03). Underflow policy: p below
 * the smallest positive double (≈ 4.9e-324) is returned as 0 — use
 * `mcnemarExactLog10` (always finite) to report such values; a reported 0 must
 * be read as "< 1e-323", never as an exact zero.
 */
export const mcnemarExact = (b: number, c: number): number => Math.exp(mcnemarExactLog(b, c));

/** log10 of the exact two-sided McNemar p-value; finite for every valid input. */
export const mcnemarExactLog10 = (b: number, c: number): number =>
  mcnemarExactLog(b, c) / Math.LN10;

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

export const BOOTSTRAP_ITERATIONS = 4000;
export const BOOTSTRAP_SEED = 20261210;
const MAX_BOOTSTRAP_ITERATIONS = 1_000_000;

const checkBootstrapArgs = (iterations: number, seed: number): void => {
  if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > MAX_BOOTSTRAP_ITERATIONS)
    throw new RangeError(
      `bootstrap iterations must be an integer in [1, ${MAX_BOOTSTRAP_ITERATIONS}]`,
    );
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new RangeError('bootstrap seed must be a uint32');
};

/** A paired estimate: point estimate, 95 % percentile interval, and the number of valid pairs used. */
export interface PairedEstimate {
  readonly n: number;
  readonly mean: number | null;
  readonly low: number | null;
  readonly high: number | null;
}

const percentileInterval = (draws: number[], iterations: number) => {
  draws.sort((a, b) => a - b);
  return {
    low: draws[Math.floor(0.025 * iterations)] ?? null,
    high: draws[Math.max(0, Math.ceil(0.975 * iterations) - 1)] ?? null,
  };
};

/**
 * Deterministic paired bootstrap 95 % percentile interval of mean(d): resamples
 * the n per-case differences with replacement (case-level; see the module note
 * on stratification). Every difference must be finite. n = 0 → nulls.
 */
export function pairedBootstrap(
  diffs: readonly number[],
  iterations = BOOTSTRAP_ITERATIONS,
  seed = BOOTSTRAP_SEED,
): PairedEstimate {
  checkBootstrapArgs(iterations, seed);
  if (!diffs.every((d) => Number.isFinite(d)))
    throw new RangeError('bootstrap differences must be finite numbers');
  if (diffs.length === 0) return { n: 0, mean: null, low: null, high: null };
  const next = rng(seed);
  const means: number[] = [];
  for (let i = 0; i < iterations; i += 1) {
    let s = 0;
    for (let j = 0; j < diffs.length; j += 1) s += diffs[Math.floor(next() * diffs.length)] ?? 0;
    means.push(s / diffs.length);
  }
  return {
    n: diffs.length,
    mean: sumOf(diffs, (d) => d) / diffs.length,
    ...percentileInterval(means, iterations),
  };
}

/**
 * STRATIFIED paired bootstrap (Phase 1D.3b): resamples WITHIN each stratum
 * (the design cell — formation matchup — whose seat × first-seat blocks are
 * balanced by construction), keeping every stratum's size, so the resampled
 * designs keep the experiment's cell composition. The point estimate is the
 * plain mean (= the size-weighted mean of the stratum means).
 */
export function stratifiedPairedBootstrap(
  items: readonly { readonly stratum: string; readonly d: number }[],
  iterations = BOOTSTRAP_ITERATIONS,
  seed = BOOTSTRAP_SEED,
): PairedEstimate & { readonly strata: number } {
  checkBootstrapArgs(iterations, seed);
  if (!items.every((x) => Number.isFinite(x.d)))
    throw new RangeError('bootstrap differences must be finite numbers');
  if (items.length === 0) return { n: 0, strata: 0, mean: null, low: null, high: null };
  const groups = new Map<string, number[]>();
  for (const x of items) {
    const g = groups.get(x.stratum);
    if (g === undefined) groups.set(x.stratum, [x.d]);
    else g.push(x.d);
  }
  const strata = [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, g]) => g);
  const next = rng(seed);
  const means: number[] = [];
  for (let i = 0; i < iterations; i += 1) {
    let s = 0;
    for (const g of strata)
      for (let j = 0; j < g.length; j += 1) s += g[Math.floor(next() * g.length)] ?? 0;
    means.push(s / items.length);
  }
  return {
    n: items.length,
    strata: strata.length,
    mean: sumOf(items, (x) => x.d) / items.length,
    ...percentileInterval(means, iterations),
  };
}

/**
 * Holm step-down adjustment of a FAMILY of p-values (Phase 1D.3b, the primary
 * comparisons of an experiment). Missing p-values (null: no valid pair) stay
 * null and are not counted in the family size. Adjusted values are monotone
 * and capped at 1.
 */
export function holmAdjust(ps: readonly (number | null)[]): (number | null)[] {
  for (const p of ps)
    if (p !== null && (!Number.isFinite(p) || p < 0 || p > 1))
      throw new RangeError('p-values must be in [0, 1]');
  const present = ps
    .map((p, i) => ({ p, i }))
    .filter((x): x is { p: number; i: number } => x.p !== null)
    .sort((a, b) => a.p - b.p || a.i - b.i);
  const m = present.length;
  const out: (number | null)[] = ps.map(() => null);
  let running = 0;
  present.forEach((x, k) => {
    running = Math.max(running, Math.min(1, (m - k) * x.p));
    out[x.i] = running;
  });
  return out;
}

/** One pair's numerator / denominator under both conditions (aggregate ratio bootstrap). */
export interface RatioPair {
  readonly baseNum: number;
  readonly baseDen: number;
  readonly candNum: number;
  readonly candDen: number;
}

/**
 * Difference of AGGREGATE ratios, candidate Σnum/Σden − baseline Σnum/Σden,
 * with a deterministic paired bootstrap that resamples whole pairs (F02 ratio
 * contract). This is NOT the mean of per-match ratios. A resample whose
 * denominator is 0 on either side is skipped; if every resample is skipped
 * the interval is null.
 */
export function pairedRatioBootstrap(
  pairs: readonly RatioPair[],
  iterations = BOOTSTRAP_ITERATIONS,
  seed = BOOTSTRAP_SEED,
): PairedEstimate & { readonly baseline: number | null; readonly candidate: number | null } {
  checkBootstrapArgs(iterations, seed);
  for (const p of pairs)
    for (const v of [p.baseNum, p.baseDen, p.candNum, p.candDen])
      if (!Number.isFinite(v) || v < 0)
        throw new RangeError('ratio components must be finite and non-negative');
  const agg = (ps: readonly RatioPair[]) => {
    const bd = sumOf(ps, (p) => p.baseDen);
    const cd = sumOf(ps, (p) => p.candDen);
    return bd > 0 && cd > 0
      ? {
          b: sumOf(ps, (p) => p.baseNum) / bd,
          c: sumOf(ps, (p) => p.candNum) / cd,
        }
      : null;
  };
  const point = agg(pairs);
  if (pairs.length === 0 || point === null)
    return {
      n: pairs.length,
      baseline: point?.b ?? null,
      candidate: point?.c ?? null,
      mean: null,
      low: null,
      high: null,
    };
  const next = rng(seed);
  const draws: number[] = [];
  for (let i = 0; i < iterations; i += 1) {
    const sample: RatioPair[] = [];
    for (let j = 0; j < pairs.length; j += 1)
      sample.push(pairs[Math.floor(next() * pairs.length)] as RatioPair);
    const a = agg(sample);
    if (a !== null) draws.push(a.c - a.b);
  }
  const iv =
    draws.length === 0 ? { low: null, high: null } : percentileInterval(draws, draws.length);
  return {
    n: pairs.length,
    baseline: point.b,
    candidate: point.c,
    mean: point.c - point.b,
    ...iv,
  };
}

export interface PairedComparison {
  /** The verified pairing (contract, identity, completeness, evidence label). */
  readonly pairing: PairingReport;
  /** Evidence label copied from the pairing: a PARTIAL pairing can never read as formal. */
  readonly evidence: string;
  /** Matched pairs; completed = both COMPLETED; failed = at least one side failed. */
  readonly matchedPairs: number;
  readonly completedPairs: number;
  readonly failedPairs: number;
  /** before → after outcome transitions over ALL matched pairs (FAILED included). */
  readonly transitions: Readonly<Record<string, number>>;
  readonly sameWinner: number;
  readonly winnerChanged: number;
  /** draw → decisive / decisive → draw (McNemar's discordant cells, completed pairs). */
  readonly drawToDecisive: number;
  readonly decisiveToDraw: number;
  /** null (N/A) when there is no completed pair. May underflow to 0 (see mcnemarExact). */
  readonly mcnemarP: number | null;
  /** Finite whenever mcnemarP is not null; use it when mcnemarP underflows to 0. */
  readonly mcnemarLog10P: number | null;
  /** Resampling scheme of every interval below. */
  readonly bootstrap: 'CASE' | 'STRATIFIED_BY_CELL';
  /** Per pair: candidate draw (0/1) − baseline draw. n = completed pairs. */
  readonly drawRateDifference: PairedEstimate;
  readonly turnsDifference: PairedEstimate;
  /** Per pair: first HP damage turn (pairs where both matches dealt damage). */
  readonly firstDamageTurnDifference: PairedEstimate;
  /**
   * MEAN OF PER-MATCH RATIOS: per pair, (HP damage / AP) of the candidate match −
   * that of the baseline match (pairs with engagement data and AP > 0 on both sides).
   */
  readonly meanMatchHpDamagePerApDifference: PairedEstimate;
  /** AGGREGATE RATIO: Σ HP damage / Σ AP per side (same pairs), and its paired difference. */
  readonly aggregateHpDamagePerAp: ReturnType<typeof pairedRatioBootstrap>;
  /** Per pair: repeated turn-start boards / turn starts. */
  readonly repetitionDifference: PairedEstimate;
}

/**
 * Compare the two sides of a VERIFIED pairing (pairing.ts). Failed pairs are
 * counted and shown in `transitions` but excluded from every difference and
 * from McNemar. Each estimate reports its own valid-pair count n.
 */
export function pairedComparison(
  pairing: PairingResult,
  bootstrap: 'CASE' | 'STRATIFIED_BY_CELL' = 'CASE',
  /**
   * Maps a pair's design cell to its stratum (default: the cell itself). EXPLICIT designs
   * whose cells are seat × first-seat blocks of one matchup map the blocks to the matchup.
   */
  stratumOf: (cell: string) => string = (cell) => cell,
): PairedComparison {
  const strata: { draw: string[]; turns: string[]; first: string[]; dpa: string[]; rep: string[] } =
    { draw: [], turns: [], first: [], dpa: [], rep: [] };
  const transitions: Record<string, number> = {};
  let sameWinner = 0;
  let winnerChanged = 0;
  let drawToDecisive = 0;
  let decisiveToDraw = 0;
  let completedPairs = 0;
  const dDraw: number[] = [];
  const dTurns: number[] = [];
  const dFirst: number[] = [];
  const dDpa: number[] = [];
  const ratioPairs: RatioPair[] = [];
  const dRep: number[] = [];
  const dpa = (r: MatchSimulationResult) => {
    const e = r.engagement;
    if (e === undefined) return null;
    return {
      dmg: e.seats[0].hpDamage + e.seats[1].hpDamage,
      ap: e.seats[0].apSpent + e.seats[1].apSpent,
    };
  };
  const rep = (r: MatchSimulationResult) => {
    const starts = (r.report?.seats[0].turns ?? 0) + (r.report?.seats[1].turns ?? 0);
    return starts > 0 ? (starts - (r.report?.repetition.distinctBoards ?? 0)) / starts : 0;
  };
  for (const { baseline: x, candidate: a, stratum: cell } of pairing.pairs) {
    const stratum = stratumOf(cell);
    const t = `${outcomeOf(x)} → ${outcomeOf(a)}`;
    transitions[t] = (transitions[t] ?? 0) + 1;
    if (outcomeOf(x) === 'FAILED' || outcomeOf(a) === 'FAILED') continue;
    completedPairs += 1;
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
    strata.draw.push(stratum);
    dTurns.push(a.playerTurns - x.playerTurns);
    strata.turns.push(stratum);
    const fx = x.report?.totals.firstHpDamageTurn ?? null;
    const fa = a.report?.totals.firstHpDamageTurn ?? null;
    if (fx !== null && fa !== null) {
      dFirst.push(fa - fx);
      strata.first.push(stratum);
    }
    const px = dpa(x);
    const pa = dpa(a);
    if (px !== null && pa !== null && px.ap > 0 && pa.ap > 0) {
      dDpa.push(pa.dmg / pa.ap - px.dmg / px.ap);
      strata.dpa.push(stratum);
      ratioPairs.push({ baseNum: px.dmg, baseDen: px.ap, candNum: pa.dmg, candDen: pa.ap });
    }
    dRep.push(rep(a) - rep(x));
    strata.rep.push(stratum);
  }
  const matchedPairs = pairing.pairs.length;
  const est = (d: readonly number[], st: readonly string[]): PairedEstimate => {
    if (bootstrap === 'CASE') return pairedBootstrap(d);
    const e = stratifiedPairedBootstrap(d.map((x, i) => ({ stratum: st[i] ?? '', d: x })));
    return { n: e.n, mean: e.mean, low: e.low, high: e.high };
  };
  return {
    pairing: pairing.report,
    evidence: pairing.report.label,
    matchedPairs,
    completedPairs,
    failedPairs: matchedPairs - completedPairs,
    transitions,
    sameWinner,
    winnerChanged,
    drawToDecisive,
    decisiveToDraw,
    mcnemarP: completedPairs === 0 ? null : mcnemarExact(drawToDecisive, decisiveToDraw),
    mcnemarLog10P: completedPairs === 0 ? null : mcnemarExactLog10(drawToDecisive, decisiveToDraw),
    bootstrap,
    drawRateDifference: est(dDraw, strata.draw),
    turnsDifference: est(dTurns, strata.turns),
    firstDamageTurnDifference: est(dFirst, strata.first),
    meanMatchHpDamagePerApDifference: est(dDpa, strata.dpa),
    aggregateHpDamagePerAp: pairedRatioBootstrap(ratioPairs),
    repetitionDifference: est(dRep, strata.rep),
  };
}

/**
 * Throws if a report object contains NaN or ±Infinity anywhere (F03: a
 * non-finite statistic must never be serialised as a normal result).
 */
export function assertFiniteReport(value: unknown, path = '$'): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RangeError(`non-finite number at ${path}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => {
      assertFiniteReport(v, `${path}[${i}]`);
    });
    return;
  }
  if (typeof value === 'object' && value !== null)
    for (const [k, v] of Object.entries(value)) assertFiniteReport(v, `${path}.${k}`);
}

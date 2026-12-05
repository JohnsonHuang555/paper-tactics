/**
 * Experiment aggregation (Phase 1D.2 §24–§28). Pure and deterministic: the
 * output depends only on the manifest and the per-case results (never on the
 * order results arrived in). Definitions (EXPERIMENT_REPORT_SPEC.md):
 *   Decisive Win Rate = Wins / (Wins + Losses)
 *   Match Score Rate  = (Wins + 0.5 × Draws) / Completed
 *   Draw Rate         = Draws / Completed
 * Failed cases (any status ≠ COMPLETED) are counted separately and never enter
 * win / loss / draw figures. A rate with a zero denominator is null.
 */
import { CARD_REGISTRY } from '../../cards/card-registry';
import type { ExperimentManifest, ManifestCase } from '../experiment-manifest';
import type { MatchSimulationResult, SimulationStatus } from '../match-runner';
import { mean, percentile, ratio, wilson, type Interval } from './confidence-interval';

export const AGGREGATE_SCHEMA_VERSION = 1;

export interface WinLoss {
  readonly matches: number;
  readonly wins: number;
  readonly losses: number;
  readonly draws: number;
  readonly decisiveWinRate: number | null;
  readonly decisiveWinRateCI: Interval | null;
  readonly matchScoreRate: number | null;
  readonly drawRate: number | null;
  readonly drawRateCI: Interval | null;
}

function winLoss(wins: number, losses: number, draws: number): WinLoss {
  const matches = wins + losses + draws;
  return {
    matches,
    wins,
    losses,
    draws,
    decisiveWinRate: ratio(wins, wins + losses),
    decisiveWinRateCI: wilson(wins, wins + losses),
    matchScoreRate: ratio(wins + 0.5 * draws, matches),
    drawRate: ratio(draws, matches),
    drawRateCI: wilson(draws, matches),
  };
}

interface Row {
  readonly c: ManifestCase;
  readonly r: MatchSimulationResult;
}

const winnerOf = (r: MatchSimulationResult): 0 | 1 | null =>
  r.result?.kind === 'WIN' ? r.result.winner : null;
const isDraw = (r: MatchSimulationResult) => r.result?.kind === 'DRAW';
const dist = (vals: readonly number[]) => ({
  n: vals.length,
  mean: mean(vals),
  median: percentile(vals, 50),
  p95: percentile(vals, 95),
  min: vals.length === 0 ? null : Math.min(...vals),
  max: vals.length === 0 ? null : Math.max(...vals),
});

function apOf(rows: readonly Row[]) {
  let granted = 0;
  let spent = 0;
  let forfeited = 0;
  let unused = 0;
  for (const { r } of rows) {
    const t = r.report?.totals;
    if (t === undefined) continue;
    granted += t.apGranted;
    spent += t.apSpent;
    forfeited += t.apForfeited;
    unused += t.apUnusedAtFinish;
  }
  return {
    granted,
    spent,
    forfeited,
    unusedAtFinish: unused,
    utilization: ratio(spent, granted),
    conserved: granted === spent + forfeited + unused,
  };
}

function overall(rows: readonly Row[]) {
  const done = rows.filter((x) => x.r.status === 'COMPLETED');
  const failed = rows.length - done.length;
  const byStatus: Partial<Record<SimulationStatus, number>> = {};
  for (const { r } of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  const reasons: Record<string, number> = {};
  for (const { r } of done)
    if (r.result !== null) reasons[r.result.reason] = (reasons[r.result.reason] ?? 0) + 1;
  const draws = done.filter((x) => isDraw(x.r)).length;
  const wins = done.length - draws;
  // first player / seat 0 perspective
  let fpW = 0;
  let fpL = 0;
  let s0W = 0;
  let s0L = 0;
  for (const { r } of done) {
    const w = winnerOf(r);
    if (w === null) continue;
    if (w === r.firstSeat) fpW += 1;
    else fpL += 1;
    if (w === 0) s0W += 1;
    else s0L += 1;
  }
  const fd = done.map((x) => x.r.report?.totals.firstHpDamageTurn ?? null);
  return {
    attempted: rows.length,
    completed: done.length,
    failed,
    completionRate: ratio(done.length, rows.length),
    statusCounts: byStatus,
    decisiveMatches: wins,
    draws,
    drawRate: ratio(draws, done.length),
    drawRateCI: wilson(draws, done.length),
    resultReasons: reasons,
    firstPlayer: winLoss(fpW, fpL, draws),
    seat0: winLoss(s0W, s0L, draws),
    turns: dist(done.map((x) => x.r.playerTurns)),
    ap: apOf(done),
    firstHpDamageTurn: {
      ...dist(fd.filter((v): v is number => v !== null)),
      matchesWithoutDamage: fd.filter((v) => v === null).length,
    },
  };
}

/** Per side attribute (formation / strategy profile). Mirror cases (same value on both sides) are excluded and counted. */
function bySide(rows: readonly Row[], key: (c: ManifestCase, seat: 0 | 1) => string) {
  const acc = new Map<
    string,
    {
      w: number;
      l: number;
      d: number;
      kk: number;
      bc: number;
      turns: number[];
      mirror: number;
      apG: number;
      apS: number;
      cards: Record<string, number>;
      exhaust: number;
      violations: number;
      maxGenerated: number;
    }
  >();
  const get = (k: string) => {
    let v = acc.get(k);
    if (v === undefined) {
      v = {
        w: 0,
        l: 0,
        d: 0,
        kk: 0,
        bc: 0,
        turns: [],
        mirror: 0,
        apG: 0,
        apS: 0,
        cards: {},
        exhaust: 0,
        violations: 0,
        maxGenerated: 0,
      };
      acc.set(k, v);
    }
    return v;
  };
  for (const { c, r } of rows) {
    const k0 = key(c, 0);
    const k1 = key(c, 1);
    for (const seat of [0, 1] as const) {
      const k = seat === 0 ? k0 : k1;
      const v = get(k);
      const b = r.budget[seat];
      v.exhaust += b.exhaustions;
      v.violations += b.violations;
      v.maxGenerated = Math.max(v.maxGenerated, b.maxWork.generated);
      if (r.status !== 'COMPLETED') continue;
      const sm = r.report?.seats[seat];
      if (sm !== undefined) {
        v.apG += sm.apGranted;
        v.apS += sm.apSpent;
        for (const [card, n] of Object.entries(sm.cardsByDefinition))
          v.cards[card] = (v.cards[card] ?? 0) + n;
      }
      if (k0 === k1) {
        if (seat === 0) v.mirror += 1;
        continue;
      }
      v.turns.push(r.playerTurns);
      const w = winnerOf(r);
      if (w === null) v.d += 1;
      else if (w === seat) {
        v.w += 1;
        if (r.result?.reason === 'KING_KILLED') v.kk += 1;
        if (r.result?.reason === 'BASE_CAPTURED') v.bc += 1;
      } else v.l += 1;
    }
  }
  return [...acc.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, v]) => ({
      id,
      ...winLoss(v.w, v.l, v.d),
      kingKillWins: v.kk,
      baseCaptureWins: v.bc,
      averageTurns: mean(v.turns),
      mirrorMatchesExcluded: v.mirror,
      apUtilization: ratio(v.apS, v.apG),
      cardsPlayed: v.cards,
      budgetExhaustions: v.exhaust,
      budgetViolations: v.violations,
      maxGeneratedCandidates: v.maxGenerated,
    }));
}

function matchupMatrix(rows: readonly Row[]) {
  const cells = new Map<string, Row[]>();
  for (const x of rows) {
    const k = `${x.c.rulesetId}|${x.c.cellKey}`;
    const list = cells.get(k) ?? [];
    list.push(x);
    cells.set(k, list);
  }
  return [...cells.entries()]
    .map(([k, list]) => {
      const [rulesetId, cellKey] = k.split('|') as [string, string];
      const first = (list[0] as Row).c;
      const sideA = first.seats.find((s) => s.side === 'A') ?? first.seats[0];
      const sideB = first.seats.find((s) => s.side === 'B') ?? first.seats[1];
      const done = list.filter((x) => x.r.status === 'COMPLETED');
      let aW = 0;
      let bW = 0;
      let d = 0;
      let fpW = 0;
      let s0W = 0;
      for (const { c, r } of done) {
        const w = winnerOf(r);
        if (w === null) {
          d += 1;
          continue;
        }
        if (w === r.firstSeat) fpW += 1;
        if (w === 0) s0W += 1;
        const aSeat = c.aSeat ?? 0;
        if (w === aSeat) aW += 1;
        else bW += 1;
      }
      const mirror = first.mirror;
      return {
        rulesetId,
        cellKey,
        mirror,
        a: { formation: sideA.formation, strategyProfile: sideA.strategyProfile },
        b: { formation: sideB.formation, strategyProfile: sideB.strategyProfile },
        attempted: list.length,
        completed: done.length,
        failed: list.length - done.length,
        // For a mirror, "A" is just seat 0: report it as seat statistics, not as a side advantage.
        aVsB: mirror ? null : winLoss(aW, bW, d),
        draws: d,
        drawRate: ratio(d, done.length),
        drawRateCI: wilson(d, done.length),
        firstPlayerDecisiveWinRate: ratio(fpW, done.length - d),
        seat0DecisiveWinRate: ratio(s0W, done.length - d),
        averageTurns: mean(done.map((x) => x.r.playerTurns)),
      };
    })
    .sort((x, y) => (x.rulesetId + x.cellKey < y.rulesetId + y.cellKey ? -1 : 1));
}

function cardUsage(rows: readonly Row[]) {
  const ids = Object.keys(CARD_REGISTRY).sort();
  const out: Record<string, Record<string, number>> = {};
  for (const id of ids) {
    out[id] = {
      drawn: 0,
      held: 0,
      opportunityDecisions: 0,
      exclusiveOpportunityDecisions: 0,
      played: 0,
      exclusive: 0,
      generic: 0,
      converted: 0,
      discarded: 0,
      unusedAtFinish: 0,
      hpDamage: 0,
      kills: 0,
      immediateWins: 0,
    };
  }
  for (const { r } of rows) {
    if (r.status !== 'COMPLETED' || r.report === null) continue;
    for (const [id, st] of Object.entries(r.report.cards)) {
      const o = out[id];
      if (o === undefined) continue;
      for (const k of Object.keys(o))
        o[k] = (o[k] ?? 0) + ((st as unknown as Record<string, number>)[k] ?? 0);
    }
  }
  return out;
}

function drawDiagnostics(rows: readonly Row[]) {
  const done = rows.filter((x) => x.r.status === 'COMPLETED');
  const draws = done.filter((x) => isDraw(x.r));
  const signals: Record<string, number> = {};
  const causes: Record<string, number> = {};
  const reasons: Record<string, number> = {};
  for (const { r } of draws) {
    for (const s of r.report?.drawSignals ?? []) signals[s] = (signals[s] ?? 0) + 1;
    const cause = r.report?.drawCause ?? 'UNKNOWN';
    causes[cause] = (causes[cause] ?? 0) + 1;
    if (r.result !== null) reasons[r.result.reason] = (reasons[r.result.reason] ?? 0) + 1;
  }
  const pairRate = (key: (c: ManifestCase) => string) => {
    const m = new Map<string, { n: number; d: number }>();
    for (const { c, r } of done) {
      const k = key(c);
      const v = m.get(k) ?? { n: 0, d: 0 };
      v.n += 1;
      if (isDraw(r)) v.d += 1;
      m.set(k, v);
    }
    return [...m.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([pair, v]) => ({
        pair,
        completed: v.n,
        draws: v.d,
        drawRate: ratio(v.d, v.n),
        drawRateCI: wilson(v.d, v.n),
      }));
  };
  const unordered = (a: string, b: string) => (a <= b ? `${a} vs ${b}` : `${b} vs ${a}`);
  return {
    draws: draws.length,
    completed: done.length,
    drawRate: ratio(draws.length, done.length),
    drawReasons: reasons,
    note: 'Signals are non-exclusive heuristics; their sum is NOT a draw count and a signal is not a proven cause.',
    signals,
    drawCauses: causes,
    apUtilizationInDraws: apOf(draws).utilization,
    apUtilizationInDecisive: apOf(done.filter((x) => !isDraw(x.r))).utilization,
    byFormationPair: pairRate(
      (c) => `${c.rulesetId}: ${unordered(c.seats[0].formation, c.seats[1].formation)}`,
    ),
    byStrategyPair: pairRate(
      (c) => `${c.rulesetId}: ${unordered(c.seats[0].strategyProfile, c.seats[1].strategyProfile)}`,
    ),
  };
}

function budgetSummary(rows: readonly Row[], manifest: ExperimentManifest) {
  const reasons: Record<string, number> = {};
  let exhaustions = 0;
  let violations = 0;
  let checked = 0;
  const maxWork = {
    generated: 0,
    dryRuns: 0,
    evaluated: 0,
    expanded: 0,
    depth: 0,
    immediateWinChecks: 0,
  };
  const byStrategy: Record<string, { exhaustions: number; violations: number }> = {};
  for (const { c, r } of rows) {
    for (const seat of [0, 1] as const) {
      const b = r.budget[seat];
      const sid = manifest.strategyConfigs[c.seats[seat].configKey]?.strategyId ?? '?';
      const s = byStrategy[sid] ?? { exhaustions: 0, violations: 0 };
      s.exhaustions += b.exhaustions;
      s.violations += b.violations;
      byStrategy[sid] = s;
      exhaustions += b.exhaustions;
      violations += b.violations;
      checked += b.checkedDecisions;
      for (const [k, n] of Object.entries(b.exhaustionReasons)) reasons[k] = (reasons[k] ?? 0) + n;
      for (const k of Object.keys(maxWork) as (keyof typeof maxWork)[])
        maxWork[k] = Math.max(maxWork[k], b.maxWork[k]);
    }
  }
  return {
    checkedDecisions: checked,
    exhaustions,
    violations,
    exhaustionReasons: reasons,
    maxObservedWork: maxWork,
    byStrategy,
  };
}

export function aggregate(manifest: ExperimentManifest, results: readonly MatchSimulationResult[]) {
  const byId = new Map(manifest.cases.map((c) => [c.caseId, c]));
  const rows: Row[] = [];
  for (const r of results) {
    const c = byId.get(r.caseId);
    if (c === undefined) throw new RangeError(`result for unknown case ${r.caseId}`);
    rows.push({ c, r });
  }
  rows.sort((a, b) => a.c.index - b.c.index);
  if (new Set(rows.map((x) => x.c.index)).size !== rows.length)
    throw new RangeError('duplicate results for a case');
  const rulesets = [...new Set(rows.map((x) => x.c.rulesetId))].sort();
  const perRuleset = rulesets.map((id) => {
    const rs = rows.filter((x) => x.c.rulesetId === id);
    return {
      rulesetId: id,
      rulesetHash: manifest.rulesets.find((r) => r.id === id)?.hash ?? null,
      overall: overall(rs),
      formations: bySide(rs, (c, s) => c.seats[s].formation),
      strategies: bySide(rs, (c, s) => c.seats[s].strategyProfile),
      matchupMatrix: matchupMatrix(rs),
      cardUsage: cardUsage(rs),
      drawDiagnostics: drawDiagnostics(rs),
    };
  });
  const failures = rows
    .filter((x) => x.r.status !== 'COMPLETED')
    .map((x) => ({
      index: x.c.index,
      caseId: x.c.caseId,
      status: x.r.status,
      reason: x.r.failure?.reason ?? null,
    }));
  return {
    schemaVersion: AGGREGATE_SCHEMA_VERSION,
    experimentId: manifest.experimentId,
    manifestHash: manifest.manifestHash,
    configHash: manifest.configHash,
    versions: {
      engine: manifest.engineVersion,
      engineRandom: manifest.engineRandomVersion,
      aiPolicy: manifest.aiPolicyVersion,
      rulesets: manifest.rulesets,
    },
    subset: {
      manifestCases: manifest.cases.length,
      attemptedCases: rows.length,
      isSubset: rows.length < manifest.cases.length,
    },
    sampleUnit:
      'One case = one game with its own seeds. Within a ruleset cases are independent samples (Wilson CIs assume this). Ruleset variants of the same slot share seeds (CRN, pairId): they are PAIRED, so figures are never pooled across rulesets. Mirror cases are excluded from per-formation / per-strategy win rates and reported as seat / first-player statistics.',
    budget: budgetSummary(rows, manifest),
    rulesets: perRuleset,
    failures,
  };
}

export type ExperimentSummary = ReturnType<typeof aggregate>;

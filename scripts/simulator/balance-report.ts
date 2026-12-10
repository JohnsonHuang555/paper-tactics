/**
 * Phase 1D.3b balance analysis (BALANCE_EXPERIMENT_PLAN.md §5–§7). Reads one
 * stored multi-ruleset run (validated loader), splits it by ruleset, and for
 * every ruleset reports the required metrics; every experimental ruleset is
 * compared with the baseline under the STRICT RULESET_COMPARISON pairing
 * contract (stratified bootstrap by formation matchup, exact McNemar, Holm
 * over the declared family). With `--select screening|confirmation` the
 * pre-registered selection rule of §6.1 / §6.2 is applied mechanically.
 *
 *   npx tsx scripts/simulator/balance-report.ts --run <expDir> [--family A1,A2,…] [--select screening]
 *       [--baseline-run <expDir>] [--out file.json] [--md file.md]
 */
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import type {
  ExperimentManifest,
  ManifestCase,
} from '../../src/game/simulator/experiment-manifest';
import type { MatchSimulationResult } from '../../src/game/simulator/match-runner';
import {
  assertFiniteReport,
  holmAdjust,
  pairedComparison,
  policyMetrics,
  type PairedComparison,
} from '../../src/game/simulator/statistics/engagement-summary';
import { mean, percentile, ratio } from '../../src/game/simulator/statistics/confidence-interval';
import {
  pairRuns,
  RULESET_COMPARISON,
  type PairRun,
} from '../../src/game/simulator/statistics/pairing';
import { ELIGIBLE, VARIANTS } from './balance-configs';
import { loadRun, gates, type LoadedRun } from './calibration-report';
import { readJson, writeJson } from './io';

export const BASELINE_ID = 'v1.2-baseline';
const codeOf = (id: string) =>
  id === BASELINE_ID ? 'A0' : (VARIANTS.find((v) => v.id === id)?.code ?? id);

/** The stored run restricted to one ruleset (same manifest identity, its cases only). */
export function subRun(
  run: LoadedRun,
  rulesetId: string,
): PairRun & { readonly cases: readonly ManifestCase[] } {
  const manifest: ExperimentManifest = {
    ...run.manifest,
    cases: run.manifest.cases.filter((c) => c.rulesetId === rulesetId),
  };
  const ids = new Set(manifest.cases.map((c) => c.caseId));
  return { manifest, cases: manifest.cases, results: run.results.filter((r) => ids.has(r.caseId)) };
}

/** EXPLICIT block cells (`x-f01-f02-a0f`) → their matchup; FORMATION cells are matchups already. */
export const matchupOf = (cell: string): string =>
  cell.replace(/^x-/, '').replace(/-(a[01][fs]|f[01])$/, '');

const LONE_REASONS = new Set(['ARMY_ELIMINATED', 'LONE_KING_TIMEOUT']);

export function rulesetMetrics(
  results: readonly MatchSimulationResult[],
  cases: readonly ManifestCase[],
) {
  const byId = new Map(cases.map((c) => [c.caseId, c]));
  const done = results.filter((r) => r.status === 'COMPLETED' && r.result !== null);
  const pm = policyMetrics(results);
  const reasons: Record<string, number> = {};
  for (const r of done)
    reasons[r.result?.reason ?? ''] = (reasons[r.result?.reason ?? ''] ?? 0) + 1;
  const decisive = done.filter((r) => r.result?.kind === 'WIN');
  const firstWins = decisive.filter(
    (r) => r.result?.kind === 'WIN' && r.result.winner === r.firstSeat,
  ).length;
  const firstScore = done.reduce(
    (s, r) =>
      s +
      (r.result?.kind === 'DRAW'
        ? 0.5
        : r.result?.kind === 'WIN' && r.result.winner === r.firstSeat
          ? 1
          : 0),
    0,
  );
  // formation match score: every game gives each side's formation 1 / 0.5 / 0
  const fs: Record<string, { s: number; n: number }> = {};
  const matchup: Record<string, { s: number; n: number }> = {};
  for (const r of done) {
    const c = byId.get(r.caseId);
    if (c === undefined) continue;
    for (const i of [0, 1] as const) {
      const f = c.seats[i].formation;
      const sc =
        r.result?.kind === 'DRAW' ? 0.5 : r.result?.kind === 'WIN' && r.result.winner === i ? 1 : 0;
      const e = (fs[f] ??= { s: 0, n: 0 });
      e.s += sc;
      e.n += 1;
      const o = c.seats[1 - i]?.formation ?? '';
      if (o !== f) {
        const m = (matchup[`${f} vs ${o}`] ??= { s: 0, n: 0 });
        m.s += sc;
        m.n += 1;
      }
    }
  }
  const formationScore = Object.fromEntries(
    Object.entries(fs)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => [k, v.s / v.n]),
  );
  const fsv = Object.values(formationScore);
  const matchupScores = Object.values(matchup).map((v) => v.s / v.n);
  const turns = done.map((r) => r.playerTurns);
  const card = (id: string) => {
    const k = (f: string) =>
      done.reduce(
        (s, r) =>
          s + ((r.report?.cards[id] as unknown as Record<string, number> | undefined)?.[f] ?? 0),
        0,
      );
    return {
      exclusiveOpportunities: k('exclusiveOpportunityDecisions'),
      exclusive: k('exclusive'),
      converted: k('converted'),
      exclusiveRate: ratio(k('exclusive'), k('exclusiveOpportunityDecisions')),
      conversionShareOfDrawn: ratio(k('converted'), k('drawn')),
      hpDamage: k('hpDamage'),
      kills: k('kills'),
      immediateWins: k('immediateWins'),
    };
  };
  // lone king (endgame diagnostics)
  const eg = done.filter((r) => r.endgame !== undefined);
  const loneMatches = eg.filter((r) => r.endgame?.seats.some((s) => s.loneAtTurn !== null));
  const loneSeats = eg.flatMap((r) =>
    ([0, 1] as const)
      .filter((i) => r.endgame?.seats[i].loneAtTurn !== null)
      .map((i) => ({
        r,
        i,
        at: r.endgame?.seats[i].loneAtTurn ?? 0,
        t: r.endgame?.seats[i].loneTurns ?? 0,
      })),
  );
  const loneOutcome = (o: 'WIN' | 'DRAW' | 'LOSS' | 'AUTO') =>
    loneSeats.filter(({ r, i }) =>
      o === 'DRAW'
        ? r.result?.kind === 'DRAW'
        : o === 'WIN'
          ? r.result?.kind === 'WIN' && r.result.winner === i
          : o === 'AUTO'
            ? r.result?.kind === 'WIN' && r.result.winner !== i && LONE_REASONS.has(r.result.reason)
            : r.result?.kind === 'WIN' && r.result.winner !== i,
    ).length;
  const drawsWithLone = done.filter(
    (r) =>
      r.result?.kind === 'DRAW' && r.endgame?.seats.some((s) => s.loneAtTurn !== null) === true,
  ).length;
  return {
    attempted: results.length,
    completed: done.length,
    failed: results.length - done.length,
    drawRate: pm.drawRate,
    noProgressDrawRate: pm.noProgressDrawRate,
    turnLimitDrawRate: pm.turnLimitDrawRate,
    winReasons: reasons,
    firstPlayerMatchScore: ratio(firstScore, done.length),
    firstPlayerDecisiveWinRate: ratio(firstWins, decisive.length),
    earlyWinRate: ratio(decisive.filter((r) => r.playerTurns <= 4).length, done.length),
    formationMatchScore: formationScore,
    formationScoreRange: fsv.length === 0 ? null : Math.max(...fsv) - Math.min(...fsv),
    maxMatchupScore: matchupScores.length === 0 ? null : Math.max(...matchupScores),
    turns: { mean: mean(turns), median: percentile(turns, 50), p95: percentile(turns, 95) },
    firstHpDamageTurnMean: pm.firstHpDamageTurnMean,
    hpDamagePerAp: pm.hpDamagePerAp,
    damageTurnRatio: pm.damageTurnRatio,
    repetitionRate: pm.repetitionRate,
    apUtilization: pm.apUtilization,
    cards: { ARROW_VOLLEY: card('ARROW_VOLLEY'), CAVALRY_CHARGE: card('CAVALRY_CHARGE') },
    gates: gates(results),
    loneKing: {
      withEndgameData: eg.length,
      matchesWithLoneKing: loneMatches.length,
      loneKingMatchRate: ratio(loneMatches.length, eg.length),
      firstLoneTurnMean: mean(loneSeats.map((x) => x.at)),
      loneTurnsMean: mean(loneSeats.map((x) => x.t)),
      loneSeats: loneSeats.length,
      loneSeatWon: loneOutcome('WIN'),
      loneSeatDrew: loneOutcome('DRAW'),
      loneSeatLost: loneOutcome('LOSS'),
      loneSeatAutoLoss: loneOutcome('AUTO'),
      reversalRate: ratio(loneOutcome('WIN'), loneSeats.length),
      drawsWithLoneKingShare: ratio(
        drawsWithLone,
        done.filter((r) => r.result?.kind === 'DRAW').length,
      ),
      autoLossRate: ratio(
        done.filter((r) => LONE_REASONS.has(r.result?.reason ?? '')).length,
        done.length,
      ),
    },
  };
}

/** Draw → decisive transitions split by how the candidate match was decided (§5 endgame vs contact). */
export function conversionSplit(p: {
  pairs: readonly { baseline: MatchSimulationResult; candidate: MatchSimulationResult }[];
}) {
  let byLoneKingRule = 0;
  let byKingOrBase = 0;
  let other = 0;
  for (const { baseline: b, candidate: c } of p.pairs) {
    if (b.result?.kind !== 'DRAW' || c.result?.kind !== 'WIN') continue;
    if (LONE_REASONS.has(c.result.reason)) byLoneKingRule += 1;
    else if (c.result.reason === 'KING_KILLED' || c.result.reason === 'BASE_CAPTURED')
      byKingOrBase += 1;
    else other += 1;
  }
  return { byLoneKingRule, byKingOrBase, other };
}

export interface Comparison {
  readonly rulesetId: string;
  readonly code: string;
  readonly paired: PairedComparison;
  readonly conversion: ReturnType<typeof conversionSplit>;
  holmP: number | null;
}

export function analyse(run: LoadedRun, family: readonly string[], baselineRun: LoadedRun = run) {
  const rulesetIds = [...new Set(run.manifest.cases.map((c) => c.rulesetId))];
  const metrics: Record<string, ReturnType<typeof rulesetMetrics>> = {};
  for (const id of rulesetIds) {
    const s = subRun(run, id);
    metrics[codeOf(id)] = rulesetMetrics(s.results, s.cases);
  }
  const base = subRun(baselineRun, BASELINE_ID);
  const comparisons: Comparison[] = rulesetIds
    .filter((id) => id !== BASELINE_ID)
    .map((id) => {
      const pairing = pairRuns(base, subRun(run, id), RULESET_COMPARISON, 'STRICT');
      return {
        rulesetId: id,
        code: codeOf(id),
        paired: pairedComparison(pairing, 'STRATIFIED_BY_CELL', matchupOf),
        conversion: conversionSplit(pairing),
        holmP: null,
      };
    });
  const fam = comparisons.filter((c) => family.includes(c.code));
  const adj = holmAdjust(fam.map((c) => c.paired.mcnemarP));
  fam.forEach((c, i) => {
    c.holmP = adj[i] ?? null;
  });
  return { metrics, comparisons, family: fam.map((c) => c.code) };
}

/** §6.1: screening → confirmation (mechanical; no judgement). */
export function selectScreening(a: ReturnType<typeof analyse>) {
  const b = a.metrics['A0'];
  const order = ['C1', 'B1', 'A3', 'A2', 'A1'];
  const rows = a.comparisons
    .filter((c) => (ELIGIBLE as readonly string[]).includes(c.code))
    .map((c) => {
      const m = a.metrics[c.code];
      const d = c.paired.drawRateDifference.mean;
      const reasons: string[] = [];
      if (d === null || d > -0.1) reasons.push('draw difference > −10 pp');
      if (c.holmP === null || c.holmP >= 0.05) reasons.push('Holm-adjusted McNemar p ≥ 0.05');
      if (c.paired.drawToDecisive <= c.paired.decisiveToDraw) reasons.push('wrong direction');
      if (m === undefined || b === undefined) reasons.push('missing metrics');
      else {
        if (m.failed > 0 || m.gates.invalidActions > 0 || m.gates.budgetViolations > 0)
          reasons.push('failures / invalid / violations');
        if ((m.earlyWinRate ?? 0) > (b.earlyWinRate ?? 0) + 0.02)
          reasons.push('early-win guardrail');
        const f = m.firstPlayerDecisiveWinRate;
        if (f === null || f < 0.35 || f > 0.65) reasons.push('first-player guardrail');
      }
      return {
        code: c.code,
        rulesetId: c.rulesetId,
        drawDifference: d,
        holmP: c.holmP,
        passes: reasons.length === 0,
        reasons,
      };
    });
  const selected = rows
    .filter((r) => r.passes)
    .sort(
      (x, y) =>
        (x.drawDifference ?? 0) - (y.drawDifference ?? 0) ||
        order.indexOf(x.code) - order.indexOf(y.code),
    )
    .slice(0, 3);
  return { rows, selected: selected.map((r) => r.rulesetId) };
}

/** §6.2: independent confirmation (Holm family = the confirmed variants). */
export function selectConfirmation(a: ReturnType<typeof analyse>) {
  const b = a.metrics['A0'];
  return a.comparisons.map((c) => {
    const m = a.metrics[c.code];
    const d = c.paired.drawRateDifference;
    const reasons: string[] = [];
    if (d.mean === null || d.mean > -0.1) reasons.push('draw difference > −10 pp');
    if (c.holmP === null || c.holmP >= 0.05) reasons.push('Holm-adjusted McNemar p ≥ 0.05');
    if (d.high === null || d.high >= 0) reasons.push('stratified CI upper bound ≥ 0');
    if (m === undefined || b === undefined) reasons.push('missing metrics');
    else {
      if (m.failed > 0) reasons.push('failures');
      if ((m.earlyWinRate ?? 0) > Math.max(0.01, (b.earlyWinRate ?? 0) + 0.01))
        reasons.push('early-win guardrail');
      const f = m.firstPlayerDecisiveWinRate;
      if (f === null || f < 0.4 || f > 0.6) reasons.push('first-player guardrail (40–60 %)');
      if ((m.formationScoreRange ?? 1) > (b.formationScoreRange ?? 0) + 0.1)
        reasons.push('formation range guardrail');
    }
    return { code: c.code, rulesetId: c.rulesetId, passes: reasons.length === 0, reasons };
  });
}

const pct = (x: number | null | undefined) =>
  x === null || x === undefined ? '—' : `${(100 * x).toFixed(1)}%`;
const num = (x: number | null | undefined, d = 2) =>
  x === null || x === undefined ? '—' : x.toFixed(d);

export function markdown(a: ReturnType<typeof analyse>): string {
  const codes = Object.keys(a.metrics);
  const row = (name: string, f: (m: ReturnType<typeof rulesetMetrics>) => string) =>
    `| ${name} | ${codes.map((c) => f(a.metrics[c] as ReturnType<typeof rulesetMetrics>)).join(' | ')} |`;
  const lines = [
    `| metric | ${codes.join(' | ')} |`,
    `|---|${codes.map(() => '---:').join('|')}|`,
    row('attempted / completed / failed', (m) => `${m.attempted} / ${m.completed} / ${m.failed}`),
    row('draw rate', (m) => pct(m.drawRate)),
    row(
      'no-progress / turn-limit draws',
      (m) => `${pct(m.noProgressDrawRate)} / ${pct(m.turnLimitDrawRate)}`,
    ),
    row('KK / BC / AE / LKT', (m) =>
      ['KING_KILLED', 'BASE_CAPTURED', 'ARMY_ELIMINATED', 'LONE_KING_TIMEOUT']
        .map((k) => m.winReasons[k] ?? 0)
        .join(' / '),
    ),
    row('first-player match score', (m) => pct(m.firstPlayerMatchScore)),
    row('first-player decisive win rate', (m) => pct(m.firstPlayerDecisiveWinRate)),
    row('early wins (≤ 4 turns)', (m) => pct(m.earlyWinRate)),
    row(
      'formation score range / max matchup',
      (m) => `${pct(m.formationScoreRange)} / ${pct(m.maxMatchupScore)}`,
    ),
    row(
      'turns mean / median / P95',
      (m) => `${num(m.turns.mean, 1)} / ${num(m.turns.median, 0)} / ${num(m.turns.p95, 0)}`,
    ),
    row('first HP damage turn', (m) => num(m.firstHpDamageTurnMean)),
    row('HP damage per AP (aggregate)', (m) => num(m.hpDamagePerAp, 3)),
    row('damage-turn ratio', (m) => pct(m.damageTurnRatio)),
    row('repetition rate', (m) => pct(m.repetitionRate)),
    row('AP utilization', (m) => pct(m.apUtilization)),
    row(
      'volley excl / opp / conv',
      (m) =>
        `${m.cards.ARROW_VOLLEY.exclusive} / ${m.cards.ARROW_VOLLEY.exclusiveOpportunities} / ${m.cards.ARROW_VOLLEY.converted}`,
    ),
    row(
      'volley HP dmg / kills / imm. wins',
      (m) =>
        `${m.cards.ARROW_VOLLEY.hpDamage} / ${m.cards.ARROW_VOLLEY.kills} / ${m.cards.ARROW_VOLLEY.immediateWins}`,
    ),
    row(
      'charge excl / opp / conv',
      (m) =>
        `${m.cards.CAVALRY_CHARGE.exclusive} / ${m.cards.CAVALRY_CHARGE.exclusiveOpportunities} / ${m.cards.CAVALRY_CHARGE.converted}`,
    ),
    row(
      'charge HP dmg / kills / imm. wins',
      (m) =>
        `${m.cards.CAVALRY_CHARGE.hpDamage} / ${m.cards.CAVALRY_CHARGE.kills} / ${m.cards.CAVALRY_CHARGE.immediateWins}`,
    ),
    row('lone-king matches', (m) => pct(m.loneKing.loneKingMatchRate)),
    row(
      'first lone turn / turns as lone',
      (m) => `${num(m.loneKing.firstLoneTurnMean, 1)} / ${num(m.loneKing.loneTurnsMean, 1)}`,
    ),
    row(
      'lone seat won / drew / lost (auto)',
      (m) =>
        `${m.loneKing.loneSeatWon} / ${m.loneKing.loneSeatDrew} / ${m.loneKing.loneSeatLost} (${m.loneKing.loneSeatAutoLoss})`,
    ),
    row('draws with a lone king', (m) => pct(m.loneKing.drawsWithLoneKingShare)),
    row(
      'invalid / violations / failures',
      (m) => `${m.gates.invalidActions} / ${m.gates.budgetViolations} / ${m.gates.otherFailures}`,
    ),
    '',
    '| vs A0 | pairs (completed) | Δdraw [95 % strat. CI] | draw→dec / dec→draw | McNemar p | Holm p | conversion: lone rule / KK+BC | Δturns | ΔfirstDmg | Δaggr. dmg/AP |',
    '|---|---:|---|---|---:|---:|---|---:|---:|---:|',
    ...a.comparisons.map((c) => {
      const p = c.paired;
      return `| ${c.code} | ${p.matchedPairs} (${p.completedPairs}) | ${num((p.drawRateDifference.mean ?? NaN) * 100, 1)} pp [${num((p.drawRateDifference.low ?? NaN) * 100, 1)}, ${num((p.drawRateDifference.high ?? NaN) * 100, 1)}] | ${p.drawToDecisive} / ${p.decisiveToDraw} | ${p.mcnemarP === null ? 'N/A' : p.mcnemarP.toPrecision(3)} | ${c.holmP === null ? (a.family.includes(c.code) ? 'N/A' : 'exploratory') : c.holmP.toPrecision(3)} | ${c.conversion.byLoneKingRule} / ${c.conversion.byKingOrBase} | ${num(p.turnsDifference.mean, 2)} | ${num(p.firstDamageTurnDifference.mean, 2)} | ${num(p.aggregateHpDamagePerAp.mean, 3)} |`;
    }),
  ];
  return lines.join('\n');
}

function main(): void {
  const args = process.argv.slice(2);
  const get = (f: string) => {
    const i = args.indexOf(f);
    return i < 0 ? null : (args[i + 1] ?? null);
  };
  const dir = get('--run');
  if (dir === null) throw new Error('--run <expDir>');
  const run = loadRun(dir);
  const baseDir = get('--baseline-run');
  const family = (get('--family') ?? '').split(',').filter((x) => x.length > 0);
  const a = analyse(run, family, baseDir === null ? run : loadRun(baseDir));
  const select = get('--select');
  const selection =
    select === 'screening'
      ? selectScreening(a)
      : select === 'confirmation'
        ? selectConfirmation(a)
        : null;
  const perf = readJson(join(dir, 'performance.json')) as Record<string, unknown>;
  const out = {
    run: {
      dir,
      manifestHash: run.manifestHash,
      configHash: run.configHash,
      results: run.results.length,
    },
    multiplicity: {
      method: family.length > 0 ? 'HOLM' : 'NONE (exploratory)',
      family,
      note: 'Tests outside the family are exploratory (BALANCE_EXPERIMENT_PLAN.md §7).',
    },
    bootstrap: 'STRATIFIED_BY_CELL (formation matchup), 4000 iterations, seed 20261210',
    metrics: a.metrics,
    comparisons: a.comparisons.map((c) => ({
      code: c.code,
      rulesetId: c.rulesetId,
      holmP: c.holmP,
      conversion: c.conversion,
      paired: c.paired,
    })),
    selection,
    performance: {
      wallMs: perf['wallMs'],
      matchesPerSecond: perf['matchesPerSecond'],
      matchRuntimeMs: perf['matchRuntimeMs'],
      workers: perf['workers'],
    },
  };
  assertFiniteReport(out);
  const o = get('--out');
  if (o !== null) writeJson(o, out);
  const md =
    markdown(a) +
    (selection === null ? '' : `\n\nSelection: ${JSON.stringify(selection, null, 1)}\n`);
  const mdOut = get('--md');
  if (mdOut !== null) writeFileSync(mdOut, `${md}\n`);
  process.stdout.write(`${md}\n`);
}

if (process.argv[1]?.endsWith('balance-report.ts') === true) main();

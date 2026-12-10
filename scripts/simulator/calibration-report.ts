/**
 * Phase 1D.3a calibration comparison: policy metrics + CRN-paired comparison
 * of each variant against the baseline (pairing key = case id, identical seeds
 * across variants). Reads the VALIDATED stored results (same loader as resume /
 * report). Writes JSON and prints a compact table.
 *
 *   npx tsx scripts/simulator/calibration-report.ts --base <label>=<expDir> --variant <label>=<expDir> [...] --out <file.json>
 */
import { join } from 'node:path';
import type { MatchSimulationResult } from '../../src/game/simulator/match-runner';
import {
  pairedComparison,
  policyMetrics,
  type PolicyMetrics,
} from '../../src/game/simulator/statistics/engagement-summary';
import { loadPartialResults } from './checkpoint';
import { loadExperiment, rulesetMap } from './batch-runner';
import { readJson, writeJson } from './io';

export function loadRun(dir: string): MatchSimulationResult[] {
  const rc = readJson(join(dir, 'resolved-config.json')) as { raw: unknown };
  const { manifest, parsed } = loadExperiment({ config: rc.raw });
  const { results } = loadPartialResults(dir, manifest, { rulesById: rulesetMap(parsed) });
  return [...results.entries()].sort(([a], [b]) => a - b).map(([, r]) => r);
}

/** Hard-gate facts (AI_CALIBRATION_PLAN.md §5) observable in results. */
export function gates(rs: readonly MatchSimulationResult[]) {
  const status = (s: string) => rs.filter((r) => r.status === s).length;
  const eng = rs.filter((r) => r.engagement !== undefined);
  const sum = (k: 'movesExposingKing' | 'moves') =>
    eng.reduce(
      (s, r) => s + (r.engagement?.seats[0][k] ?? 0) + (r.engagement?.seats[1][k] ?? 0),
      0,
    );
  return {
    invalidActions: status('INVALID_ACTION'),
    budgetViolations: rs.reduce((s, r) => s + r.budget[0].violations + r.budget[1].violations, 0),
    surrenders:
      rs.filter((r) => r.result?.reason === 'SURRENDER').length +
      rs.filter((r) => /surrender/i.test(r.failure?.reason ?? '')).length,
    formationMismatch: status('EXPERIMENT_CONFIGURATION_MISMATCH'),
    otherFailures: rs.filter((r) => r.status !== 'COMPLETED').length,
    movesExposingKingRatio: sum('moves') > 0 ? sum('movesExposingKing') / sum('moves') : null,
  };
}

function main(): void {
  const args = process.argv.slice(2);
  const pairs = (flag: string) =>
    args
      .flatMap((a, i) => (a === `--${flag}` ? [args[i + 1] ?? ''] : []))
      .map((x) => {
        const [label, dir] = x.split('=');
        return { label: label ?? '', dir: dir ?? '' };
      });
  const base = pairs('base')[0];
  if (base === undefined) throw new Error('--base label=dir');
  const variants = pairs('variant');
  const baseRs = loadRun(base.dir);
  const runs = [{ ...base, rs: baseRs }, ...variants.map((v) => ({ ...v, rs: loadRun(v.dir) }))];
  const metrics: Record<string, PolicyMetrics & { gates: ReturnType<typeof gates> }> = {};
  for (const r of runs) metrics[r.label] = { ...policyMetrics(r.rs), gates: gates(r.rs) };
  const paired: Record<string, ReturnType<typeof pairedComparison>> = {};
  for (const v of runs.slice(1)) paired[v.label] = pairedComparison(baseRs, v.rs, (r) => r.caseId);
  const o = args[args.indexOf('--out') + 1];
  if (args.includes('--out') && o !== undefined)
    writeJson(o, { base: base.label, metrics, paired });
  const f = (x: number | null | undefined, d = 3) =>
    x === null || x === undefined ? '—' : x.toFixed(d);
  const pct = (x: number | null | undefined) =>
    x === null || x === undefined ? '—' : `${(100 * x).toFixed(1)}%`;
  const rows: [string, (m: (typeof metrics)[string]) => string][] = [
    ['matches (completed)', (m) => `${m.attempted} (${m.completed})`],
    ['draw rate', (m) => pct(m.drawRate)],
    ['no-progress draw rate', (m) => pct(m.noProgressDrawRate)],
    ['turn-limit draw rate', (m) => pct(m.turnLimitDrawRate)],
    ['king kills / base captures', (m) => `${m.kingKills} / ${m.baseCaptures}`],
    ['first HP damage turn (mean)', (m) => f(m.firstHpDamageTurnMean, 2)],
    ['HP damage per AP', (m) => f(m.hpDamagePerAp)],
    ['damage-producing turn ratio', (m) => pct(m.damageTurnRatio)],
    ['legal attack unused (turns)', (m) => pct(m.legalAttackUnusedTurnRatio)],
    ['repetition rate (turn starts)', (m) => pct(m.repetitionRate)],
    ['REPETITIVE_BOARD draws', (m) => pct(m.repetitiveBoardDrawRate)],
    ['AP utilization', (m) => pct(m.apUtilization)],
    ['average turns', (m) => f(m.averageTurns, 2)],
    ['move reversal ratio', (m) => pct(m.moveReversalRatio)],
    ['attack-creating moves', (m) => pct(m.attackCreatingMoveRatio)],
    ['moves exposing king', (m) => pct(m.gates.movesExposingKingRatio)],
    ['exclusive utilization', (m) => pct(m.exclusiveUtilization)],
    [
      'ARROW_VOLLEY excl / opp / conv',
      (m) =>
        `${m.arrowVolley.exclusivePlays} / ${m.arrowVolley.exclusiveOpportunities} / ${m.arrowVolley.converted}`,
    ],
    ['budget exhaustions', (m) => String(m.budgetExhaustions)],
    [
      'invalid / violations / surrenders / mismatch / failures',
      (m) =>
        `${m.gates.invalidActions} / ${m.gates.budgetViolations} / ${m.gates.surrenders} / ${m.gates.formationMismatch} / ${m.gates.otherFailures}`,
    ],
  ];
  const labels = runs.map((r) => r.label);
  process.stdout.write(
    `| metric | ${labels.join(' | ')} |\n|---|${labels.map(() => '---:').join('|')}|\n`,
  );
  for (const [name, fn] of rows)
    process.stdout.write(
      `| ${name} | ${labels.map((l) => fn(metrics[l] as (typeof metrics)[string])).join(' | ')} |\n`,
    );
  for (const [l, p] of Object.entries(paired)) {
    process.stdout.write(
      `\n[paired vs ${base.label}] ${l}: pairs ${p.pairs}; draw→decisive ${p.drawToDecisive}, decisive→draw ${p.decisiveToDraw}, McNemar p=${p.mcnemarP.toFixed(4)}; Δdraw ${f(p.drawRateDifference.mean)} [${f(p.drawRateDifference.low)}, ${f(p.drawRateDifference.high)}]; Δturns ${f(p.turnsDifference.mean, 2)} [${f(p.turnsDifference.low, 2)}, ${f(p.turnsDifference.high, 2)}]; ΔfirstDmg ${f(p.firstDamageTurnDifference.mean, 2)}; Δdmg/AP ${f(p.hpDamagePerApDifference.mean)} [${f(p.hpDamagePerApDifference.low)}, ${f(p.hpDamagePerApDifference.high)}]; Δrepetition ${f(p.repetitionDifference.mean)}; same winner ${p.sameWinner}, winner changed ${p.winnerChanged}\n  transitions ${JSON.stringify(p.transitions)}\n`,
    );
  }
}

if (process.argv[1]?.endsWith('calibration-report.ts') === true) main();

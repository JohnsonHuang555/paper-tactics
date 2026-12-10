/**
 * Phase 1D.3a calibration comparison: policy metrics + CRN-paired comparison
 * of each variant against the baseline. Reads the VALIDATED stored results
 * (same loader as resume / report) together with their manifests, and pairs
 * them through an explicit pairing contract (statistics/pairing.ts, 1D.3a.1
 * F01 / F02): seeds and control variables are verified, duplicate / missing
 * pairs are reported. STRICT by default (any finding → error); `--partial`
 * allows an exploratory report that is labelled as such. Writes JSON and
 * prints a compact table.
 *
 *   npx tsx scripts/simulator/calibration-report.ts --base <label>=<expDir> --variant <label>=<expDir> [...]
 *       [--contract policy|ruleset] [--partial] [--out <file.json>]
 */
import { join } from 'node:path';
import type { ExperimentManifest } from '../../src/game/simulator/experiment-manifest';
import type { MatchSimulationResult } from '../../src/game/simulator/match-runner';
import {
  assertFiniteReport,
  pairedComparison,
  policyMetrics,
  type PolicyMetrics,
} from '../../src/game/simulator/statistics/engagement-summary';
import {
  pairRuns,
  POLICY_COMPARISON,
  RULESET_COMPARISON,
  type PairingMode,
} from '../../src/game/simulator/statistics/pairing';
import { loadPartialResults } from './checkpoint';
import { loadExperiment, rulesetMap } from './batch-runner';
import { readJson, writeJson } from './io';

/** One stored run: its manifest (hash, config hash) and its validated results in case-index order. */
export interface LoadedRun {
  readonly dir: string;
  readonly manifest: ExperimentManifest;
  readonly manifestHash: string;
  readonly configHash: string;
  /** The experiment config exactly as stored (resolved-config.json `raw`). */
  readonly config: unknown;
  /** Validated results with their manifest case index. */
  readonly entries: readonly { readonly index: number; readonly result: MatchSimulationResult }[];
  readonly results: readonly MatchSimulationResult[];
}

export function loadRun(dir: string): LoadedRun {
  const rc = readJson(join(dir, 'resolved-config.json')) as { raw: unknown };
  const { manifest, parsed } = loadExperiment({ config: rc.raw });
  const { results } = loadPartialResults(dir, manifest, { rulesById: rulesetMap(parsed) });
  const entries = [...results.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, result]) => ({ index, result }));
  return {
    dir,
    manifest,
    manifestHash: manifest.manifestHash,
    configHash: manifest.configHash,
    config: rc.raw,
    entries,
    results: entries.map((e) => e.result),
  };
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
  const ci = args.indexOf('--contract');
  const contractName = ci < 0 ? 'policy' : args[ci + 1];
  if (contractName !== 'policy' && contractName !== 'ruleset')
    throw new Error('--contract policy|ruleset');
  const contract = contractName === 'policy' ? POLICY_COMPARISON : RULESET_COMPARISON;
  const mode: PairingMode = args.includes('--partial') ? 'PARTIAL' : 'STRICT';
  const baseRun = loadRun(base.dir);
  const runs = [{ ...base, run: baseRun }, ...variants.map((v) => ({ ...v, run: loadRun(v.dir) }))];
  const metrics: Record<string, PolicyMetrics & { gates: ReturnType<typeof gates> }> = {};
  for (const r of runs)
    metrics[r.label] = { ...policyMetrics(r.run.results), gates: gates(r.run.results) };
  const paired: Record<string, ReturnType<typeof pairedComparison>> = {};
  for (const v of runs.slice(1))
    paired[v.label] = pairedComparison(pairRuns(baseRun, v.run, contract, mode));
  const out = {
    base: base.label,
    runs: Object.fromEntries(
      runs.map((r) => [
        r.label,
        {
          dir: r.dir,
          manifestHash: r.run.manifestHash,
          configHash: r.run.configHash,
          results: r.run.results.length,
        },
      ]),
    ),
    metrics,
    paired,
  };
  assertFiniteReport(out);
  const o = args[args.indexOf('--out') + 1];
  if (args.includes('--out') && o !== undefined) writeJson(o, out);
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
    ['HP damage per AP (aggregate Σ/Σ)', (m) => f(m.hpDamagePerAp)],
    ['damage-producing turn ratio', (m) => pct(m.damageTurnRatio)],
    [
      'basic attack unused (turns with a legal BASIC_ATTACK)',
      (m) => pct(m.basicAttackUnusedTurnRatio),
    ],
    ['repetition rate (turn starts)', (m) => pct(m.repetitionRate)],
    ['REPETITIVE_BOARD draws', (m) => pct(m.repetitiveBoardDrawRate)],
    ['AP utilization', (m) => pct(m.apUtilization)],
    ['average turns', (m) => f(m.averageTurns, 2)],
    ['basic move reversal ratio', (m) => pct(m.basicMoveReversalRatio)],
    ['basic moves creating a basic attack', (m) => pct(m.basicMovesCreatingAttackRatio)],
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
      `\n[paired vs ${base.label}] ${l} — ${p.evidence}\n  pairing: ${p.pairing.contract.kind} ${p.pairing.mode}; expected ${p.pairing.expectedPairs}, matched ${p.matchedPairs}, completed ${p.completedPairs}, failed ${p.failedPairs}; unmatched ${p.pairing.unmatchedBaseline.length}/${p.pairing.unmatchedCandidate.length}, duplicate keys ${p.pairing.duplicateBaselineKeys.length}/${p.pairing.duplicateCandidateKeys.length}, missing results ${p.pairing.missingBaselineResults.length}/${p.pairing.missingCandidateResults.length}, identity mismatches ${p.pairing.identityMismatches.length}; identity ${p.pairing.pairingIdentity.slice(0, 16)}…; compared ${p.pairing.comparedVariables.join(', ') || '(none)'}\n  draw→decisive ${p.drawToDecisive}, decisive→draw ${p.decisiveToDraw}, McNemar p=${p.mcnemarP === null ? 'N/A' : p.mcnemarP.toPrecision(4)} (log10 ${p.mcnemarLog10P === null ? 'N/A' : p.mcnemarLog10P.toFixed(3)}); Δdraw ${f(p.drawRateDifference.mean)} [${f(p.drawRateDifference.low)}, ${f(p.drawRateDifference.high)}] n=${p.drawRateDifference.n}; Δturns ${f(p.turnsDifference.mean, 2)} [${f(p.turnsDifference.low, 2)}, ${f(p.turnsDifference.high, 2)}] n=${p.turnsDifference.n}; ΔfirstDmg ${f(p.firstDamageTurnDifference.mean, 2)} n=${p.firstDamageTurnDifference.n}; Δmean-of-match dmg/AP ${f(p.meanMatchHpDamagePerApDifference.mean)} [${f(p.meanMatchHpDamagePerApDifference.low)}, ${f(p.meanMatchHpDamagePerApDifference.high)}] n=${p.meanMatchHpDamagePerApDifference.n}; Δaggregate dmg/AP ${f(p.aggregateHpDamagePerAp.mean)} [${f(p.aggregateHpDamagePerAp.low)}, ${f(p.aggregateHpDamagePerAp.high)}] n=${p.aggregateHpDamagePerAp.n}; Δrepetition ${f(p.repetitionDifference.mean)} n=${p.repetitionDifference.n}; same winner ${p.sameWinner}, winner changed ${p.winnerChanged}\n  transitions ${JSON.stringify(p.transitions)}\n`,
    );
  }
}

if (process.argv[1]?.endsWith('calibration-report.ts') === true) main();

/** Writes the experiment report directory (Phase 1D.2 §34). Large outputs are streamed line by line. */
import { renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ExperimentManifest,
  ManifestCase,
} from '../../src/game/simulator/experiment-manifest';
import type { Ruleset } from '../../src/game/config/ruleset';
import { hashJson } from '../../src/game/simulator/hash';
import type { MatchSimulationResult } from '../../src/game/simulator/match-runner';
import { assertValidResults } from '../../src/game/simulator/result-validation';
import {
  cardCsv,
  drawCsv,
  matchupCsv,
  PILOT_BANNER,
  resultLine,
  sideCsv,
  summaryMarkdown,
} from '../../src/game/simulator/report';
import { aggregate, type ExperimentSummary } from '../../src/game/simulator/statistics/aggregate';
import { LineAppender, writeAtomic, writeJson } from './io';

/** Digest over every case digest in manifest order: equal digests ⇔ identical deterministic results. */
export function resultsDigest(
  results: readonly MatchSimulationResult[],
  manifest: ExperimentManifest,
): string {
  const byId = new Map(results.map((r) => [r.caseId, r.digest]));
  return hashJson(
    manifest.cases.filter((c) => byId.has(c.caseId)).map((c) => [c.caseId, byId.get(c.caseId)]),
  );
}

export interface WrittenReport {
  readonly summary: ExperimentSummary;
  readonly resultsDigest: string;
}

export function writeReport(
  dir: string,
  manifest: ExperimentManifest,
  results: ReadonlyMap<number, MatchSimulationResult>,
  title: string,
  pilot: boolean,
  rulesById?: ReadonlyMap<string, Ruleset>,
): WrittenReport {
  // Aggregate input boundary (Phase 1D.2a F02): a corrupt result never reaches the statistics.
  assertValidResults(results, manifest, rulesById);
  const sorted = [...results.entries()].sort(([a], [b]) => a - b);
  const tmp = join(dir, 'match-results.jsonl.tmp');
  rmSync(tmp, { force: true }); // never append to a stale temp file
  const out = new LineAppender(tmp);
  for (const [i, r] of sorted) out.append(resultLine(manifest.cases[i] as ManifestCase, r));
  out.close();
  renameSync(tmp, join(dir, 'match-results.jsonl')); // streamed, then atomically published
  const list = sorted.map(([, r]) => r);
  const summary = aggregate(manifest, list);
  const digest = resultsDigest(list, manifest);
  writeJson(join(dir, 'summary.json'), { ...summary, resultsDigest: digest });
  writeAtomic(
    join(dir, 'summary.md'),
    summaryMarkdown(summary, manifest, title, pilot ? PILOT_BANNER : null) +
      `\n_Results digest: \`${digest}\`_\n`,
  );
  writeAtomic(join(dir, 'matchup-matrix.csv'), matchupCsv(summary));
  writeAtomic(join(dir, 'formation-summary.csv'), sideCsv(summary, 'formations'));
  writeAtomic(join(dir, 'strategy-summary.csv'), sideCsv(summary, 'strategies'));
  writeAtomic(join(dir, 'card-usage.csv'), cardCsv(summary));
  writeAtomic(join(dir, 'draw-diagnostics.csv'), drawCsv(summary));
  return { summary, resultsDigest: digest };
}

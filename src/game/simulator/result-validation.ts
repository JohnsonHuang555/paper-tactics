/**
 * Runtime validation of a stored or received `MatchSimulationResult`
 * (Phase 1D.2a F02). A JSON value is only accepted as a result of a manifest
 * case when
 *
 *   - its identity matches the case (case id, match id, ruleset id + content
 *     hash) and the manifest (engine / random / AI policy versions);
 *   - its structure is a legal result (known status; COMPLETED ⇔ a formal
 *     WIN / DRAW result with a legal reason / winner, a first seat equal to the
 *     manifest's plan, no failure record and no budget violation; a failure
 *     status never carries a WIN / DRAW result);
 *   - its statistics are well formed (finite, non-negative, safe integers
 *     where counts are expected; budget summaries complete; per-match and
 *     per-seat AP conservation granted = spent + forfeited + unused at finish;
 *     report ↔ result agreement);
 *   - its digest equals the digest RE-COMPUTED from its own content with the
 *     runner's `computeResultDigest` (never "two stored digests agree").
 *
 * Used at every trust boundary: checkpoint loading, worker result
 * acceptance, report loading and the report writer (aggregate input). Not
 * used per game action. A recomputed digest detects inconsistent content; it
 * is NOT a cryptographic signature and cannot prove where a result came from.
 */
import type { ExperimentManifest, ManifestCase } from './experiment-manifest';
import {
  computeResultDigest,
  SIMULATION_STATUSES,
  type MatchSimulationResult,
} from './match-runner';

export interface ResultExpectation {
  readonly case: ManifestCase;
  readonly manifest: Pick<
    ExperimentManifest,
    'engineVersion' | 'engineRandomVersion' | 'aiPolicyVersion' | 'rulesets'
  >;
}

export type ResultValidation =
  | { readonly ok: true; readonly result: MatchSimulationResult }
  | { readonly ok: false; readonly issues: readonly string[] };

const WIN_REASONS = new Set(['KING_KILLED', 'BASE_CAPTURED', 'SURRENDER', 'AFK']);
const DRAW_REASONS = new Set(['DRAW_NO_PROGRESS', 'DRAW_TURN_LIMIT']);
const BUDGET_REASONS = new Set([
  'NONE',
  'MAX_EVALUATED_CANDIDATES',
  'MAX_EXPANDED_NODES',
  'MAX_GENERATED_CANDIDATES',
  'MAX_CARD_DRY_RUNS',
]);
const MAX_WORK_KEYS = [
  'generated',
  'dryRuns',
  'evaluated',
  'expanded',
  'depth',
  'immediateWinChecks',
] as const;
const RESULT_KEYS = [
  'schemaVersion',
  'caseId',
  'matchId',
  'status',
  'failure',
  'result',
  'firstSeat',
  'playerTurns',
  'decisions',
  'deploymentDecisions',
  'systemCommands',
  'formation',
  'report',
  'budget',
  'versions',
  'detailedDecisions',
  'digest',
];
const HEX64 = /^[0-9a-f]{64}$/;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isSeat = (v: unknown): v is 0 | 1 => v === 0 || v === 1;

/** Validate `value` as the result of `exp.case`. Never throws. */
export function validateSimulationResult(value: unknown, exp: ResultExpectation): ResultValidation {
  const issues: string[] = [];
  const at = `result ${exp.case.caseId}`;
  const bad = (msg: string) => {
    issues.push(`${at}: ${msg}`);
  };
  if (!isRecord(value)) return { ok: false, issues: [`${at}: not an object`] };
  const r = value;
  for (const k of Object.keys(r)) if (!RESULT_KEYS.includes(k)) bad(`unknown field ${k}`);
  for (const k of RESULT_KEYS) if (!(k in r)) bad(`missing field ${k}`);
  if (issues.length > 0) return { ok: false, issues };

  // ---------- identity
  if (r['schemaVersion'] !== 1) bad('unsupported schemaVersion');
  if (r['caseId'] !== exp.case.caseId) bad(`case id ${String(r['caseId'])} ≠ manifest`);
  if (r['matchId'] !== exp.case.matchId) bad(`match id ${String(r['matchId'])} ≠ manifest`);
  const v = r['versions'];
  const rsHash = exp.manifest.rulesets.find((x) => x.id === exp.case.rulesetId)?.hash;
  if (!isRecord(v)) bad('versions: not an object');
  else {
    if (v['rulesetId'] !== exp.case.rulesetId) bad('ruleset id ≠ manifest');
    if (rsHash === undefined || v['rulesetHash'] !== rsHash) bad('ruleset hash ≠ manifest');
    if (v['engine'] !== exp.manifest.engineVersion) bad('engine version ≠ manifest');
    if (v['engineRandom'] !== exp.manifest.engineRandomVersion)
      bad('engine random version ≠ manifest');
    if (v['aiPolicy'] !== exp.manifest.aiPolicyVersion) bad('AI policy version ≠ manifest');
    if (Object.keys(v).length !== 5) bad('versions: unexpected fields');
  }

  // ---------- result structure
  const status = r['status'];
  if (typeof status !== 'string' || !(SIMULATION_STATUSES as readonly string[]).includes(status))
    bad(`unknown status ${String(status)}`);
  const completed = status === 'COMPLETED';
  const result = r['result'];
  if (completed) {
    if (!isRecord(result)) bad('COMPLETED without a formal result');
    else if (result['kind'] === 'WIN') {
      if (!isSeat(result['winner'])) bad('illegal winner seat');
      if (!WIN_REASONS.has(String(result['reason']))) bad('illegal win reason');
      if (Object.keys(result).length !== 3) bad('result: unexpected fields');
    } else if (result['kind'] === 'DRAW') {
      if (!DRAW_REASONS.has(String(result['reason']))) bad('illegal draw reason');
      if (Object.keys(result).length !== 2) bad('result: unexpected fields');
    } else bad('result kind must be WIN or DRAW');
    if (r['failure'] !== null) bad('COMPLETED with a failure record');
    if (!isSeat(r['firstSeat'])) bad('COMPLETED with an illegal first seat');
    else if (r['firstSeat'] !== exp.case.expectedFirstSeat)
      bad('first seat differs from the manifest plan');
  } else {
    if (result !== null) bad(`failure status ${String(status)} with a WIN / DRAW result`);
    const f = r['failure'];
    if (!isRecord(f)) bad('failure status without a failure record');
    else if (
      typeof f['reason'] !== 'string' ||
      typeof f['phase'] !== 'string' ||
      !isCount(f['lastAcceptedStateVersion'])
    )
      bad('malformed failure record');
    if (r['firstSeat'] !== null && !isSeat(r['firstSeat'])) bad('illegal first seat');
  }

  // ---------- counters
  if (!isCount(r['playerTurns'])) bad('playerTurns: not a non-negative safe integer');
  const d = r['decisions'];
  if (!Array.isArray(d) || d.length !== 2 || !d.every(isCount)) bad('decisions: malformed');
  if (!isCount(r['deploymentDecisions'])) bad('deploymentDecisions: malformed');
  if (!isCount(r['systemCommands'])) bad('systemCommands: malformed');
  const fm = r['formation'];
  if (fm !== null && (!Array.isArray(fm) || fm.length !== 2 || !fm.every(isRecord)))
    bad('formation: malformed');
  if (completed && Array.isArray(fm) && fm.some((x) => isRecord(x) && x['verified'] !== true))
    bad('COMPLETED with an unverified formation');
  const dd = r['detailedDecisions'];
  if (dd !== null && !Array.isArray(dd)) bad('detailedDecisions: malformed');

  // ---------- budget
  const b = r['budget'];
  if (!Array.isArray(b) || b.length !== 2) bad('budget: must hold two seat summaries');
  else
    b.forEach((s: unknown, seat) => {
      const w = `budget[${seat}]`;
      if (!isRecord(s)) {
        bad(`${w}: not an object`);
        return;
      }
      for (const k of ['checkedDecisions', 'exhaustions', 'violations'])
        if (!isCount(s[k])) bad(`${w}.${k}: malformed`);
      const er = s['exhaustionReasons'];
      if (
        !isRecord(er) ||
        !Object.entries(er).every(([k, n]) => BUDGET_REASONS.has(k) && isCount(n))
      )
        bad(`${w}.exhaustionReasons: malformed`);
      const mw = s['maxWork'];
      if (!isRecord(mw) || !MAX_WORK_KEYS.every((k) => isCount(mw[k])))
        bad(`${w}.maxWork: malformed`);
      if (completed && s['violations'] !== 0) bad(`${w}: COMPLETED with a budget violation`);
      return undefined;
    });

  // ---------- analytics
  const rep = r['report'];
  if (completed && !isRecord(rep)) bad('COMPLETED without analytics');
  if (isRecord(rep)) validateReport(rep, r, completed, bad);

  // ---------- digest (recomputed from the content, never trusted)
  const digest = r['digest'];
  if (typeof digest !== 'string' || !HEX64.test(digest)) bad('digest: not a SHA-256 hex string');
  if (issues.length > 0) return { ok: false, issues };
  const result_ = r as unknown as MatchSimulationResult;
  if (computeResultDigest(result_) !== digest)
    return { ok: false, issues: [`${at}: digest does not match the recomputed content digest`] };
  return { ok: true, result: result_ };
}

function validateReport(
  rep: Record<string, unknown>,
  r: Record<string, unknown>,
  completed: boolean,
  bad: (m: string) => void,
): void {
  const t = rep['totals'];
  const seats = rep['seats'];
  if (!isRecord(t)) {
    bad('report.totals: malformed');
    return;
  }
  if (!Array.isArray(seats) || seats.length !== 2 || !seats.every(isRecord)) {
    bad('report.seats: malformed');
    return;
  }
  for (const [k, val] of Object.entries(t)) {
    if (k === 'apUtilization' || k === 'apUtilizationCompletedTurns') {
      if (val !== null && !(typeof val === 'number' && val >= 0 && val <= 1))
        bad(`report.totals.${k}: not a ratio`);
    } else if (k.startsWith('first')) {
      if (val !== null && !isCount(val)) bad(`report.totals.${k}: malformed`);
    } else if (k === 'noProgressRuns') {
      if (!Array.isArray(val) || !val.every(isCount))
        bad('report.totals.noProgressRuns: malformed');
    } else if (!isCount(val)) bad(`report.totals.${k}: not a non-negative safe integer`);
  }
  const conserved = (o: Record<string, unknown>) =>
    o['apGranted'] ===
    Number(o['apSpent']) + Number(o['apForfeited']) + Number(o['apUnusedAtFinish']);
  if (!conserved(t)) bad('report: AP not conserved (granted ≠ spent + forfeited + unused)');
  seats.forEach((s: Record<string, unknown>, i) => {
    for (const [k, val] of Object.entries(s)) {
      if (isRecord(val)) {
        if (!Object.values(val).every(isCount)) bad(`report.seats[${i}].${k}: malformed`);
      } else if (!isCount(val)) bad(`report.seats[${i}].${k}: not a non-negative safe integer`);
    }
    if (!conserved(s)) bad(`report.seats[${i}]: AP not conserved`);
  });
  for (const k of ['apGranted', 'apSpent', 'decisions'] as const) {
    if (Number(seats[0]?.[k]) + Number(seats[1]?.[k]) !== t[k])
      bad(`report: seat ${k} do not sum to the total`);
  }
  const d = r['decisions'];
  if (completed && Array.isArray(d) && Number(d[0]) + Number(d[1]) !== t['decisions'])
    bad('report: decisions differ from the result');
  if (completed) {
    if (JSON.stringify(rep['result']) !== JSON.stringify(r['result']))
      bad('report.result differs from the result');
    if (rep['firstSeat'] !== r['firstSeat']) bad('report.firstSeat differs from the result');
    if (rep['playerTurns'] !== r['playerTurns']) bad('report.playerTurns differs from the result');
  }
  if (!isRecord(rep['cards'])) bad('report.cards: malformed');
  if (!Array.isArray(rep['drawSignals'])) bad('report.drawSignals: malformed');
  return undefined;
}

/** Validate every result against its manifest case; throws with all issues (first 20). */
export function assertValidResults(
  results: Iterable<readonly [number, unknown]>,
  manifest: ExperimentManifest,
): void {
  const issues: string[] = [];
  for (const [index, value] of results) {
    const c = manifest.cases[index];
    if (c === undefined) {
      issues.push(`result for case index ${index}: not in the manifest`);
      continue;
    }
    const v = validateSimulationResult(value, { case: c, manifest });
    if (!v.ok) issues.push(...v.issues);
  }
  if (issues.length > 0)
    throw new Error(
      `invalid simulation result(s):\n  - ${issues.slice(0, 20).join('\n  - ')}${issues.length > 20 ? `\n  … ${issues.length - 20} more` : ''}`,
    );
}

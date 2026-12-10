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
import { SEAT_ENDGAME_KEYS } from '../experiment/endgame-analytics';
import { CARD_REGISTRY } from '../cards/card-registry';
import type { ExperimentManifest, ManifestCase } from './experiment-manifest';
import type { Ruleset } from '../config/ruleset';
import type { StrategyConfig } from '../ai/ai-config';
import { expectedFormation } from '../experiment/formation-verification';
import { NULLABLE_ENGAGEMENT_KEYS, SEAT_ENGAGEMENT_KEYS } from '../experiment/engagement-analytics';
import { REFERENCE_FORMATIONS } from './formations';
import {
  computeResultDigest,
  LEGAL_EXCEEDS_GENERATED,
  SIMULATION_STATUSES,
  type MatchSimulationResult,
} from './match-runner';

export interface ResultExpectation {
  readonly case: ManifestCase;
  readonly manifest: Pick<
    ExperimentManifest,
    | 'engineVersion'
    | 'engineRandomVersion'
    | 'aiPolicyVersion'
    | 'rulesets'
    | 'strategyConfigs'
    | 'allowSurrender'
  >;
  /**
   * The resolved ruleset of the case (Phase 1D.3a). When given, a COMPLETED
   * result's formation records must equal the FIXED_COMPOSITION formation the
   * engine's own `expectedFormation` builds for the manifest formation (army
   * cost under this ruleset + exact placement). Every production boundary
   * passes it; without it only the internal consistency of the records
   * (expected = actual, composition = manifest) is checked.
   */
  readonly rules?: Ruleset;
}

export type ResultValidation =
  | { readonly ok: true; readonly result: MatchSimulationResult }
  | { readonly ok: false; readonly issues: readonly string[] };

const WIN_REASONS = new Set([
  'KING_KILLED',
  'BASE_CAPTURED',
  'SURRENDER',
  'AFK',
  'ARMY_ELIMINATED', // Phase 1D.3b experimental lone-king rules
  'LONE_KING_TIMEOUT',
]);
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
/** Fields a result MAY carry (Phase 1D.3a: engagement diagnostics, when requested). */
const OPTIONAL_RESULT_KEYS = ['engagement', 'endgame'];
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
  for (const k of Object.keys(r))
    if (!RESULT_KEYS.includes(k) && !OPTIONAL_RESULT_KEYS.includes(k)) bad(`unknown field ${k}`);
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
    // experiment policy (same rules as the runner): surrender only when allowed; the
    // simulator never issues timeouts, so an AFK win cannot be a normal result
    if (isRecord(result) && result['reason'] === 'SURRENDER' && !exp.manifest.allowSurrender)
      bad('SURRENDER win although the experiment does not allow surrender');
    if (isRecord(result) && result['reason'] === 'AFK')
      bad('AFK win: the simulator never issues timeouts');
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
  validateFormation(
    r['formation'],
    completed,
    exp.case,
    exp.rules,
    bad,
    exp.manifest.strategyConfigs,
  );
  const dd = r['detailedDecisions'];
  if (dd !== null && !Array.isArray(dd)) bad('detailedDecisions: malformed');

  // ---------- budget
  const fr = r['failure'];
  validateBudget(
    r['budget'],
    String(status),
    r['decisions'],
    exp,
    isRecord(fr) && typeof fr['reason'] === 'string' ? fr['reason'] : '',
    bad,
  );

  // ---------- analytics
  const rep = r['report'];
  if (completed && !isRecord(rep)) bad('COMPLETED without analytics');
  if (isRecord(rep)) validateReport(rep, r, completed, bad);

  // ---------- engagement diagnostics (optional)
  if ('engagement' in r) validateEngagement(r['engagement'], completed, bad);
  if ('endgame' in r) validateEndgame(r['endgame'], r, bad);

  // ---------- digest (recomputed from the content, never trusted)
  const digest = r['digest'];
  if (typeof digest !== 'string' || !HEX64.test(digest)) bad('digest: not a SHA-256 hex string');
  if (issues.length > 0) return { ok: false, issues };
  const result_ = r as unknown as MatchSimulationResult;
  if (computeResultDigest(result_) !== digest)
    return { ok: false, issues: [`${at}: digest does not match the recomputed content digest`] };
  return { ok: true, result: result_ };
}

/** Phase 1D.3b endgame block: schema, keys, and relations derivable from the runner. */
function validateEndgame(v: unknown, r: Record<string, unknown>, bad: (m: string) => void): void {
  if (!isRecord(v) || !exactKeys(v, ['schemaVersion', 'seats']) || v['schemaVersion'] !== 1) {
    bad('endgame: malformed');
    return;
  }
  const seats = v['seats'];
  if (!Array.isArray(seats) || seats.length !== 2) {
    bad('endgame.seats: two seat records required');
    return;
  }
  const turns = typeof r['playerTurns'] === 'number' ? r['playerTurns'] : 0;
  const result = r['result'];
  seats.forEach((s: unknown, i) => {
    if (!isRecord(s) || !exactKeys(s, SEAT_ENDGAME_KEYS)) {
      bad(`endgame.seats[${i}]: missing or unknown fields`);
      return;
    }
    const army = s['armyAtStart'];
    const at = s['loneAtTurn'];
    const lt = s['loneTurns'];
    if (!isCount(army)) bad(`endgame.seats[${i}].armyAtStart: malformed`);
    if (at !== null && !(isCount(at) && at >= 1 && at <= turns))
      bad(`endgame.seats[${i}].loneAtTurn: must be null or a turn of the match`);
    if ((at === null) !== (lt === null))
      bad(`endgame.seats[${i}]: loneTurns must be null exactly when loneAtTurn is`);
    if (typeof at === 'number' && lt !== turns - at)
      bad(`endgame.seats[${i}].loneTurns: must equal playerTurns − loneAtTurn`);
    if (army === 0 && at !== null) bad(`endgame.seats[${i}]: a King-only army cannot become lone`);
    // the experimental lone-king wins name a seat that became a lone king
    if (
      isRecord(result) &&
      (result['reason'] === 'ARMY_ELIMINATED' || result['reason'] === 'LONE_KING_TIMEOUT') &&
      result['winner'] !== i &&
      at === null
    )
      bad(`endgame.seats[${i}]: lost by ${result['reason']} without becoming a lone king`);
  });
}

function validateEngagement(v: unknown, completed: boolean, bad: (m: string) => void): void {
  if (!isRecord(v) || !exactKeys(v, ['schemaVersion', 'seats']) || v['schemaVersion'] !== 1) {
    bad('engagement: malformed');
    return;
  }
  const seats = v['seats'];
  if (!Array.isArray(seats) || seats.length !== 2) {
    bad('engagement.seats: two seat records required');
    return;
  }
  seats.forEach((s: unknown, i) => {
    if (!isRecord(s) || !exactKeys(s, SEAT_ENGAGEMENT_KEYS)) {
      bad(`engagement.seats[${i}]: missing or unknown fields`);
      return;
    }
    for (const k of SEAT_ENGAGEMENT_KEYS) {
      const x = s[k];
      if (NULLABLE_ENGAGEMENT_KEYS.includes(k) ? x !== null && !isCount(x) : !isCount(x))
        bad(`engagement.seats[${i}].${k}: malformed`);
    }
    const n = (k: string) => Number(s[k]);
    if (n('decisionsWithLegalAttack') > n('decisions') || n('turnsWithLegalAttack') > n('ownTurns'))
      bad(`engagement.seats[${i}]: more legal-attack decisions / turns than decisions / turns`);
    if (
      n('turnsWithLegalAttackNoAttack') > n('turnsWithLegalAttack') ||
      n('damageTurns') > n('ownTurns')
    )
      bad(`engagement.seats[${i}]: inconsistent turn counts`);
    if (
      n('moveAp') > n('apSpent') ||
      n('archerHpDamage') > n('hpDamage') ||
      n('archerAttacks') > n('attacks')
    )
      bad(`engagement.seats[${i}]: a part exceeds its total`);
    if (completed && n('archersAtEnd') > n('archersAtStart'))
      bad(`engagement.seats[${i}]: more archers at the end than at the start`);
  });
}

const FORMATION_KEYS = ['seat', 'verified', 'expected', 'actual', 'issues'];
const SUMMARY_KEYS = ['composition', 'kings', 'cost', 'placement'];
const UNIT_TYPES = ['INFANTRY', 'ARCHER', 'CAVALRY'];

function validSummary(v: unknown): v is Record<string, unknown> {
  if (!isRecord(v) || !exactKeys(v, SUMMARY_KEYS)) return false;
  const comp = v['composition'];
  return (
    isRecord(comp) &&
    exactKeys(comp, UNIT_TYPES) &&
    UNIT_TYPES.every((u) => isCount(comp[u])) &&
    isCount(v['kings']) &&
    isCount(v['cost']) &&
    Array.isArray(v['placement']) &&
    v['placement'].every((x) => typeof x === 'string')
  );
}

/**
 * Formation verification records. COMPLETED: exactly two verified records,
 * seat i at index i, no issues, and the actual composition equals the
 * manifest's reference formation of that seat (one king). A failure before
 * REVEAL has none (null); a failure after it keeps the records (an unverified
 * one is the evidence of a configuration mismatch).
 */
function validateFormation(
  fm: unknown,
  completed: boolean,
  c: ManifestCase,
  rules: Ruleset | undefined,
  bad: (m: string) => void,
  strategyConfigs?: Readonly<Record<string, StrategyConfig>>,
): void {
  if (fm === null) {
    if (completed) bad('COMPLETED without formation verification records');
    return;
  }
  if (!Array.isArray(fm) || fm.length !== 2) {
    bad('formation: must hold exactly two records');
    return;
  }
  fm.forEach((x: unknown, i) => {
    const w = `formation[${i}]`;
    if (!isRecord(x) || !exactKeys(x, FORMATION_KEYS)) {
      bad(`${w}: missing or unknown fields`);
      return;
    }
    if (x['seat'] !== i) bad(`${w}: seat ${String(x['seat'])} at index ${i}`);
    if (typeof x['verified'] !== 'boolean') bad(`${w}.verified: not a boolean`);
    const actual = x['actual'];
    if (!validSummary(actual)) bad(`${w}.actual: malformed`);
    if (x['expected'] !== null && !validSummary(x['expected'])) bad(`${w}.expected: malformed`);
    const issues = x['issues'];
    if (!Array.isArray(issues) || !issues.every((m) => typeof m === 'string'))
      bad(`${w}.issues: malformed`);
    if (!completed) return;
    if (x['verified'] !== true || (Array.isArray(issues) && issues.length > 0))
      bad(`${w}: COMPLETED with an unverified formation`);
    // Phase 1D.3b: the expected composition is the seat's FIXED_COMPOSITION deployment in the
    // manifest (custom formations such as King-only K0), else the reference formation.
    const seat = c.seats[i as 0 | 1];
    const dep = strategyConfigs?.[seat.configKey]?.deployment;
    const ref =
      dep?.mode === 'FIXED_COMPOSITION'
        ? {
            id: seat.formation,
            composition: dep.composition,
          }
        : REFERENCE_FORMATIONS.find((f) => f.id === seat.formation);
    if (ref === undefined) {
      bad(`${w}: the manifest names no formation composition for this seat`);
      return;
    }
    if (validSummary(actual)) {
      const comp = actual['composition'] as Record<string, unknown>;
      const differs =
        comp['INFANTRY'] !== ref.composition.INFANTRY ||
        comp['ARCHER'] !== ref.composition.ARCHER ||
        comp['CAVALRY'] !== ref.composition.CAVALRY ||
        actual['kings'] !== 1;
      if (differs) bad(`${w}: composition differs from formation ${ref.id} of the manifest`);
    }
    // expected = actual: same cost and the same placement (Phase 1D.3a)
    const expected = x['expected'];
    if (!validSummary(expected)) bad(`${w}: COMPLETED without the expected formation`);
    else if (validSummary(actual)) {
      if (expected['cost'] !== actual['cost'])
        bad(`${w}: actual cost differs from the expected cost`);
      if (JSON.stringify(expected['placement']) !== JSON.stringify(actual['placement']))
        bad(`${w}: actual placement differs from the expected placement`);
      if (JSON.stringify(expected['composition']) !== JSON.stringify(actual['composition']))
        bad(`${w}: actual composition differs from the expected composition`);
      if (expected['kings'] !== actual['kings']) bad(`${w}: king count differs`);
    }
    // … and the expected record is the one the engine builds for this manifest formation
    if (rules !== undefined && validSummary(expected)) {
      const built = expectedFormation(rules, i as 0 | 1, {
        mode: 'FIXED_COMPOSITION',
        composition: ref.composition,
      });
      if (built === null) bad(`${w}: formation ${ref.id} is not legal under this ruleset`);
      else {
        if (built.cost !== expected['cost'])
          bad(`${w}: expected cost ${String(expected['cost'])} ≠ ${built.cost} under the ruleset`);
        if (built.cost > rules.army.budget) bad(`${w}: army cost exceeds the ruleset budget`);
        if (JSON.stringify(built.placement) !== JSON.stringify(expected['placement']))
          bad(`${w}: expected placement differs from the manifest formation's placement`);
      }
    }
  });
}

/**
 * Per-seat search budget summaries, cross-checked against the StrategyConfig
 * the manifest gave that seat (the runner checks every decision against the
 * same config and stops at the FIRST violation):
 *  - structure, counts, known exhaustion reasons ('NONE' is never recorded);
 *  - checked / exhausted decisions ≤ the seat's decisions; Σ reasons ≤ checked;
 *  - violations: 0 for every seat, except exactly one seat with 1 in a
 *    BUDGET_VIOLATION failure (its over-budget evidence is kept);
 *  - maxWork ≤ budget (generated, dry-runs, evaluated, expanded, depth) for
 *    every seat except the violating one. Root immediate-win checks have
 *    their own allowance and are not compared with the search budget.
 */
function validateBudget(
  b: unknown,
  status: string,
  decisions: unknown,
  exp: ResultExpectation,
  failureReason: string,
  bad: (m: string) => void,
): void {
  if (!Array.isArray(b) || b.length !== 2) {
    bad('budget: must hold two seat summaries');
    return;
  }
  const violating = status === 'BUDGET_VIOLATION';
  let violations = 0;
  b.forEach((s: unknown, seat) => {
    const w = `budget[${seat}]`;
    if (!isRecord(s) || !exactKeys(s, BUDGET_KEYS)) {
      bad(`${w}: not a budget summary`);
      return;
    }
    for (const k of ['checkedDecisions', 'exhaustions', 'violations'])
      if (!isCount(s[k])) bad(`${w}.${k}: malformed`);
    const er = s['exhaustionReasons'];
    if (
      !isRecord(er) ||
      !Object.entries(er).every(([k, n]) => BUDGET_REASONS.has(k) && k !== 'NONE' && isCount(n))
    )
      bad(`${w}.exhaustionReasons: malformed`);
    const mw = s['maxWork'];
    if (
      !isRecord(mw) ||
      !exactKeys(mw, MAX_WORK_KEYS) ||
      !MAX_WORK_KEYS.every((k) => isCount(mw[k]))
    ) {
      bad(`${w}.maxWork: malformed`);
      return;
    }
    const v = Number(s['violations']);
    violations += v;
    if (v > 1) bad(`${w}: more than one violation (the runner stops at the first)`);
    if (v > 0 && !violating) bad(`${w}: ${status} with a budget violation`);
    const dec = Array.isArray(decisions) ? Number(decisions[seat]) : Number.NaN;
    if (!(Number(s['checkedDecisions']) <= dec)) bad(`${w}: more checked decisions than decisions`);
    if (!(Number(s['exhaustions']) <= dec)) bad(`${w}: more exhaustions than decisions`);
    if (isRecord(er)) {
      const reasons = Object.values(er).reduce<number>((a, n) => a + Number(n), 0);
      if (reasons > Number(s['checkedDecisions']))
        bad(`${w}: more exhaustion reasons than checked decisions`);
    }
    if (v > 0) return;
    const cfg = exp.manifest.strategyConfigs[exp.case.seats[seat as 0 | 1].configKey];
    if (cfg === undefined) {
      bad(`${w}: the manifest has no strategy config for this seat`);
      return;
    }
    const lim = cfg.search;
    const limits: [string, number, number][] = [
      ['generated', Number(mw['generated']), lim.maxGeneratedCandidates],
      ['dryRuns', Number(mw['dryRuns']), lim.maxCardDryRuns],
      ['evaluated', Number(mw['evaluated']), lim.maxEvaluatedCandidates],
      ['expanded', Number(mw['expanded']), lim.maxExpandedNodes],
      ['depth', Number(mw['depth']), lim.maxDepth],
    ];
    for (const [k, used, max] of limits)
      if (used > max)
        bad(
          `${w}.maxWork.${k} ${used} exceeds the seat's budget ${max} without a recorded violation`,
        );
  });
  if (violating && violations !== 1) bad('BUDGET_VIOLATION must record exactly one violation');
  // …and the violating seat must show real evidence (Phase 1D.3a): a maxWork value above
  // its budget, or the runner's explicit self-inconsistency marker in the failure reason.
  if (violating && violations === 1) {
    const seat = b.findIndex((x: unknown) => isRecord(x) && x['violations'] === 1);
    const s = b[seat] as Record<string, unknown> | undefined;
    const mw = s?.['maxWork'];
    const cfg = exp.manifest.strategyConfigs[exp.case.seats[seat as 0 | 1].configKey];
    const over =
      isRecord(mw) &&
      cfg !== undefined &&
      (Number(mw['generated']) > cfg.search.maxGeneratedCandidates ||
        Number(mw['dryRuns']) > cfg.search.maxCardDryRuns ||
        Number(mw['evaluated']) > cfg.search.maxEvaluatedCandidates ||
        Number(mw['expanded']) > cfg.search.maxExpandedNodes ||
        Number(mw['depth']) > cfg.search.maxDepth);
    if (!over && !failureReason.includes(LEGAL_EXCEEDS_GENERATED))
      bad(`budget[${seat}]: BUDGET_VIOLATION without any work above the seat's budget`);
  }
}

const BUDGET_KEYS = [
  'checkedDecisions',
  'exhaustions',
  'violations',
  'exhaustionReasons',
  'maxWork',
];

const TOTALS_COUNTS = [
  'decisions',
  'apGranted',
  'apSpent',
  'apForfeited',
  'apUnusedAtFinish',
  'fullApEndTurns',
  'endedTurns',
  'hpDamage',
  'shieldAbsorbed',
  'moves',
  'attacks',
  'cardsPlayed',
  'conversions',
  'maxNoProgress',
] as const;
const TOTALS_NULLABLE_TURNS = ['firstHpDamageTurn', 'firstUnitKillTurn', 'firstKingDamageTurn'];
const TOTALS_RATIOS = ['apUtilization', 'apUtilizationCompletedTurns'];
const TOTALS_KEYS = [
  ...TOTALS_COUNTS,
  ...TOTALS_NULLABLE_TURNS,
  ...TOTALS_RATIOS,
  'noProgressRuns',
];
const SEAT_COUNTS = [
  'turns',
  'decisions',
  'apGranted',
  'apSpent',
  'apForfeited',
  'apForfeitedBeforeDiscard',
  'apUnusedAtFinish',
  'fullApEndTurns',
  'noAttackTurns',
  'noDamageTurns',
  'moves',
  'attacks',
  'damageDealt',
  'damageReceived',
  'cardsUsed',
  'conversions',
  'budgetExhaustions',
  'fallbacks',
] as const;
const SEAT_KEYS = [...SEAT_COUNTS, 'cardsByDefinition', 'endTurnReasons'];
const END_TURN_REASONS = new Set([
  'AP_EXHAUSTED',
  'ONLY_END_TURN',
  'RANDOM_POLICY',
  'DRAW_PREFERRED',
  'SEARCH_BUDGET_EXHAUSTED',
  'SANDBOX_UNAVAILABLE',
  'POLICY_FALLBACK',
  'END_TURN_HIGHEST_SCORE',
]);
const CARD_COUNTS = [
  'apCost',
  'drawn',
  'held',
  'opportunityDecisions',
  'exclusiveOpportunityDecisions',
  'played',
  'exclusive',
  'generic',
  'discarded',
  'converted',
  'unusedAtFinish',
  'hpDamage',
  'kills',
  'immediateWins',
] as const;
const CARD_KEYS = [...CARD_COUNTS, 'exclusiveNotPlayed'];
const NOT_PLAYED = [
  'NO_ELIGIBLE_UNIT',
  'INSUFFICIENT_AP',
  'NO_LEGAL_TARGET_OR_PATH',
  'LEGAL_NOT_CHOSEN',
];
const DRAW_SIGNALS = new Set([
  'EARLY_STAGNATION',
  'AP_UNDERUTILIZATION',
  'REPETITIVE_BOARD',
  'DEFENSIVE_DEADLOCK',
  'SHIELD_STAGNATION',
  'LACK_OF_OFFENSIVE_MOBILITY',
  'EXTREME_FORMATION_LIMITATION',
  'SEARCH_BUDGET_LIMITATION',
  'POLICY_PASSIVITY',
  'RANDOM_POLICY',
]);
const REPORT_KEYS = [
  'result',
  'playerTurns',
  'firstSeat',
  'totals',
  'seats',
  'repetition',
  'drawSignals',
  'drawCause',
  'cards',
];
const CARD_IDS = Object.keys(CARD_REGISTRY).sort();
/** Ratio tolerance: the ratio is recomputed from the raw counts, never from a formatted value. */
const RATIO_EPS = 1e-9;

const exactKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => {
  const k = Object.keys(o);
  return k.length === keys.length && keys.every((x) => x in o);
};
const countRecord = (v: unknown, allowed: (k: string) => boolean): boolean =>
  isRecord(v) && Object.entries(v).every(([k, n]) => allowed(k) && isCount(n));

/**
 * The analytics report (`MatchAnalytics.report`). Every field the aggregator
 * reads is required with its exact type; only relations that follow from the
 * MatchAnalytics implementation are checked (see EXPERIMENT_REPORT_SPEC §6).
 */
function validateReport(
  rep: Record<string, unknown>,
  r: Record<string, unknown>,
  completed: boolean,
  bad: (m: string) => void,
): void {
  if (!exactKeys(rep, REPORT_KEYS)) {
    bad('report: missing or unknown fields');
    return;
  }
  const t = rep['totals'];
  const seats = rep['seats'];
  if (!isRecord(t) || !exactKeys(t, TOTALS_KEYS)) {
    bad('report.totals: missing or unknown fields');
    return;
  }
  if (
    !Array.isArray(seats) ||
    seats.length !== 2 ||
    !seats.every((x) => isRecord(x) && exactKeys(x, SEAT_KEYS))
  ) {
    bad('report.seats: two seat records with the SeatMetrics fields required');
    return;
  }
  const S = seats as Record<string, unknown>[];
  // ---- totals
  for (const k of TOTALS_COUNTS)
    if (!isCount(t[k])) bad(`report.totals.${k}: not a non-negative safe integer`);
  for (const k of TOTALS_NULLABLE_TURNS)
    if (t[k] !== null && !isCount(t[k])) bad(`report.totals.${k}: malformed`);
  for (const k of TOTALS_RATIOS) {
    const val = t[k];
    if (val !== null && !(typeof val === 'number' && val >= 0 && val <= 1))
      bad(`report.totals.${k}: not a ratio`);
  }
  if (!Array.isArray(t['noProgressRuns']) || !t['noProgressRuns'].every(isCount))
    bad('report.totals.noProgressRuns: malformed');
  // ---- seats
  S.forEach((s, i) => {
    for (const k of SEAT_COUNTS)
      if (!isCount(s[k])) bad(`report.seats[${i}].${k}: not a non-negative safe integer`);
    if (!countRecord(s['cardsByDefinition'], (k) => CARD_IDS.includes(k)))
      bad(`report.seats[${i}].cardsByDefinition: unknown card or malformed count`);
    if (!countRecord(s['endTurnReasons'], (k) => END_TURN_REASONS.has(k)))
      bad(`report.seats[${i}].endTurnReasons: unknown reason or malformed count`);
    if (Number(s['apForfeitedBeforeDiscard']) > Number(s['apForfeited']))
      bad(`report.seats[${i}]: apForfeitedBeforeDiscard exceeds apForfeited`);
  });
  const num = (o: Record<string, unknown>, k: string) => Number(o[k]);
  // AP contract (MatchAnalytics): granted = spent + forfeited + unusedAtFinish for a
  // finished match; a match stopped abnormally may still hold the AP of its open turn,
  // so a failure only requires granted ≥ spent + forfeited + unusedAtFinish.
  const accounted = (o: Record<string, unknown>) =>
    num(o, 'apSpent') + num(o, 'apForfeited') + num(o, 'apUnusedAtFinish');
  const conserved = (o: Record<string, unknown>) =>
    completed ? num(o, 'apGranted') === accounted(o) : num(o, 'apGranted') >= accounted(o);
  if (!conserved(t)) bad('report: AP not conserved (granted ≠ spent + forfeited + unused)');
  S.forEach((s, i) => {
    if (!conserved(s)) bad(`report.seats[${i}]: AP not conserved`);
  });
  const sums: [string, string][] = [
    ['apGranted', 'apGranted'],
    ['apSpent', 'apSpent'],
    ['apForfeited', 'apForfeited'],
    ['apUnusedAtFinish', 'apUnusedAtFinish'],
    ['decisions', 'decisions'],
    ['fullApEndTurns', 'fullApEndTurns'],
    ['moves', 'moves'],
    ['attacks', 'attacks'],
    ['conversions', 'conversions'],
    ['cardsUsed', 'cardsPlayed'],
  ];
  for (const [seatKey, totalKey] of sums) {
    if (
      num(S[0] as Record<string, unknown>, seatKey) +
        num(S[1] as Record<string, unknown>, seatKey) !==
      t[totalKey]
    )
      bad(`report: seat ${seatKey} do not sum to the total ${totalKey}`);
  }
  const granted = num(t, 'apGranted');
  const util = t['apUtilization'];
  if (
    granted === 0
      ? util !== null
      : typeof util !== 'number' || Math.abs(util - num(t, 'apSpent') / granted) > RATIO_EPS
  )
    bad(
      'report.totals.apUtilization differs from apSpent / apGranted (null only when nothing was granted)',
    );
  const d = r['decisions'];
  if (Array.isArray(d))
    S.forEach((s, i) => {
      if (completed && s['decisions'] !== d[i])
        bad(`report.seats[${i}].decisions differ from the result`);
    });
  const rp = rep['repetition'];
  if (
    !isRecord(rp) ||
    !exactKeys(rp, ['distinctBoards', 'maxRepeat']) ||
    !isCount(rp['distinctBoards']) ||
    !isCount(rp['maxRepeat'])
  )
    bad('report.repetition: malformed');
  // ---- cards
  validateCards(rep['cards'], t, S, bad);
  // ---- draw diagnostics (MatchAnalytics.report derivation)
  const rawSig: unknown = rep['drawSignals'];
  const result = rep['result'];
  const sig: readonly unknown[] | null = Array.isArray(rawSig) ? (rawSig as unknown[]) : null;
  if (sig === null || !sig.every((x) => typeof x === 'string' && DRAW_SIGNALS.has(x))) {
    bad('report.drawSignals: unknown draw signal');
  } else {
    if (new Set(sig).size !== sig.length) bad('report.drawSignals: duplicate signal');
    const isDraw = isRecord(result) && result['kind'] === 'DRAW';
    const expectedCause = !isDraw
      ? null
      : sig.length === 0
        ? 'UNKNOWN'
        : sig.length === 1
          ? String(sig[0])
          : 'MULTIPLE_FACTORS';
    if (!isDraw && sig.length > 0) bad('report.drawSignals: signals on a match that is not a draw');
    if (rep['drawCause'] !== expectedCause)
      bad(`report.drawCause: must be ${String(expectedCause)} for these signals`);
  }
  // ---- report ↔ result
  if (completed) {
    if (JSON.stringify(result) !== JSON.stringify(r['result']))
      bad('report.result differs from the result');
    if (rep['firstSeat'] !== r['firstSeat']) bad('report.firstSeat differs from the result');
    if (rep['playerTurns'] !== r['playerTurns']) bad('report.playerTurns differs from the result');
  } else if (
    !isCount(rep['playerTurns']) ||
    (rep['firstSeat'] !== null && !isSeat(rep['firstSeat']))
  )
    bad('report: malformed playerTurns / firstSeat');
  return undefined;
}

function validateCards(
  cards: unknown,
  t: Record<string, unknown>,
  S: readonly Record<string, unknown>[],
  bad: (m: string) => void,
): void {
  if (!isRecord(cards) || !exactKeys(cards, CARD_IDS)) {
    bad('report.cards: must hold exactly the registered card ids');
    return;
  }
  let played = 0;
  let converted = 0;
  for (const id of CARD_IDS) {
    const c = cards[id];
    const w = `report.cards.${id}`;
    if (!isRecord(c) || !exactKeys(c, CARD_KEYS)) {
      bad(`${w}: missing or unknown counters`);
      continue;
    }
    let ok = true;
    for (const k of CARD_COUNTS)
      if (!isCount(c[k])) {
        bad(`${w}.${k}: not a non-negative safe integer`);
        ok = false;
      }
    const np = c['exclusiveNotPlayed'];
    if (!isRecord(np) || !exactKeys(np, NOT_PLAYED) || !Object.values(np).every(isCount)) {
      bad(`${w}.exclusiveNotPlayed: malformed`);
      ok = false;
    }
    if (!ok) continue;
    const n = (k: string) => Number(c[k]);
    // relations that follow from MatchAnalytics.onDecision / onTransition
    if (n('exclusive') + n('generic') !== n('played')) bad(`${w}: exclusive + generic ≠ played`);
    if (n('immediateWins') > n('played')) bad(`${w}: immediateWins exceed played`);
    if (n('exclusiveOpportunityDecisions') > n('opportunityDecisions'))
      bad(`${w}: exclusive opportunities exceed opportunities`);
    if (n('exclusive') > n('exclusiveOpportunityDecisions'))
      bad(`${w}: exclusive plays exceed exclusive opportunities`);
    if (n('played') + n('converted') + n('discarded') + n('unusedAtFinish') > n('drawn'))
      bad(`${w}: more instances left the hand than were drawn`);
    const bySeat =
      Number((S[0]?.['cardsByDefinition'] as Record<string, unknown> | undefined)?.[id] ?? 0) +
      Number((S[1]?.['cardsByDefinition'] as Record<string, unknown> | undefined)?.[id] ?? 0);
    if (bySeat !== n('played')) bad(`${w}: per-seat plays ≠ played`);
    played += n('played');
    converted += n('converted');
  }
  if (played !== t['cardsPlayed']) bad('report.cards: plays do not sum to totals.cardsPlayed');
  if (converted > Number(t['conversions']))
    bad('report.cards: conversions exceed totals.conversions');
}

/** Validate every result against its manifest case; throws with all issues (first 20). */
export function assertValidResults(
  results: Iterable<readonly [number, unknown]>,
  manifest: ExperimentManifest,
  rulesById?: ReadonlyMap<string, Ruleset>,
): void {
  const issues: string[] = [];
  for (const [index, value] of results) {
    const c = manifest.cases[index];
    if (c === undefined) {
      issues.push(`result for case index ${index}: not in the manifest`);
      continue;
    }
    const rules = rulesById?.get(c.rulesetId);
    const v = validateSimulationResult(value, {
      case: c,
      manifest,
      ...(rules === undefined ? {} : { rules }),
    });
    if (!v.ok) issues.push(...v.issues);
  }
  if (issues.length > 0)
    throw new Error(
      `invalid simulation result(s):\n  - ${issues.slice(0, 20).join('\n  - ')}${issues.length > 20 ? `\n  … ${issues.length - 20} more` : ''}`,
    );
}

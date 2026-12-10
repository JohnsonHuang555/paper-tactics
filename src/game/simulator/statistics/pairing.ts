/**
 * Paired-experiment integrity (Phase 1D.3a.1 F01 / F02). Builds the pairs of
 * a common-random-numbers comparison from two runs (manifest + validated
 * results) and VERIFIES them against an explicit pairing contract instead of
 * trusting the case id:
 *
 * - every controlled variable (seeds, first seat, seat assignment, formation,
 *   deployment policy, cell / replicate / block, engine versions, experiment
 *   id, master seed, surrender policy) must be identical on both sides;
 * - only the variables the contract names may differ (the AI strategy
 *   configuration for a policy comparison, the ruleset for a ruleset
 *   comparison) — anything else that changed is a mismatch;
 * - the full manifest hashes are NOT required to be equal (they legitimately
 *   differ when a strategy profile or ruleset differs);
 * - duplicate pair keys, design keys present on one side only, and design
 *   cases without a result are reported, never silently dropped.
 *
 * STRICT (default): any finding above makes `pairRuns` throw a
 * `PairingError` carrying the full report. PARTIAL (explicit opt-in): invalid
 * or missing pairs are excluded and listed, and the result is ALWAYS labelled
 * `PARTIAL_EVIDENCE_LABEL`, even when nothing was excluded. Failed matches
 * (non-COMPLETED status) are a property of a valid pair, not a pairing
 * error: they are kept and counted separately by the statistics.
 */
import type { StrategyConfig } from '../../ai/ai-config';
import { canonicalJson } from '../../replay/replay';
import type { ExperimentManifest, ManifestCase } from '../experiment-manifest';
import { hashJson } from '../hash';
import type { MatchSimulationResult } from '../match-runner';

/** A variable a contract may allow to differ between the two sides of a pair. */
export type PairingVariable = 'STRATEGY_CONFIG' | 'RULESET';

export interface PairingContract {
  readonly kind: 'POLICY_COMPARISON' | 'RULESET_COMPARISON';
  /** The experimental variables: the ONLY things allowed to differ. */
  readonly allowedDifferences: readonly PairingVariable[];
}

/** AI policy calibration: same ruleset, the strategy configuration may differ (deployment may not). */
export const POLICY_COMPARISON: PairingContract = Object.freeze({
  kind: 'POLICY_COMPARISON',
  allowedDifferences: Object.freeze(['STRATEGY_CONFIG'] as const),
});

/** Rule sensitivity (Phase 1D.3b): the ruleset may differ; the AI policy may not. */
export const RULESET_COMPARISON: PairingContract = Object.freeze({
  kind: 'RULESET_COMPARISON',
  allowedDifferences: Object.freeze(['RULESET'] as const),
});

export type PairingMode = 'STRICT' | 'PARTIAL';
export const FORMAL_EVIDENCE_LABEL = 'COMPLETE PAIRED COMPARISON';
export const PARTIAL_EVIDENCE_LABEL = 'PARTIAL / EXPLORATORY — NOT FORMAL BALANCE EVIDENCE';

/** Controlled variables checked on every pair (the names reported in `controlledVariables`). */
export const CONTROLLED_VARIABLES: readonly string[] = [
  'experimentId',
  'masterSeed',
  'engineVersion',
  'engineRandomVersion',
  'aiPolicyVersion',
  'allowSurrender',
  'matchSeed',
  'seat0.agentSeed',
  'seat1.agentSeed',
  'expectedFirstSeat',
  'aSeat',
  'mirror',
  'cellKey',
  'replicate',
  'pairingGroup',
  'seat0.side / seat1.side',
  'seat0.formation / seat1.formation',
  'seat0.strategyProfile / seat1.strategyProfile',
  'seat0.deployment / seat1.deployment',
  'strategyConfig (unless STRATEGY_CONFIG is allowed)',
  'ruleset id and hash (unless RULESET is allowed)',
  'result case id / match id / versions = manifest',
];

export interface PairRun {
  readonly manifest: ExperimentManifest;
  /** Validated results (any order). */
  readonly results: readonly MatchSimulationResult[];
}

export interface Pair {
  readonly key: string;
  /** Design stratum of the pair (the baseline case's cell key) for stratified resampling. */
  readonly stratum: string;
  readonly baseline: MatchSimulationResult;
  readonly candidate: MatchSimulationResult;
}

export interface PairingReport {
  readonly contract: PairingContract;
  readonly mode: PairingMode;
  readonly status: 'COMPLETE' | 'PARTIAL';
  readonly label: string;
  readonly baselineManifestHash: string;
  readonly candidateManifestHash: string;
  readonly baselineConfigHash: string;
  readonly candidateConfigHash: string;
  readonly experimentId: string;
  readonly masterSeed: number;
  /** SHA-256 over the sorted (key, match seed, agent seeds, first seat, seats, formations) of the valid pairs. */
  readonly pairingIdentity: string;
  readonly controlledVariables: readonly string[];
  /** Variables that actually differ in at least one pair (must all be allowed). */
  readonly comparedVariables: readonly string[];
  /** Pair keys in the baseline design (the expected number of pairs). */
  readonly expectedPairs: number;
  /** Pairs with a verified identity and a result on both sides. */
  readonly matchedPairs: number;
  readonly completedPairs: number;
  readonly failedPairs: number;
  readonly unmatchedBaseline: readonly string[];
  readonly unmatchedCandidate: readonly string[];
  readonly duplicateBaselineKeys: readonly string[];
  readonly duplicateCandidateKeys: readonly string[];
  readonly missingBaselineResults: readonly string[];
  readonly missingCandidateResults: readonly string[];
  /** One line per pair whose controlled variables differ (excluded in PARTIAL). */
  readonly identityMismatches: readonly string[];
  /** Run-level problems (versions, unknown or inconsistent results). */
  readonly runIssues: readonly string[];
}

export interface PairingResult {
  readonly report: PairingReport;
  readonly pairs: readonly Pair[];
}

export class PairingError extends Error {
  constructor(readonly report: PairingReport) {
    const n =
      report.unmatchedBaseline.length +
      report.unmatchedCandidate.length +
      report.duplicateBaselineKeys.length +
      report.duplicateCandidateKeys.length +
      report.missingBaselineResults.length +
      report.missingCandidateResults.length +
      report.identityMismatches.length +
      report.runIssues.length;
    const first = [
      ...report.runIssues,
      ...report.identityMismatches,
      ...report.duplicateBaselineKeys.map((k) => `duplicate baseline key ${k}`),
      ...report.duplicateCandidateKeys.map((k) => `duplicate candidate key ${k}`),
      ...report.unmatchedBaseline.map((k) => `baseline key without candidate case: ${k}`),
      ...report.unmatchedCandidate.map((k) => `candidate key without baseline case: ${k}`),
      ...report.missingBaselineResults.map((k) => `missing baseline result: ${k}`),
      ...report.missingCandidateResults.map((k) => `missing candidate result: ${k}`),
    ].slice(0, 5);
    super(`paired comparison rejected (STRICT): ${n} finding(s); ${first.join('; ')}`);
    this.name = 'PairingError';
  }
}

/**
 * The pair key of a case: the case id, with the ruleset segment replaced by
 * `*` when the contract allows the ruleset to differ (case ids embed the
 * ruleset id: `experiment:ruleset:cell:rNNNN:condition`).
 */
export function pairKeyOf(
  manifest: ExperimentManifest,
  c: ManifestCase,
  contract: PairingContract,
): string | null {
  if (!contract.allowedDifferences.includes('RULESET')) return c.caseId;
  const prefix = `${manifest.experimentId}:${c.rulesetId}:`;
  return c.caseId.startsWith(prefix)
    ? `${manifest.experimentId}:*:${c.caseId.slice(prefix.length)}`
    : null;
}

/** Strategy-config fields that differ (deployment and diagnostics are reported separately / ignored). */
function configDifferences(a: StrategyConfig, b: StrategyConfig): string[] {
  const out: string[] = [];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of [...keys].sort()) {
    if (k === 'deployment' || k === 'diagnostics') continue; // diagnostics never changes play
    const va = (a as unknown as Record<string, unknown>)[k];
    const vb = (b as unknown as Record<string, unknown>)[k];
    if (canonicalJson(va) === canonicalJson(vb)) continue;
    if (isRecord(va) && isRecord(vb)) {
      for (const s of [...new Set([...Object.keys(va), ...Object.keys(vb)])].sort())
        if (canonicalJson(va[s]) !== canonicalJson(vb[s])) out.push(`strategyConfig.${k}.${s}`);
    } else out.push(`strategyConfig.${k}`);
  }
  return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Build and verify the pairs of a two-run comparison (see the module note). */
export function pairRuns(
  baseline: PairRun,
  candidate: PairRun,
  contract: PairingContract,
  mode: PairingMode = 'STRICT',
): PairingResult {
  const mb = baseline.manifest;
  const mc = candidate.manifest;
  const allowConfig = contract.allowedDifferences.includes('STRATEGY_CONFIG');
  const allowRuleset = contract.allowedDifferences.includes('RULESET');
  const runIssues: string[] = [];
  const runLevel: [string, unknown, unknown][] = [
    ['experimentId', mb.experimentId, mc.experimentId],
    ['masterSeed', mb.masterSeed, mc.masterSeed],
    ['engineVersion', mb.engineVersion, mc.engineVersion],
    ['engineRandomVersion', mb.engineRandomVersion, mc.engineRandomVersion],
    ['aiPolicyVersion', mb.aiPolicyVersion, mc.aiPolicyVersion],
    ['allowSurrender', mb.allowSurrender, mc.allowSurrender],
  ];
  for (const [name, x, y] of runLevel)
    if (x !== y) runIssues.push(`${name} differs: ${String(x)} ≠ ${String(y)}`);

  // ---- design keys (manifest) ----
  const designOf = (m: ExperimentManifest, side: string) => {
    const byKey = new Map<string, ManifestCase>();
    const dup: string[] = [];
    for (const c of m.cases) {
      const k = pairKeyOf(m, c, contract);
      if (k === null) {
        runIssues.push(`${side} case ${c.caseId}: id does not embed its ruleset id`);
        continue;
      }
      if (byKey.has(k)) dup.push(k);
      else byKey.set(k, c);
    }
    return { byKey, dup };
  };
  const db = designOf(mb, 'baseline');
  const dc = designOf(mc, 'candidate');

  // ---- results by case id (duplicates detected, never overwritten) ----
  const resultsOf = (run: PairRun, side: string) => {
    const caseIds = new Set(run.manifest.cases.map((c) => c.caseId));
    const byCase = new Map<string, MatchSimulationResult>();
    const dupCases = new Set<string>();
    for (const r of run.results) {
      if (!caseIds.has(r.caseId)) {
        runIssues.push(`${side} result for unknown case ${r.caseId}`);
        continue;
      }
      if (byCase.has(r.caseId)) dupCases.add(r.caseId);
      else byCase.set(r.caseId, r);
    }
    return { byCase, dupCases };
  };
  const rb = resultsOf(baseline, 'baseline');
  const rc = resultsOf(candidate, 'candidate');
  const keyOfCase = (m: ExperimentManifest, caseId: string) => {
    const c = m.cases.find((x) => x.caseId === caseId);
    return c === undefined ? caseId : (pairKeyOf(m, c, contract) ?? caseId);
  };
  const duplicateBaselineKeys = [
    ...db.dup,
    ...[...rb.dupCases].map((id) => keyOfCase(mb, id)),
  ].sort();
  const duplicateCandidateKeys = [
    ...dc.dup,
    ...[...rc.dupCases].map((id) => keyOfCase(mc, id)),
  ].sort();
  const dupB = new Set(duplicateBaselineKeys);
  const dupC = new Set(duplicateCandidateKeys);

  const unmatchedBaseline = [...db.byKey.keys()].filter((k) => !dc.byKey.has(k)).sort();
  const unmatchedCandidate = [...dc.byKey.keys()].filter((k) => !db.byKey.has(k)).sort();

  const rulesetHash = (m: ExperimentManifest, id: string) =>
    m.rulesets.find((r) => r.id === id)?.hash ?? null;

  const identityMismatches: string[] = [];
  const missingBaselineResults: string[] = [];
  const missingCandidateResults: string[] = [];
  const compared = new Set<string>();
  const pairs: Pair[] = [];
  const identityRows: unknown[] = [];

  const checkResult = (
    side: string,
    m: ExperimentManifest,
    c: ManifestCase,
    r: MatchSimulationResult,
  ): string[] => {
    const out: string[] = [];
    if (r.matchId !== c.matchId) out.push(`${side} result match id ≠ manifest`);
    if (r.versions.engine !== m.engineVersion) out.push(`${side} result engine version`);
    if (r.versions.engineRandom !== m.engineRandomVersion)
      out.push(`${side} result engine random version`);
    if (r.versions.aiPolicy !== m.aiPolicyVersion) out.push(`${side} result AI policy version`);
    if (r.versions.rulesetId !== c.rulesetId) out.push(`${side} result ruleset id`);
    if (r.versions.rulesetHash !== rulesetHash(m, c.rulesetId))
      out.push(`${side} result ruleset hash`);
    return out;
  };

  // Baseline case-index order: deterministic, and the order the bootstrap resamples in.
  for (const [key, cb] of [...db.byKey.entries()].sort(([, a], [, b]) => a.index - b.index)) {
    const cc = dc.byKey.get(key);
    if (cc === undefined || dupB.has(key) || dupC.has(key)) continue;
    const diff: string[] = [];
    const same = (name: string, x: unknown, y: unknown) => {
      if (canonicalJson(x) !== canonicalJson(y)) diff.push(name);
    };
    same('matchSeed', cb.matchSeed, cc.matchSeed);
    same('expectedFirstSeat', cb.expectedFirstSeat, cc.expectedFirstSeat);
    same('aSeat', cb.aSeat, cc.aSeat);
    same('mirror', cb.mirror, cc.mirror);
    same('cellKey', cb.cellKey, cc.cellKey);
    same('replicate', cb.replicate, cc.replicate);
    // The balanced-block id embeds the ruleset id (`ruleset:cell:gN`): compare the rest when the
    // ruleset is the experimental variable.
    const group = (c: ManifestCase) =>
      allowRuleset && c.pairingGroup.startsWith(`${c.rulesetId}:`)
        ? c.pairingGroup.slice(c.rulesetId.length + 1)
        : c.pairingGroup;
    same('pairingGroup', group(cb), group(cc));
    for (const i of [0, 1] as const) {
      const sb = cb.seats[i];
      const sc = cc.seats[i];
      same(`seat${i}.agentSeed`, sb.agentSeed, sc.agentSeed);
      same(`seat${i}.side`, sb.side, sc.side);
      same(`seat${i}.formation`, sb.formation, sc.formation);
      same(`seat${i}.strategyProfile`, sb.strategyProfile, sc.strategyProfile);
      const cfgB = mb.strategyConfigs[sb.configKey];
      const cfgC = mc.strategyConfigs[sc.configKey];
      if (cfgB === undefined || cfgC === undefined) {
        diff.push(`seat${i}.strategyConfig missing`);
        continue;
      }
      same(`seat${i}.deployment`, cfgB.deployment, cfgC.deployment);
      for (const d of configDifferences(cfgB, cfgC)) {
        if (allowConfig) compared.add(d);
        else diff.push(`seat${i}.${d}`);
      }
    }
    const hb = rulesetHash(mb, cb.rulesetId);
    const hc = rulesetHash(mc, cc.rulesetId);
    if (hb === null || hc === null) diff.push('ruleset not declared in the manifest');
    else if (hb !== hc || cb.rulesetId !== cc.rulesetId) {
      if (allowRuleset) compared.add('ruleset');
      else
        diff.push(
          `ruleset ${cb.rulesetId} (${hb.slice(0, 8)}) ≠ ${cc.rulesetId} (${hc.slice(0, 8)})`,
        );
    }
    if (diff.length > 0) {
      identityMismatches.push(`${key}: ${diff.join(', ')}`);
      continue;
    }
    const xb = rb.byCase.get(cb.caseId);
    const xc = rc.byCase.get(cc.caseId);
    if (xb === undefined) missingBaselineResults.push(key);
    if (xc === undefined) missingCandidateResults.push(key);
    if (xb === undefined || xc === undefined) continue;
    const resultIssues = [
      ...checkResult('baseline', mb, cb, xb),
      ...checkResult('candidate', mc, cc, xc),
    ];
    if (resultIssues.length > 0) {
      identityMismatches.push(`${key}: ${resultIssues.join(', ')}`);
      continue;
    }
    pairs.push({ key, stratum: cb.cellKey, baseline: xb, candidate: xc });
    identityRows.push([
      key,
      cb.matchSeed,
      cb.seats[0].agentSeed,
      cb.seats[1].agentSeed,
      cb.expectedFirstSeat,
      cb.aSeat,
      cb.seats[0].side,
      cb.seats[1].side,
      cb.seats[0].formation,
      cb.seats[1].formation,
    ]);
  }

  // A run-level mismatch (e.g. different engine versions) invalidates every pair, even in PARTIAL.
  const usable = runIssues.length > 0 ? [] : pairs;
  const completedPairs = usable.filter(
    (p) => p.baseline.status === 'COMPLETED' && p.candidate.status === 'COMPLETED',
  ).length;
  const findings =
    runIssues.length +
    identityMismatches.length +
    duplicateBaselineKeys.length +
    duplicateCandidateKeys.length +
    unmatchedBaseline.length +
    unmatchedCandidate.length +
    missingBaselineResults.length +
    missingCandidateResults.length;
  const status = mode === 'STRICT' && findings === 0 ? 'COMPLETE' : 'PARTIAL';
  const report: PairingReport = {
    contract,
    mode,
    status,
    label: status === 'COMPLETE' ? FORMAL_EVIDENCE_LABEL : PARTIAL_EVIDENCE_LABEL,
    baselineManifestHash: mb.manifestHash,
    candidateManifestHash: mc.manifestHash,
    baselineConfigHash: mb.configHash,
    candidateConfigHash: mc.configHash,
    experimentId: mb.experimentId,
    masterSeed: mb.masterSeed,
    pairingIdentity: hashJson(runIssues.length > 0 ? [] : identityRows),
    controlledVariables: CONTROLLED_VARIABLES,
    comparedVariables: [...compared].sort(),
    expectedPairs: db.byKey.size + db.dup.length,
    matchedPairs: usable.length,
    completedPairs,
    failedPairs: usable.length - completedPairs,
    unmatchedBaseline,
    unmatchedCandidate,
    duplicateBaselineKeys,
    duplicateCandidateKeys,
    missingBaselineResults,
    missingCandidateResults,
    identityMismatches,
    runIssues,
  };
  if (mode === 'STRICT' && findings > 0) throw new PairingError(report);
  return { report, pairs: usable };
}

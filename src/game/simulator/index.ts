/**
 * Phase 1D.2 simulator — pure TypeScript public surface (no Node APIs).
 * Node-only infrastructure (workers, files, CLI) lives in scripts/simulator.
 */
export {
  batchContext,
  matchConfigForCase,
  runExperiment,
  runManifestCase,
  type BatchContext,
} from './batch';
export { canonicalInput, caseIdOf, inputKeyOf, PLACEMENT_POLICY } from './case-identity';
export {
  DEFAULT_SAFETY_LIMITS,
  EXPERIMENT_SCHEMA_VERSION,
  MAX_WORKERS,
  parseExperimentConfig,
  type ExperimentConfig,
  type ParsedExperiment,
  type ReplayPolicy,
  type SimulationSafetyLimits,
} from './experiment-config';
export {
  generateManifest,
  MANIFEST_SCHEMA_VERSION,
  validateManifest,
  type ExperimentManifest,
  type ManifestCase,
} from './experiment-manifest';
export { formationIssues, REFERENCE_FORMATIONS, type FormationDefinition } from './formations';
export { hashJson, sha256Hex } from './hash';
export {
  budgetViolated,
  hostFailureResult,
  runHeadlessMatch,
  SIMULATION_STATUSES,
  type MatchRunOutput,
  type MatchSimulationResult,
  type SimulationMatchConfig,
  type SimulationStatus,
} from './match-runner';
export { keepReplay, representativeCases, shouldRecord } from './replay-policy';
export {
  cardCsv,
  drawCsv,
  matchupCsv,
  PILOT_BANNER,
  resultLine,
  sideCsv,
  summaryMarkdown,
} from './report';
export {
  BASELINE_RULESET_ID,
  resolveRuleset,
  type RulesetPatch,
  type ResolvedRuleset,
} from './rulesets';
export { deriveSeed, SeedAllocator, schedulingUniform } from './seed-manager';
export { aggregate, type ExperimentSummary } from './statistics/aggregate';
export { mean, percentile, ratio, wilson, Z95 } from './statistics/confidence-interval';

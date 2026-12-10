import type { Ruleset } from './ruleset';
import { V1_2_BASELINE } from './v1.2-baseline';
import { V1_3 } from './v1.3';
import { V1_4_PLAYTEST } from './v1.4-playtest';

export type {
  AttackProfile,
  CardId,
  LoneKingRule,
  MovementProfile,
  Ruleset,
  UnitDefinition,
} from './ruleset';
export { V1_2_BASELINE } from './v1.2-baseline';
export { V1_3 } from './v1.3';
export { V1_4_PLAYTEST } from './v1.4-playtest';

/**
 * Formal rulesets shipped with the engine, by version id. v1.2-baseline stays for
 * history (replays, the 1D experiments); v1.0 / v1.1 exist only in scripts/analysis.
 */
export const FORMAL_RULESETS: Readonly<Record<string, Ruleset>> = Object.freeze({
  [V1_2_BASELINE.version]: V1_2_BASELINE,
  [V1_3.version]: V1_3,
});

/** Formal ruleset by its exact version id, or null (never a silent fallback). */
export const getFormalRuleset = (version: string): Ruleset | null =>
  Object.hasOwn(FORMAL_RULESETS, version) ? (FORMAL_RULESETS[version] ?? null) : null;

/** The ruleset of NEW matches (Phase 1E: v1.3). Stored matches / replays name their own. */
export const DEFAULT_RULESET: Ruleset = V1_3;

/**
 * Phase 3A: HUMAN-PLAYTEST rulesets, by version id. Shipped with the engine so every
 * module (engine, AgentContext, AI search, replay, simulator, PlayerView) runs the same
 * object, but NOT formal: not balance-validated, never `DEFAULT_RULESET`.
 */
export const PLAYTEST_RULESETS: Readonly<Record<string, Ruleset>> = Object.freeze({
  [V1_4_PLAYTEST.version]: V1_4_PLAYTEST,
});

/** Playtest ruleset by its exact version id, or null. */
export const getPlaytestRuleset = (version: string): Ruleset | null =>
  Object.hasOwn(PLAYTEST_RULESETS, version) ? (PLAYTEST_RULESETS[version] ?? null) : null;

/** Any ruleset shipped with the engine (formal or playtest) by exact id, or null. */
export const getShippedRuleset = (version: string): Ruleset | null =>
  getFormalRuleset(version) ?? getPlaytestRuleset(version);

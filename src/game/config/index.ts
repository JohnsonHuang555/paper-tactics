import type { Ruleset } from './ruleset';
import { V1_2_BASELINE } from './v1.2-baseline';
import { V1_3 } from './v1.3';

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

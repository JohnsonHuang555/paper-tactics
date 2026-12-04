import type { Ruleset } from './ruleset';
import { V1_2_BASELINE } from './v1.2-baseline';

export type { AttackProfile, CardId, MovementProfile, Ruleset, UnitDefinition } from './ruleset';
export { V1_2_BASELINE } from './v1.2-baseline';

/**
 * Only the formal development ruleset ships with the engine. Historical
 * v1.0-original / v1.1-original exist solely in scripts/analysis for comparison.
 */
export const DEFAULT_RULESET: Ruleset = V1_2_BASELINE;

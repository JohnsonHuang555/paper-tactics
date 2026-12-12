import type { UnitType } from '../domain/unit';
import type { AttackProfile, Ruleset } from './ruleset';

/**
 * V2-B: the structural subset of rules shared by BOTH rule families (V1 `Ruleset`, V2
 * `RulesetV2`). Shared pure functions (geometry, movement paths, ZoC, counters, damage) accept
 * this instead of the full V1 `Ruleset`. Type-only: a V1 `Ruleset` satisfies it structurally,
 * so no V1 object, value or content hash changes (docs/v2/ENGINE_ARCHITECTURE_V2.md §5.2).
 * Nothing here knows about AP, per-unit action limits, hands or card costs.
 */
export interface CoreUnitDefinition {
  readonly hp: number;
  readonly baseDamage: number;
  readonly cost: number;
  readonly maxCount: number;
  readonly attack: AttackProfile;
}

export interface CoreRules {
  readonly board: Ruleset['board'];
  readonly deployment: Ruleset['deployment'];
  readonly units: Readonly<Record<UnitType, CoreUnitDefinition>>;
  readonly counters: Ruleset['counters'];
  readonly army: Ruleset['army'];
}

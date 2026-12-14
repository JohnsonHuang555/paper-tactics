import type { CoreRules, CoreUnitDefinition } from '../../config/core-rules';
import type { LoneKingRule, MovementProfile, Ruleset } from '../../config/ruleset';
import type { UnitType } from '../../domain/unit';
import type { DeckDefinitionV2 } from './decks';

/** V2 unit: the shared core data + the STANDARD movement that cards refer to (GAME_RULES_V2 §3). */
export interface UnitDefinitionV2 extends CoreUnitDefinition {
  readonly standardMove: MovementProfile;
}

/**
 * Ruleset v2.0 (docs/v2/ENGINE_ARCHITECTURE_V2.md §5.2). A separate family: V1 `Ruleset`
 * objects are never extended (their content hash must not change); `family` discriminates.
 */
export interface RulesetV2 extends CoreRules {
  readonly family: 'V2';
  readonly version: 'v2.0';
  readonly units: Readonly<Record<UnitType, UnitDefinitionV2>>;
  readonly ap: { readonly cap: number; readonly lastStandBonus: number };
  readonly hand: { readonly initial: number; readonly drawPerTurn: number; readonly limit: number };
  /** Card-specific movement profiles (cards name them; players never supply them). */
  readonly cardMoves: {
    readonly gallop: MovementProfile;
    readonly retreat: MovementProfile;
    /** REPOSITION: archers, any of the 8 directions, 1 step, target cell empty. */
    readonly reposition: MovementProfile;
    /** CAVALRY_CHARGE: orthogonal straight line 1..3, path blocking + ZoC. */
    readonly charge: MovementProfile;
  };
  /** Card effect values (CARD_CATALOG_V2 §3). AP costs live in the approved catalogue data. */
  readonly cardValues: {
    readonly assaultBonus: number;
    readonly heavyStrikeBonus: number;
    readonly fortifyShield: number;
    readonly protectKingShield: number;
    /** RESCUE: HP restored (capped at the unit's max HP). */
    readonly rescueHeal: number;
    readonly ironWallShield: number;
    readonly strongholdShield: number;
    /** VALOR: +damage on the holder's next actually executed attack. */
    readonly valorBonus: number;
    readonly disasterDamage: number;
    readonly militaryOrderDraw: number;
    readonly supplyDraw: number;
  };
  readonly draw: {
    readonly noProgressTurnLimit: number;
    readonly totalTurnLimit: number;
    readonly progressMode: 'hpOnly';
  };
  readonly afk: { readonly consecutiveAfkTimeoutLimit: number };
  readonly loneKing: LoneKingRule;
  /** The deck both seats use unless a test / dev constructor passes another one. */
  readonly defaultDeck: DeckDefinitionV2;
}

export type AnyRuleset = Ruleset | RulesetV2;
export const isRulesetV2 = (r: AnyRuleset): r is RulesetV2 =>
  'family' in r && (r as { family?: unknown }).family === 'V2';

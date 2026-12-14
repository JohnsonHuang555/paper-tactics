/** V2 card-driven engine (Ruleset v2.0) — 36 cards and V2 AI. Not exposed to players yet. */
export {
  CARD_IDS_V2,
  IMPLEMENTED_CARD_IDS_V2,
  isCardIdV2,
  isImplementedCardIdV2,
} from './config/card-ids';
export type { CardIdV2, ImplementedCardIdV2 } from './config/card-ids';
export { CARD_CATALOG_V2, isCardValidForArmy } from './config/catalog';
export { V2_ADVANCED_TEST, V2_BALANCED, V2_CORE_TEST, validateDeckV2 } from './config/decks';
export type { DeckDefinitionV2 } from './config/decks';
export { isRulesetV2 } from './config/ruleset-v2';
export type { AnyRuleset, RulesetV2 } from './config/ruleset-v2';
export { V2_0 } from './config/v2.0';
export { getCardDefinitionV2 } from './cards/registry';
export { projectEventV2 } from './domain/event';
export type { GameEventV2, ProjectedEventV2 } from './domain/event';
export type { GameActionV2, PlayCardV2, TimeoutCommandV2, CardParamsV2 } from './domain/action';
export type { GameStateV2, PlayerStateV2, CardInstanceV2 } from './domain/state';
export { applyActionV2, applyTimeoutV2, createBattleV2, DECK_SIZE_V2 } from './engine/apply';
export type { BattleSetupV2, ResultV2 } from './engine/apply';
export { enumerateLegalPlaysV2, legalPlaysOfCardV2 } from './legal/enumerate';
export type { CardChoiceV2, LegalPlayV2, LegalQueryStatsV2 } from './legal/enumerate';
export { nextChoicesV2 } from './legal/next-choices';
export type { NextChoicesQueryV2, NextChoicesResultV2, NextOptionV2 } from './legal/next-choices';
export { previewPlayV2 } from './legal/preview';
export type { PreviewV2 } from './legal/preview';
export { projectPlayerStateV2, type PlayerViewV2 } from './view/player-view';
export { decideV2, GREEDY_V2, BEAM_V2, type AiBudgetV2, type DecisionV2 } from './ai/decision';

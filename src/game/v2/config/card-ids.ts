/**
 * V2 card ids (docs/v2/CARD_CATALOG_V2.md §1). OD-19 (approved 2026-12-12): the requirement's
 * ids are kept; they OVERLAP the V1 `CardId` strings (e.g. 'MOBILIZE'), so family isolation is
 * enforced at run time by the V2 registry / parser, never by the type name alone.
 */
export const CARD_IDS_V2 = [
  'MOBILIZE',
  'MARCH',
  'GALLOP',
  'REPOSITION',
  'RETREAT',
  'FORCED_MARCH',
  'SWAP_POSITIONS',
  'FULL_ADVANCE',
  'ATTACK',
  'ASSAULT',
  'HEAVY_STRIKE',
  'PINCER',
  'ARROW_VOLLEY',
  'CAVALRY_CHARGE',
  'PRECISE_SHOT',
  'SWEEP',
  'DECISIVE_BATTLE',
  'FORTIFY',
  'PROTECT_KING',
  'RESCUE',
  'IRON_WALL',
  'STRONGHOLD',
  'FIRST_STRIKE',
  'HIT_AND_RUN',
  'VALOR',
  'CHAIN_ATTACK',
  'MILITARY_ORDER',
  'SCOUT',
  'REGROUP',
  'SUPPLY',
  'LAST_STAND',
  'LIGHTNING',
  'HEAVENLY_FIRE',
  'EARTHQUAKE',
  'FOG',
  'FROST',
] as const;
export type CardIdV2 = (typeof CARD_IDS_V2)[number];

/**
 * Implemented cards (only these have definitions): V2-B's 12 core cards + V2-C.1's 11 advanced
 * movement / attack cards + V2-C.2's 6 defense / tactics cards + REGROUP / SCOUT = 31 of 36
 * (DEVELOPMENT_PLAN_V2 §V2-B / §V2-C.1 / §V2-C.2), in catalogue order.
 */
export const IMPLEMENTED_CARD_IDS_V2 = [
  'MOBILIZE',
  'MARCH',
  'GALLOP',
  'REPOSITION',
  'RETREAT',
  'FORCED_MARCH',
  'SWAP_POSITIONS',
  'FULL_ADVANCE',
  'ATTACK',
  'ASSAULT',
  'HEAVY_STRIKE',
  'PINCER',
  'ARROW_VOLLEY',
  'CAVALRY_CHARGE',
  'PRECISE_SHOT',
  'SWEEP',
  'DECISIVE_BATTLE',
  'FORTIFY',
  'PROTECT_KING',
  'RESCUE',
  'IRON_WALL',
  'STRONGHOLD',
  'FIRST_STRIKE',
  'HIT_AND_RUN',
  'VALOR',
  'CHAIN_ATTACK',
  'MILITARY_ORDER',
  'SCOUT',
  'REGROUP',
  'SUPPLY',
  'LAST_STAND',
] as const satisfies readonly CardIdV2[];
export type ImplementedCardIdV2 = (typeof IMPLEMENTED_CARD_IDS_V2)[number];

const ALL = new Set<string>(CARD_IDS_V2);
const IMPLEMENTED = new Set<string>(IMPLEMENTED_CARD_IDS_V2);
export const isCardIdV2 = (v: unknown): v is CardIdV2 => typeof v === 'string' && ALL.has(v);
export const isImplementedCardIdV2 = (v: unknown): v is ImplementedCardIdV2 =>
  typeof v === 'string' && IMPLEMENTED.has(v);

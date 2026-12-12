import type { UnitType } from '../../domain/unit';
import type { CardIdV2 } from './card-ids';

export type CardCategoryV2 = 'MOVE' | 'ATTACK' | 'DEFENSE' | 'TACTIC' | 'RESOURCE' | 'DISASTER';

/**
 * Approved catalogue DATA for all 36 cards (name, category, AP, draw-validity requirement):
 * docs/v2/CARD_CATALOG_V2.md §1 / §1.1. Data only — no effect lives here, so the 13 cards not
 * implemented yet (after V2-C.1) have no resolver and can never be played (see registry.ts).
 * `requires`: draw validity (AP_AND_DECK_SPEC_V2 §4, OD-02 approved): the card is INVALID when
 * none of these own unit types is alive; null = always valid.
 */
export interface CardCatalogEntryV2 {
  readonly name: string;
  readonly category: CardCategoryV2;
  readonly ap: number;
  readonly requires: readonly UnitType[] | null;
}

const e = (
  name: string,
  category: CardCategoryV2,
  ap: number,
  requires: readonly UnitType[] | null = null,
): CardCatalogEntryV2 => Object.freeze({ name, category, ap, requires });

export const CARD_CATALOG_V2: Readonly<Record<CardIdV2, CardCatalogEntryV2>> = Object.freeze({
  MOBILIZE: e('調兵', 'MOVE', 1),
  MARCH: e('行軍', 'MOVE', 2, ['INFANTRY']),
  GALLOP: e('疾行', 'MOVE', 1, ['CAVALRY']),
  REPOSITION: e('轉陣', 'MOVE', 2, ['ARCHER']),
  RETREAT: e('撤軍', 'MOVE', 1),
  FORCED_MARCH: e('急行軍', 'MOVE', 2),
  SWAP_POSITIONS: e('換防', 'MOVE', 2),
  FULL_ADVANCE: e('全軍出擊', 'MOVE', 5),
  ATTACK: e('進擊', 'ATTACK', 1),
  ASSAULT: e('破軍', 'ATTACK', 2),
  HEAVY_STRIKE: e('重擊', 'ATTACK', 4, ['KING', 'INFANTRY', 'CAVALRY']),
  PINCER: e('夾擊', 'ATTACK', 3),
  ARROW_VOLLEY: e('萬箭齊發', 'ATTACK', 3, ['ARCHER']),
  CAVALRY_CHARGE: e('鐵騎衝鋒', 'ATTACK', 3, ['CAVALRY']),
  PRECISE_SHOT: e('精準射擊', 'ATTACK', 2, ['ARCHER']),
  SWEEP: e('橫掃千軍', 'ATTACK', 4, ['INFANTRY']),
  DECISIVE_BATTLE: e('決戰', 'ATTACK', 6),
  FORTIFY: e('堅守陣地', 'DEFENSE', 1, ['INFANTRY']),
  PROTECT_KING: e('護駕', 'DEFENSE', 2),
  RESCUE: e('救援', 'DEFENSE', 2),
  IRON_WALL: e('鐵壁', 'DEFENSE', 4),
  STRONGHOLD: e('固若金湯', 'DEFENSE', 3, ['INFANTRY', 'ARCHER', 'CAVALRY']),
  FIRST_STRIKE: e('先發制人', 'TACTIC', 2),
  HIT_AND_RUN: e('邊打邊退', 'TACTIC', 2),
  VALOR: e('奮勇', 'TACTIC', 2),
  CHAIN_ATTACK: e('連環計', 'TACTIC', 3),
  MILITARY_ORDER: e('軍令', 'RESOURCE', 2),
  SCOUT: e('偵察', 'RESOURCE', 1),
  REGROUP: e('整軍', 'RESOURCE', 1),
  SUPPLY: e('補給', 'RESOURCE', 4),
  LAST_STAND: e('背水一戰', 'RESOURCE', 0),
  LIGHTNING: e('落雷', 'DISASTER', 3),
  HEAVENLY_FIRE: e('天火', 'DISASTER', 5),
  EARTHQUAKE: e('地裂', 'DISASTER', 6),
  FOG: e('迷霧', 'DISASTER', 2),
  FROST: e('寒霜', 'DISASTER', 3),
});

/** Draw validity: only the named own unit types count (never AP, position, range or targets). */
export function isCardValidForArmy(id: CardIdV2, aliveOwnTypes: ReadonlySet<UnitType>): boolean {
  const req = CARD_CATALOG_V2[id].requires;
  return req === null || req.some((t) => aliveOwnTypes.has(t));
}

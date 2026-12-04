import type { CardId, Ruleset } from '../config/ruleset';
import type { CardMode } from '../domain/card';
import type { UnitType } from '../domain/unit';
import type { MoveMode } from '../movement/movement-profile';

/**
 * Card definitions (docs/CARD_CATALOG.md, v1.2-baseline). Counts and AP come
 * from `rules.cards`; shield values from `rules.shields`. This table only
 * states WHAT each mode does. Players never supply any of these values.
 */
export type CardEffect =
  | { readonly kind: 'BONUS_ATTACK'; readonly bonus: number }
  | { readonly kind: 'PINCER' }
  | { readonly kind: 'NORMAL_MOVE' }
  | {
      readonly kind: 'MULTI_MOVE';
      readonly unitType: UnitType;
      readonly moveMode: MoveMode;
      readonly maxUnits: number;
    }
  | { readonly kind: 'TYPED_MOVE'; readonly unitType: UnitType; readonly moveMode: MoveMode }
  | { readonly kind: 'VOLLEY'; readonly unitType: UnitType; readonly maxUnits: number }
  | { readonly kind: 'CHARGE'; readonly unitType: UnitType }
  | {
      readonly kind: 'SHIELD';
      readonly unitType: UnitType | null;
      readonly source: 'fortifyExclusive' | 'fortifyGeneric';
    };

export type GenericMode = CardEffect | 'TACTICAL_CONVERSION' | null;

export interface CardDefinitionSpec {
  /** "唯一" cards (no generic mode) use EXCLUSIVE as their only PLAY_CARD mode. */
  readonly exclusive: CardEffect;
  /** null = no generic mode; 'TACTICAL_CONVERSION' = generic via the TACTICAL_CONVERSION action only. */
  readonly generic: GenericMode;
}

const NORMAL_MOVE: CardEffect = { kind: 'NORMAL_MOVE' };

export const CARD_REGISTRY: Readonly<Record<CardId, CardDefinitionSpec>> = Object.freeze({
  ASSAULT: { exclusive: { kind: 'BONUS_ATTACK', bonus: 1 }, generic: null },
  HEAVY_STRIKE: { exclusive: { kind: 'BONUS_ATTACK', bonus: 2 }, generic: null },
  PINCER: { exclusive: { kind: 'PINCER' }, generic: null },
  MOBILIZE: { exclusive: NORMAL_MOVE, generic: null },
  MARCH: {
    exclusive: { kind: 'MULTI_MOVE', unitType: 'INFANTRY', moveMode: 'BASIC', maxUnits: 2 },
    generic: NORMAL_MOVE,
  },
  GALLOP: {
    exclusive: { kind: 'TYPED_MOVE', unitType: 'CAVALRY', moveMode: 'GALLOP' },
    generic: NORMAL_MOVE,
  },
  REPOSITION: {
    exclusive: { kind: 'MULTI_MOVE', unitType: 'ARCHER', moveMode: 'REPOSITION', maxUnits: 2 },
    generic: NORMAL_MOVE,
  },
  ARROW_VOLLEY: {
    exclusive: { kind: 'VOLLEY', unitType: 'ARCHER', maxUnits: 2 },
    generic: 'TACTICAL_CONVERSION',
  },
  CAVALRY_CHARGE: {
    exclusive: { kind: 'CHARGE', unitType: 'CAVALRY' },
    generic: 'TACTICAL_CONVERSION',
  },
  FORTIFY: {
    exclusive: { kind: 'SHIELD', unitType: 'INFANTRY', source: 'fortifyExclusive' },
    generic: { kind: 'SHIELD', unitType: null, source: 'fortifyGeneric' },
  },
});

/** Effect playable through PLAY_CARD for (card, mode), or null if the mode is not a PLAY_CARD mode. */
export function getCardEffect(cardId: CardId, mode: CardMode): CardEffect | null {
  const spec = CARD_REGISTRY[cardId];
  if (mode === 'EXCLUSIVE') return spec.exclusive;
  return spec.generic === null || spec.generic === 'TACTICAL_CONVERSION' ? null : spec.generic;
}

export function isConvertible(cardId: CardId, rules: Ruleset): boolean {
  return (
    rules.tacticalConversion.enabled &&
    rules.tacticalConversion.sourceCards.includes(cardId) &&
    CARD_REGISTRY[cardId].generic === 'TACTICAL_CONVERSION'
  );
}

export function cardActionPoints(rules: Ruleset, cardId: CardId): number {
  return rules.cards[cardId].actionPoints;
}

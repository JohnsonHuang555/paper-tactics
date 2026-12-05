import type { CardId, Ruleset } from '../../config/ruleset';
import type { CardInstance } from '../../domain/card';
import type { Seat, Unit } from '../../domain/unit';
import type { CardPreference } from '../ai-config';

/**
 * Board-dependent card utility (Phase 1D.1, AI_EVALUATION_SPEC.md §7).
 * A card's value depends on which of OUR unit types are alive (dead units make
 * exclusive effects useless; the generic fallback or the conversion keeps a
 * floor), its AP cost, and the strategy preference. Values are AI points, not
 * game values. Never reads the opponent's hand.
 */
interface Alive {
  readonly INFANTRY: number;
  readonly ARCHER: number;
  readonly CAVALRY: number;
  readonly units: number;
}

export function aliveOf(units: readonly Unit[], seat: Seat): Alive {
  const own = units.filter((u) => u.owner === seat);
  const n = (t: Unit['type']) => own.filter((u) => u.type === t).length;
  return { INFANTRY: n('INFANTRY'), ARCHER: n('ARCHER'), CAVALRY: n('CAVALRY'), units: own.length };
}

const CONVERSION_FLOOR = 1.2; // a convertible card is always worth a 0-AP redraw

export function cardUtility(
  rules: Ruleset,
  card: CardId,
  alive: Alive,
  preference: CardPreference,
): number {
  const has = (n: number) => n > 0;
  let v: number;
  switch (card) {
    case 'ASSAULT':
      v = 3;
      break;
    case 'HEAVY_STRIKE':
      v = 3.5;
      break;
    case 'PINCER':
      v = alive.units >= 2 ? 3 : 0.5;
      break;
    case 'MOBILIZE':
      v = 2.5;
      break;
    case 'MARCH':
      v = has(alive.INFANTRY) ? 2 + 0.5 * Math.min(2, alive.INFANTRY) : 1.5;
      break;
    case 'GALLOP':
      v = has(alive.CAVALRY) ? 2.8 : 1.5;
      break;
    case 'REPOSITION':
      v = has(alive.ARCHER) ? 2 + 0.3 * Math.min(2, alive.ARCHER) : 1.5;
      break;
    case 'ARROW_VOLLEY':
      v = has(alive.ARCHER) ? 2.5 + 0.8 * Math.min(1, alive.ARCHER - 1) : CONVERSION_FLOOR;
      break;
    case 'CAVALRY_CHARGE':
      v = has(alive.CAVALRY) ? 3.2 : CONVERSION_FLOOR;
      break;
    case 'FORTIFY':
      v = has(alive.INFANTRY) ? 2.4 : 1.6;
      break;
    default: {
      const unreachable: never = card;
      return unreachable;
    }
  }
  // Cheaper cards are more flexible (heavy strike costs the whole turn).
  const ap = rules.cards[card].actionPoints;
  v = v / Math.max(1, ap) + (ap > 1 ? 1 : 0);
  return v * (preference[card] ?? 1);
}

/** Hand value: best `handLimit` cards at full value, the rest heavily discounted. */
export function handUtility(
  rules: Ruleset,
  hand: readonly CardInstance[],
  alive: Alive,
  preference: CardPreference,
): number {
  const values = hand
    .map((c) => cardUtility(rules, c.definitionId, alive, preference))
    .sort((a, b) => b - a);
  return values.reduce((s, v, i) => s + (i < rules.turn.handLimit ? v : v * 0.3), 0);
}

/** Expected utility of one card drawn uniformly from `pool` (own unseen cards only). */
export function expectedDrawUtility(
  rules: Ruleset,
  pool: readonly CardId[],
  alive: Alive,
  preference: CardPreference,
): number {
  if (pool.length === 0) return 0;
  return pool.reduce((s, c) => s + cardUtility(rules, c, alive, preference), 0) / pool.length;
}

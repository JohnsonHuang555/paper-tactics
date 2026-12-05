import type { CardId } from '../../config/ruleset';

/**
 * Approximate belief about the opponent's hand (Phase 1D.1, AI_SEARCH_SPEC.md §6).
 *
 * Input is PUBLIC information only: the opponent's unseen multiset
 * (deck composition − its CURRENT public discard pile; after a reshuffle the
 * discarded cards are back in the deck, so nothing is subtracted permanently)
 * and its public hand COUNT. Assumption (explicitly approximate): the hand is a
 * uniformly random subset of the unseen cards. Real hands are NOT uniform
 * (players keep / play cards by choice), so these numbers are a heuristic
 * weight for conditional threats, never an exact probability.
 */
export interface HandBelief {
  readonly unseen: readonly CardId[];
  readonly handCount: number;
}

/** C(n, k) as a float (n ≤ 30 here, exact enough). */
function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i += 1) r = (r * (n - k + i)) / i;
  return r;
}

/** P(hand holds at least one card of `defs`) under the uniform-subset assumption. */
export function probabilityHolds(belief: HandBelief, defs: readonly CardId[]): number {
  const n = belief.unseen.length;
  const h = Math.min(belief.handCount, n);
  if (h <= 0 || n === 0) return 0;
  const k = belief.unseen.filter((d) => defs.includes(d)).length;
  const none = choose(n - k, h) / choose(n, h);
  const p = 1 - none;
  return Number.isFinite(p) ? Math.max(0, Math.min(1, p)) : 0;
}

/** Cards that enable card movement (normal / gallop / reposition) for some unit. */
export const MOVE_CARDS: readonly CardId[] = ['MOBILIZE', 'MARCH', 'GALLOP', 'REPOSITION'];
/** Cards that add damage or attacks, or move-then-attack. */
export const ATTACK_CARDS: readonly CardId[] = [
  'ASSAULT',
  'HEAVY_STRIKE',
  'PINCER',
  'ARROW_VOLLEY',
  'CAVALRY_CHARGE',
];

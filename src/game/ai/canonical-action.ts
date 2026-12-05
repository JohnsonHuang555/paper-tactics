import type { MatchAction } from '../domain/action';
import type { CardInstance } from '../domain/card';
import type { GameEvent } from '../domain/event';
import type { GameState } from '../domain/game-state';
import { canonicalJson } from '../replay/replay';

/**
 * Canonical actions (Phase 1D.1, AI_SEARCH_SPEC.md §3). Three DIFFERENT keys:
 *
 * 1. EXACT key — the full legal declaration (canonical JSON). Two actions are
 *    the same action iff their exact keys are equal. This is what is submitted,
 *    recorded and replayed; it is never rewritten.
 *
 * 2. SEMANTIC key — only for PROVEN equivalence: two declarations of the same
 *    seat in the same state whose formal resolution yields the identical next
 *    state AND the identical event list (e.g. a multi-step card whose first
 *    atomic step already wins: the engine stops, later steps never run). The
 *    key is computed from the formal resolution result, not guessed from HP
 *    and positions. Representatives keep their own exact declaration.
 *
 * 3. SEARCH-EQUIVALENCE key — a search-only optimisation: PLAY_CARD /
 *    TACTICAL_CONVERSION with the card INSTANCE replaced by its definition.
 *    Different instances of one definition resolve identically this turn, but
 *    they are NOT fully equivalent (hand order, timeout discards, remaining
 *    instance identity, replay text), so this key is used only to prune search
 *    branches; the representative is the first legal action of the group (the
 *    earliest-acquired instance, because legal actions follow hand order).
 */
export function exactActionKey(action: MatchAction): string {
  return canonicalJson(action);
}

export function searchEquivalenceKey(action: MatchAction, hand: readonly CardInstance[]): string {
  if (action.type === 'PLAY_CARD' || action.type === 'TACTICAL_CONVERSION') {
    const def = hand.find((c) => c.id === action.cardInstanceId)?.definitionId;
    if (def !== undefined) {
      return canonicalJson({ ...action, cardInstanceId: `def:${def}` });
    }
  }
  return exactActionKey(action);
}

/** Semantic key from a FORMAL resolution result (state + events); see (2) above. */
export function semanticOutcomeKey(next: GameState, events: readonly GameEvent[]): string {
  return canonicalJson({ state: { ...next, stateVersion: 0 }, events });
}

/**
 * Keep the first action of every search-equivalence group, in input order.
 * Returns the representatives and, for each, how many exact actions it stands for.
 */
export function dedupeForSearch<T extends MatchAction>(
  actions: readonly T[],
  hand: readonly CardInstance[],
): { readonly representatives: T[]; readonly merged: number } {
  const seen = new Set<string>();
  const representatives: T[] = [];
  for (const a of actions) {
    const k = searchEquivalenceKey(a, hand);
    if (seen.has(k)) continue;
    seen.add(k);
    representatives.push(a);
  }
  return { representatives, merged: actions.length - representatives.length };
}

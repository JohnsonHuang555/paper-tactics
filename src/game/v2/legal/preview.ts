import type { Seat } from '../../domain/unit';
import type { RulesetV2 } from '../config/ruleset-v2';
import type { StepRecordV2 } from '../cards/registry';
import type { GameErrorV2 } from '../domain/error';
import { projectEventV2, type ProjectedEventV2 } from '../domain/event';
import type { GameStateV2 } from '../domain/state';
import { checkPlayCardV2, resolvePlayCardV2 } from '../engine/apply';

/**
 * Information-safe preview (CARD_CATALOG_V2 §2.12).
 * - DETERMINISTIC (moves, attacks, shields, LAST_STAND): the real resolver on an isolated copy;
 *   its public events equal the committed ones. These effects never read hidden data.
 * - HIDDEN (MILITARY_ORDER, SUPPLY): the resolver is NOT run; only a summary derived from public
 *   counts. Never the drawn cards, deck order, the opponent's hand or RNG state.
 * Errors equal `applyActionV2`'s. Valid only for `stateVersion`.
 */
export type PreviewV2 =
  | { readonly ok: false; readonly error: GameErrorV2 }
  | {
      readonly ok: true;
      readonly kind: 'DETERMINISTIC';
      readonly stateVersion: number;
      readonly apAfter: number;
      readonly events: readonly ProjectedEventV2[];
      readonly steps: readonly StepRecordV2[];
      readonly terminalVictory: boolean;
    }
  | {
      readonly ok: true;
      readonly kind: 'HIDDEN';
      readonly stateVersion: number;
      readonly apAfter: number;
      readonly drawCount: number;
      readonly handDelta: { readonly min: number; readonly max: number };
      readonly mayReshuffle: boolean;
    };

export function previewPlayV2(s: GameStateV2, rules: RulesetV2, input: unknown): PreviewV2 {
  const pre = checkPlayCardV2(s, input);
  if (!pre.ok) return pre;
  const p = s.players[pre.seat];
  const apAfter = p.currentAP - pre.cost;
  if (pre.def.preview === 'HIDDEN' && pre.def.draw !== undefined) {
    const n = pre.def.draw.drawCount(rules);
    const handAfterPlay = p.hand.length - 1;
    // public counts only: at most every remaining card could be drawn, capped by the hand limit
    const drawable = Math.min(n, p.deck.length + p.discardPile.length);
    const kept = Math.min(drawable, rules.hand.limit - handAfterPlay);
    return {
      ok: true,
      kind: 'HIDDEN',
      stateVersion: s.stateVersion,
      apAfter,
      drawCount: n,
      handDelta: { min: -1, max: -1 + kept },
      mayReshuffle: p.deck.length < n && p.discardPile.length > 0,
    };
  }
  const r = resolvePlayCardV2(s, rules, input);
  if (!r.ok) return r;
  const viewer: Seat = pre.seat;
  return {
    ok: true,
    kind: 'DETERMINISTIC',
    stateVersion: s.stateVersion,
    apAfter: r.state.players[viewer].currentAP,
    events: r.events.map((e) => projectEventV2(e, viewer)),
    steps: r.steps,
    terminalVictory: r.steps.some((x) => x.outcome === 'VICTORY'),
  };
}

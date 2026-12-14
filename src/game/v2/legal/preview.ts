import type { Seat } from '../../domain/unit';
import type { RulesetV2 } from '../config/ruleset-v2';
import type { StepRecordV2 } from '../cards/registry';
import type { GameErrorV2 } from '../domain/error';
import { projectEventV2, type ProjectedEventV2 } from '../domain/event';
import type { GameStateV2 } from '../domain/state';
import { isCardIdV2 } from '../config/card-ids';
import { isCardValidForArmy } from '../config/catalog';
import { getDeckDefinitionV2 } from '../config/decks';
import { aliveTypes } from '../engine/atomic';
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
      readonly mayEnterChoice?: boolean;
      readonly looked?: number;
    };

/**
 * Information-safe draw summary from PUBLIC data only: own hand size, deck / discard COUNTS, the
 * public deck definition and the own alive unit types. Never the deck's kinds or order.
 * `mayReshuffle` is conservative (V2-B.1 F03): false only when the deck surely holds `n` valid
 * cards — i.e. deck.length ≥ n + (invalid copies the deck DEFINITION could contain). False
 * positives are allowed; a false "cannot reshuffle" is not.
 */
export function hiddenDrawSummaryV2(
  s: GameStateV2,
  rules: RulesetV2,
  seat: Seat,
  n: number,
  discardCount = 0,
): { drawCount: number; handDelta: { min: number; max: number }; mayReshuffle: boolean } {
  const p = s.players[seat];
  const spent = 1 + discardCount;
  const handAfterPlay = p.hand.length - spent;
  const drawable = Math.min(n, p.deck.length + p.discardPile.length);
  const kept = Math.max(0, Math.min(drawable, rules.hand.limit - handAfterPlay));
  const def = getDeckDefinitionV2(s.deckId);
  const army = aliveTypes(s, seat);
  let invalidCopies = Number.POSITIVE_INFINITY;
  if (def !== null) {
    invalidCopies = 0;
    for (const [id, count] of Object.entries(def.cards)) {
      if (isCardIdV2(id) && !isCardValidForArmy(id, army)) invalidCopies += count;
    }
  }
  return {
    drawCount: n,
    handDelta: { min: -spent, max: -spent + kept },
    mayReshuffle: p.discardPile.length > 0 && p.deck.length < n + invalidCopies,
  };
}

export function previewPlayV2(s: GameStateV2, rules: RulesetV2, input: unknown): PreviewV2 {
  const pre = checkPlayCardV2(s, input);
  if (!pre.ok) return pre;
  const p = s.players[pre.seat];
  const apAfter = p.currentAP - pre.cost;
  if (pre.card.definitionId === 'SCOUT') {
    const looked = Math.min(3, p.deck.length > 0 ? p.deck.length : p.discardPile.length);
    return {
      ok: true,
      kind: 'HIDDEN',
      stateVersion: s.stateVersion,
      apAfter,
      drawCount: 0,
      looked,
      mayEnterChoice: looked > 0,
      handDelta: { min: -1, max: looked > 0 ? 0 : -1 },
      mayReshuffle: p.deck.length === 0 && p.discardPile.length > 0,
    };
  }
  if (pre.def.preview === 'HIDDEN' && pre.def.draw !== undefined) {
    return {
      ok: true,
      kind: 'HIDDEN',
      stateVersion: s.stateVersion,
      apAfter,
      ...hiddenDrawSummaryV2(
        s,
        rules,
        pre.seat,
        pre.def.draw.drawCount(rules, pre.params),
        pre.def.draw.discardCount?.(pre.params) ?? 0,
      ),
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

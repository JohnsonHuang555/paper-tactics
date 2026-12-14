import type { Seat } from '../../domain/unit';
import { getCardDefinitionV2 } from '../cards/registry';
import { CARD_CATALOG_V2 } from '../config/catalog';
import type { RulesetV2 } from '../config/ruleset-v2';
import type { CardParamsV2 } from '../domain/action';
import type { GameStateV2 } from '../domain/state';
import { openPlayWorkV2 } from '../engine/apply';
import {
  choiceKey,
  compareChoices,
  startsWithChoices,
  type CardChoiceV2,
  type LegalQueryStatsV2,
} from './choices';
import { legalPlaysOfCardV2 } from './enumerate';
import { sequenceNextChoices } from './sequence-legal';

export { choiceKey } from './choices';

export interface NextChoicesQueryV2 {
  readonly seat: Seat;
  readonly cardInstanceId: string;
  readonly partial: readonly CardChoiceV2[];
  /** When present, the query answers only for exactly this state version (else `stale`). */
  readonly expectedStateVersion?: number;
}

export interface NextOptionV2 {
  readonly choice: CardChoiceV2;
  readonly completesDeclaration: boolean;
  readonly terminalVictory: boolean;
  /**
   * Single-step / fixed cards: some declaration through this choice has a B-cancelled step.
   * Sequence cards (lazy, one step ahead): the step this choice completes — or, for a UNIT
   * choice, can complete — is B-cancelled.
   */
  readonly cancelsLaterStep: boolean;
}

/** CARD_CATALOG_V2 §2.14. Valid only for `stateVersion` (F12). */
export interface NextChoicesResultV2 {
  readonly stateVersion: number;
  /** `expectedStateVersion` was given and differs: nothing else is answered. */
  readonly stale: boolean;
  readonly partialValid: boolean;
  readonly canFinish: boolean;
  readonly terminalVictory: boolean;
  readonly needsMoreChoices: boolean;
  readonly nextOptions: readonly NextOptionV2[];
  readonly declaration: CardParamsV2 | null;
}

const empty = (s: GameStateV2, stale: boolean): NextChoicesResultV2 => ({
  stateVersion: s.stateVersion,
  stale,
  partialValid: false,
  canFinish: false,
  terminalVictory: false,
  needsMoreChoices: false,
  nextOptions: [],
  declaration: null,
});

/**
 * UI step-by-step query (CARD_CATALOG_V2 §2.14). Never uses AI budgets; complete and
 * deterministic; every next option extends to at least one legal declaration and every
 * `canFinish` declaration executes at the same `stateVersion`.
 * - Sequence cards (V2-C.1): PREFIX-DRIVEN (`sequenceNextChoices`): the prefix is validated on
 *   the temporary board and only the next step is generated — no complete listing.
 * - Other cards (≤ 3 choices, small): filtered from the complete enumeration of the card.
 */
export function nextChoicesV2(
  s: GameStateV2,
  rules: RulesetV2,
  q: NextChoicesQueryV2,
  stats?: LegalQueryStatsV2,
): NextChoicesResultV2 {
  if (q.expectedStateVersion !== undefined && q.expectedStateVersion !== s.stateVersion) {
    return empty(s, true);
  }
  if (s.turn.phase !== 'ACTION') return empty(s, false);
  const card = s.players[q.seat].hand.find((c) => c.id === q.cardInstanceId);
  if (card === undefined) return empty(s, false);
  const def = getCardDefinitionV2(card.definitionId);
  if (def?.sequence !== undefined) {
    const cost = CARD_CATALOG_V2[card.definitionId].ap;
    if (s.phase !== 'BATTLE' || s.turn.activeSeat !== q.seat) return empty(s, false);
    if (s.players[q.seat].currentAP < cost) return empty(s, false);
    const w0 = openPlayWorkV2(s, q.seat, card, cost);
    const r = sequenceNextChoices(w0, rules, q.seat, def.sequence, q.partial, stats);
    return {
      stateVersion: s.stateVersion,
      stale: false,
      ...r,
      needsMoreChoices: r.partialValid && !r.canFinish,
    };
  }
  const plays = legalPlaysOfCardV2(s, rules, q.seat, card, stats);
  const matching = plays.filter((p) => startsWithChoices(p.choices, q.partial));
  const exact = matching.find((p) => p.choices.length === q.partial.length);
  const options = new Map<
    string,
    { choice: CardChoiceV2; completes: boolean; victory: boolean; cancels: boolean }
  >();
  for (const p of matching) {
    if (p.choices.length <= q.partial.length) continue;
    const choice = p.choices[q.partial.length] as CardChoiceV2;
    const key = choiceKey(choice);
    const o = options.get(key) ?? { choice, completes: false, victory: false, cancels: false };
    if (p.choices.length === q.partial.length + 1) {
      o.completes = true;
      o.victory = o.victory || p.terminalVictory;
    }
    o.cancels = o.cancels || p.cancelsLaterStep;
    options.set(key, o);
  }
  const nextOptions = [...options.values()]
    .sort((a, b) => compareChoices(a.choice, b.choice))
    .map((o) => ({
      choice: o.choice,
      completesDeclaration: o.completes,
      terminalVictory: o.victory,
      cancelsLaterStep: o.cancels,
    }));
  const partialValid = matching.length > 0;
  const canFinish = exact !== undefined;
  return {
    stateVersion: s.stateVersion,
    stale: false,
    partialValid,
    canFinish,
    terminalVictory: exact?.terminalVictory ?? false,
    needsMoreChoices: partialValid && !canFinish,
    nextOptions,
    declaration: exact?.action.params ?? null,
  };
}

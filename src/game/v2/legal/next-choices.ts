import type { Seat } from '../../domain/unit';
import type { RulesetV2 } from '../config/ruleset-v2';
import type { CardParamsV2 } from '../domain/action';
import type { GameStateV2 } from '../domain/state';
import { legalPlaysOfCardV2, type CardChoiceV2 } from './enumerate';

export interface NextChoicesQueryV2 {
  readonly seat: Seat;
  readonly cardInstanceId: string;
  readonly partial: readonly CardChoiceV2[];
}

export interface NextOptionV2 {
  readonly choice: CardChoiceV2;
  readonly completesDeclaration: boolean;
  readonly terminalVictory: boolean;
  readonly cancelsLaterStep: boolean;
}

/** CARD_CATALOG_V2 §2.14. Valid only for `stateVersion` (F12). */
export interface NextChoicesResultV2 {
  readonly stateVersion: number;
  readonly partialValid: boolean;
  readonly canFinish: boolean;
  readonly terminalVictory: boolean;
  readonly needsMoreChoices: boolean;
  readonly nextOptions: readonly NextOptionV2[];
  readonly declaration: CardParamsV2 | null;
}

export const choiceKey = (c: CardChoiceV2): string =>
  c.kind === 'CELL' ? `CELL:${c.position.x},${c.position.y}` : `${c.kind}:${c.unitId}`;

const KIND_RANK = { UNIT: 0, CELL: 1, TARGET: 2 } as const;
function compareChoices(a: CardChoiceV2, b: CardChoiceV2): number {
  if (a.kind !== b.kind) return KIND_RANK[a.kind] - KIND_RANK[b.kind];
  if (a.kind === 'CELL' && b.kind === 'CELL') {
    return a.position.y - b.position.y || a.position.x - b.position.x;
  }
  const ka = choiceKey(a);
  const kb = choiceKey(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

const startsWith = (full: readonly CardChoiceV2[], prefix: readonly CardChoiceV2[]): boolean =>
  prefix.length <= full.length &&
  prefix.every((c, i) => choiceKey(c) === choiceKey(full[i] as CardChoiceV2));

/**
 * UI step-by-step query (CARD_CATALOG_V2 §2.14). Built from the COMPLETE enumeration of this
 * card instance, so every next option extends to at least one legal declaration and every
 * `canFinish` declaration executes at the same `stateVersion`. Never uses AI budgets.
 */
export function nextChoicesV2(
  s: GameStateV2,
  rules: RulesetV2,
  q: NextChoicesQueryV2,
): NextChoicesResultV2 {
  const card = s.players[q.seat].hand.find((c) => c.id === q.cardInstanceId);
  const plays = card === undefined ? [] : legalPlaysOfCardV2(s, rules, q.seat, card);
  const matching = plays.filter((p) => startsWith(p.choices, q.partial));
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
    partialValid,
    canFinish,
    terminalVictory: exact?.terminalVictory ?? false,
    needsMoreChoices: partialValid && !canFinish,
    nextOptions,
    declaration: exact?.action.params ?? null,
  };
}

import { chebyshevDistance } from '../../board/distance';
import type { MovementProfile } from '../../config/ruleset';
import type { Position } from '../../domain/position';
import type { Unit } from '../../domain/unit';
import type { RulesetV2 } from '../config/ruleset-v2';
import type { GameStateV2 } from '../domain/state';
import { planMoveV2 } from '../engine/atomic';

/** One linearized choice of a card declaration (CARD_CATALOG_V2 §2.14). */
export type CardChoiceV2 =
  | { readonly kind: 'LINE'; readonly axis: 'ROW' | 'COLUMN'; readonly index: number }
  | { readonly kind: 'UNIT'; readonly unitId: string }
  | { readonly kind: 'CELL'; readonly position: Position }
  | { readonly kind: 'TARGET'; readonly unitId: string }
  | { readonly kind: 'HAND_CARD'; readonly cardInstanceId: string };

export const unitC = (unitId: string): CardChoiceV2 => ({ kind: 'UNIT', unitId });
export const targetC = (unitId: string): CardChoiceV2 => ({ kind: 'TARGET', unitId });
export const cellC = (position: Position): CardChoiceV2 => ({ kind: 'CELL', position });
export const handCardC = (cardInstanceId: string): CardChoiceV2 => ({
  kind: 'HAND_CARD',
  cardInstanceId,
});

export const choiceKey = (c: CardChoiceV2): string => {
  if (c.kind === 'LINE') return `LINE:${c.axis}:${c.index}`;
  if (c.kind === 'CELL') return `CELL:${c.position.x},${c.position.y}`;
  if (c.kind === 'HAND_CARD') return `HAND_CARD:${c.cardInstanceId}`;
  return `${c.kind}:${c.unitId}`;
};

const KIND_RANK = { UNIT: 0, CELL: 1, TARGET: 2, HAND_CARD: 3, LINE: 4 } as const;
/** Deterministic option order: UNIT < CELL < TARGET < HAND_CARD; cells by (y, x); ids lexicographically. */
export function compareChoices(a: CardChoiceV2, b: CardChoiceV2): number {
  if (a.kind !== b.kind) return KIND_RANK[a.kind] - KIND_RANK[b.kind];
  if (a.kind === 'CELL' && b.kind === 'CELL') {
    return a.position.y - b.position.y || a.position.x - b.position.x;
  }
  const ka = choiceKey(a);
  const kb = choiceKey(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

/** Does `full` start with `prefix` (by choice key)? */
export const startsWithChoices = (
  full: readonly CardChoiceV2[],
  prefix: readonly CardChoiceV2[],
): boolean =>
  prefix.length <= full.length &&
  prefix.every((c, i) => choiceKey(c) === choiceKey(full[i] as CardChoiceV2));

/**
 * Cells a unit can reach with `profile`, in (y, x) order, via the shared gate `planMoveV2` (path,
 * occupancy, ZoC). Cells beyond the profile's Chebyshev reach are skipped without planning.
 */
export function reachableCells(
  s: Pick<GameStateV2, 'units' | 'turn' | 'statuses'>,
  rules: RulesetV2,
  unit: Unit,
  profile: MovementProfile,
): Position[] {
  const out: Position[] = [];
  for (let y = 0; y < rules.board.height; y += 1) {
    for (let x = 0; x < rules.board.width; x += 1) {
      const d = { x, y };
      if (chebyshevDistance(unit.position, d) > profile.maxDistance) continue;
      if (planMoveV2(s, rules, unit, d, profile).ok) out.push(d);
    }
  }
  return out;
}

/**
 * Optional counters for benchmarks / tests (F07, V2-C.1).
 * - candidates: generated (pruned) candidate declarations / steps
 * - resolverCalls: full `resolvePlayCardV2` runs (single-step cards)
 * - precheckCalls: `checkPlayCardV2` runs (hidden-information cards)
 * - stepCalls: shared sequence-step applications (sequence cards, prefix-driven)
 */
export interface LegalQueryStatsV2 {
  candidates: number;
  resolverCalls: number;
  precheckCalls: number;
  stepCalls: number;
}

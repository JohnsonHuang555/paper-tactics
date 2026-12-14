import { errV2, type GameErrorV2 } from '../domain/error';
import type { GameEventV2 } from '../domain/event';
import type { GameStateV2 } from '../domain/state';
import type { AtomicV2 } from '../engine/atomic';

/** How a step of a card ended (CARD_CATALOG_V2 §2.6: A executed / B cancelled / C victory). */
export type StepOutcomeV2 = 'EXECUTED' | 'CANCELLED' | 'VICTORY';
export interface StepRecordV2 {
  readonly effect:
    | 'MOVE'
    | 'FIXED_DAMAGE'
    | 'ATTACK'
    | 'SWAP'
    | 'SHIELD'
    | 'HEAL'
    | 'STATUS'
    | 'DRAW'
    | 'TEMP_AP'
    | 'DISCARD_FROM_HAND'
    | 'CHOICE';
  readonly outcome: StepOutcomeV2;
}

/** The transaction's working copy (never the committed state). */
export interface CardWorkV2 {
  state: GameStateV2;
  readonly events: GameEventV2[];
  readonly steps: StepRecordV2[];
}

/** An independent branch of a work (states are immutable values, so sharing them is safe). */
export const forkWork = (w: CardWorkV2): CardWorkV2 => ({
  state: w.state,
  events: [...w.events],
  steps: [...w.steps],
});

/**
 * V2-C.1 F09 — multi-step integrity, checked after EVERY atomic step (not only at commit): unit
 * ids unique, one unit per cell, at most one king per seat. Cheap (≤ 14 units). A violation is
 * an engine defect and rejects the whole card (`INVALID_STATE`).
 */
export function stepIntegrityIssue(s: GameStateV2): string | null {
  const ids = new Set<string>();
  const cells = new Set<string>();
  const kings = [0, 0];
  for (const u of s.units) {
    if (ids.has(u.id)) return `duplicate unit ${u.id}`;
    ids.add(u.id);
    const cell = `${String(u.position.x)},${String(u.position.y)}`;
    if (cells.has(cell)) return `two units on ${cell}`;
    cells.add(cell);
    if (u.type === 'KING') kings[u.owner] = (kings[u.owner] ?? 0) + 1;
  }
  if ((kings[0] ?? 0) > 1 || (kings[1] ?? 0) > 1) return 'more than one king for a seat';
  return null;
}

/** Apply one atomic effect to the work; returns an error or the step outcome. */
export function step(
  w: CardWorkV2,
  effect: StepRecordV2['effect'],
  r: AtomicV2,
): GameErrorV2 | StepOutcomeV2 {
  if (!r.ok) return r.error;
  const broken = stepIntegrityIssue(r.state);
  if (broken !== null) return errV2('INVALID_STATE', `step broke an invariant: ${broken}`);
  w.state = r.state;
  w.events.push(...r.events);
  const outcome: StepOutcomeV2 = r.state.result !== null ? 'VICTORY' : 'EXECUTED';
  w.steps.push({ effect, outcome });
  return outcome;
}

/** Record a B-class cancelled attack (CARD_CATALOG_V2 §2.7): event + CANCELLED step. */
export function cancelAttack(w: CardWorkV2, attackerId: string, targetId: string): StepOutcomeV2 {
  w.events.push({ type: 'ATTACK_CANCELLED', attackerId, targetId, reason: 'TARGET_REMOVED' });
  w.steps.push({ effect: 'ATTACK', outcome: 'CANCELLED' });
  return 'CANCELLED';
}

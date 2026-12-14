import type { MovementProfile } from '../../config/ruleset';
import type { Position } from '../../domain/position';
import type { Seat, Unit, UnitType } from '../../domain/unit';
import type { RulesetV2 } from '../config/ruleset-v2';
import type { CardParamsV2 } from '../domain/action';
import { errV2, type GameErrorV2 } from '../domain/error';
import type { GameStateV2 } from '../domain/state';
import { attackV2, inStandardRange, isErr, moveV2, ownUnit, unitById } from '../engine/atomic';
import { cancelAttack, step, type CardWorkV2, type StepOutcomeV2 } from './work';

/**
 * V2-C.1 sequence cards: a declaration is an ordered list of MOVE or ATTACK steps resolved one
 * after another on the board left by the previous step (CARD_CATALOG_V2 §2.5 / §2.6).
 *   MARCH (≤2, infantry) · REPOSITION (≤2, archers) · FULL_ADVANCE (≤3) — MOVE, distinct units
 *   FORCED_MARCH — MOVE ×2, the SAME unit (2nd move on the board after the 1st)
 *   ARROW_VOLLEY (≤2, archers) · DECISIVE_BATTLE (≤3) — ATTACK, distinct attackers
 *   CHAIN_ATTACK — ATTACK ×2, the SAME unit · HIT_AND_RUN — ATTACK then MOVE, the SAME unit (V2-C.2)
 *
 * ONE rule implementation (`applySequenceStep`) is shared by the resolver, the complete legal
 * enumeration and the step-by-step UI query, so the three can never disagree.
 */
export type SeqStepV2 =
  | { readonly kind: 'MOVE'; readonly unitId: string; readonly destination: Position }
  | { readonly kind: 'ATTACK'; readonly attackerId: string; readonly targetId: string };

export interface SequenceSpecV2 {
  /**
   * The kind of each step (length = maxSteps): MARCH = [MOVE, MOVE], HIT_AND_RUN = [ATTACK, MOVE],
   * CHAIN_ATTACK = [ATTACK, ATTACK] …
   */
  readonly kinds: readonly SeqStepV2['kind'][];
  /** Mandatory steps (a shorter declaration is legal only as a terminal prefix). */
  readonly minSteps: number;
  readonly maxSteps: number;
  /** DISTINCT: every step a different unit. SAME: every step the first step's unit. */
  readonly unit: 'DISTINCT' | 'SAME';
  readonly actorTypes?: readonly UnitType[];
  /** MOVE: the step's movement profile (chosen by the card, never by the player). */
  readonly moveProfile?: (rules: RulesetV2, unit: Unit) => MovementProfile;
  /** Card parameters → steps (after strict parsing). */
  readonly toSteps: (params: unknown) => readonly SeqStepV2[];
  /** Steps → the canonical card parameters (enumeration / UI declaration). */
  readonly toParams: (steps: readonly SeqStepV2[]) => CardParamsV2;
}

export const actorOf = (st: SeqStepV2): string => (st.kind === 'MOVE' ? st.unitId : st.attackerId);

/**
 * One step of a sequence card on the work. `origin` = the board when the card started resolving
 * (after the cost was paid); it gives the last position of a target removed by an earlier step
 * of the SAME card (B-class ghost target, §2.6). Returns an error or the step outcome.
 */
export function applySequenceStep(
  w: CardWorkV2,
  rules: RulesetV2,
  seat: Seat,
  spec: SequenceSpecV2,
  origin: GameStateV2,
  prev: readonly SeqStepV2[],
  st: SeqStepV2,
): GameErrorV2 | StepOutcomeV2 {
  if (st.kind !== spec.kinds[prev.length]) {
    return errV2('INVALID_CARD_PARAMS', 'wrong step kind for the card');
  }
  const actorId = actorOf(st);
  const first = prev[0];
  if (spec.unit === 'DISTINCT' && prev.some((p) => actorOf(p) === actorId)) {
    return errV2('DUPLICATE_UNIT', `${actorId} is already used by this card`);
  }
  if (spec.unit === 'SAME' && first !== undefined && actorOf(first) !== actorId) {
    return errV2('INVALID_CARD_PARAMS', 'every step must use the same unit');
  }
  const actor = ownUnit(w.state, seat, actorId);
  if (isErr(actor)) return actor;
  if (spec.actorTypes !== undefined && !spec.actorTypes.includes(actor.type)) {
    return errV2('WRONG_UNIT_TYPE', `${actor.type} cannot perform this card`);
  }
  if (st.kind === 'MOVE') {
    const profile = spec.moveProfile?.(rules, actor);
    if (profile === undefined) return errV2('INVALID_STATE', 'card has no movement profile');
    return step(w, 'MOVE', moveV2(w.state, rules, seat, actorId, st.destination, profile));
  }
  if (unitById(w.state, st.targetId) !== undefined) {
    return step(w, 'ATTACK', attackV2(w.state, rules, seat, actorId, st.targetId, 0));
  }
  // B: removed by an earlier step of this card → ghost-target validation, then cancel
  const ghost = unitById(origin, st.targetId);
  if (ghost === undefined || ghost.owner === seat) {
    return errV2('TARGET_NOT_FOUND', `no enemy unit ${st.targetId}`);
  }
  if (!inStandardRange(w.state, rules, actor, ghost.position)) {
    return errV2('TARGET_OUT_OF_RANGE', `${actorId} could not have attacked ${st.targetId}`);
  }
  return cancelAttack(w, actorId, st.targetId);
}

/**
 * The resolver of a sequence card: steps in declared order; a victory must be the LAST declared
 * step (TRAILING_AFTER_VICTORY otherwise); fewer than `minSteps` only as a terminal prefix
 * (INCOMPLETE_DECLARATION otherwise).
 */
export function resolveSequence(
  w: CardWorkV2,
  rules: RulesetV2,
  seat: Seat,
  spec: SequenceSpecV2,
  steps: readonly SeqStepV2[],
): GameErrorV2 | null {
  const origin = w.state;
  const prev: SeqStepV2[] = [];
  let last: StepOutcomeV2 | null = null;
  for (const st of steps) {
    if (last === 'VICTORY') {
      return errV2('TRAILING_AFTER_VICTORY', 'nothing may follow the winning step');
    }
    const o = applySequenceStep(w, rules, seat, spec, origin, prev, st);
    if (isErr(o)) return o;
    prev.push(st);
    last = o;
  }
  if (last !== 'VICTORY' && steps.length < spec.minSteps) {
    return errV2('INCOMPLETE_DECLARATION', `this card needs ${String(spec.minSteps)} steps`);
  }
  return null;
}

import type { Ruleset } from '../config/ruleset';
import type {
  AttackStep,
  CardParams,
  ChargeParams,
  MoveStep,
  PincerParams,
  PlayCardAction,
  TargetedAttackParams,
  UnitMoveParams,
  UnitParams,
} from '../domain/action';
import type { CardInstance, CardMode } from '../domain/card';
import type { GameState } from '../domain/game-state';
import { comparePositions, type Position } from '../domain/position';
import type { Seat } from '../domain/unit';
import { checkActionContext } from '../engine/eligibility';
import { getCardEffect, type CardEffect } from './card-registry';
import { resolvePlayCardInContext } from './card-resolution';
import { validateCardOwnership } from './deck-manager';
import { resolveTacticalConversion } from './tactical-conversion';

/**
 * Legal card queries (what `seat` could submit RIGHT NOW).
 *
 * Contract (tested):
 *  - Soundness: every enumerated PLAY_CARD passes validateAction.
 *  - Completeness: every PLAY_CARD that passes validateAction is enumerated.
 * Candidates are built from every own/enemy unit id and every board cell, so
 * nothing legal can be missed, then each one is resolved by the SAME transaction
 * code as applyAction (after one shared context check). Invalid state or a
 * blocked context → empty results.
 *
 * Partial selection: every effect's params are linearised into a sequence of
 * choices (unit → cell → target …). Given a chosen prefix, `getNextCardChoices`
 * returns the legal next choices computed from the FULL legal set, so e.g.
 * CAVALRY_CHARGE targets are those reachable from the chosen post-move cell.
 */
export type CardChoice =
  | { readonly kind: 'UNIT'; readonly unitId: string }
  | { readonly kind: 'CELL'; readonly position: Position }
  | { readonly kind: 'TARGET'; readonly targetId: string | null };

export interface CardPlayOption {
  readonly mode: CardMode;
  /** GENERIC of ARROW_VOLLEY / CAVALRY_CHARGE is only available as TACTICAL_CONVERSION. */
  readonly action: 'PLAY_CARD' | 'TACTICAL_CONVERSION';
}

const cells = (rules: Ruleset): Position[] => {
  const out: Position[] = [];
  for (let y = 0; y < rules.board.height; y += 1) {
    for (let x = 0; x < rules.board.width; x += 1) out.push({ x, y });
  }
  return out;
};

function candidates(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  effect: CardEffect,
): CardParams[] {
  const own = state.units.filter((u) => u.owner === seat).map((u) => u.id);
  const enemy = state.units.filter((u) => u.owner !== seat).map((u) => u.id);
  const board = cells(rules);
  const moveSteps = (): MoveStep[] =>
    own.flatMap((unitId) => board.map((destination) => ({ unitId, destination })));
  const attackSteps = (): AttackStep[] =>
    own.flatMap((attackerId) => enemy.map((targetId) => ({ attackerId, targetId })));
  switch (effect.kind) {
    case 'BONUS_ATTACK':
      return attackSteps() satisfies TargetedAttackParams[];
    case 'PINCER':
      return own.flatMap((a) =>
        own
          .filter((b) => b !== a)
          .flatMap((b) =>
            enemy.map((targetId): PincerParams => ({ attackerIds: [a, b], targetId })),
          ),
      );
    case 'NORMAL_MOVE':
    case 'TYPED_MOVE':
      return moveSteps() satisfies UnitMoveParams[];
    case 'MULTI_MOVE': {
      const singles = moveSteps();
      // Second steps are expanded from the state after the first (see enumerate).
      return singles.map((m) => ({ moves: [m] }));
    }
    case 'VOLLEY': {
      const singles = attackSteps();
      const out: CardParams[] = singles.map((a) => ({ attacks: [a] }));
      for (const a of singles) {
        for (const b of singles) if (b.attackerId !== a.attackerId) out.push({ attacks: [a, b] });
      }
      return out;
    }
    case 'CHARGE':
      return moveSteps().flatMap((m) =>
        [null, ...enemy].map((targetId): ChargeParams => ({ ...m, targetId })),
      );
    case 'SHIELD':
      return own.map((unitId): UnitParams => ({ unitId }));
    default: {
      const unreachable: never = effect;
      return unreachable;
    }
  }
}

/**
 * Lazily yields every legal PLAY_CARD for one card + mode (nothing if blocked).
 * Deterministic order. Shared by the full enumeration and the existence check.
 */
function* legalCardPlays(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: string,
  mode: CardMode,
): Generator<PlayCardAction> {
  if (checkActionContext(state, rules, seat) !== null) return;
  const card = validateCardOwnership(state.players[seat], cardInstanceId);
  if (card === undefined) return;
  const effect = getCardEffect(card.definitionId, mode);
  if (effect === null) return;
  const make = (params: CardParams): PlayCardAction => ({
    type: 'PLAY_CARD',
    seat,
    cardInstanceId,
    mode,
    params,
  });
  const legal = (a: PlayCardAction) => resolvePlayCardInContext(state, rules, a).ok;
  const firsts: MoveStep[] = [];
  for (const params of candidates(state, rules, seat, effect)) {
    const a = make(params);
    if (!legal(a)) continue;
    if (effect.kind === 'MULTI_MOVE')
      firsts.push((params as { moves: readonly MoveStep[] }).moves[0] as MoveStep);
    yield a;
  }
  if (effect.kind === 'MULTI_MOVE') {
    // A 2-step play can only be legal if its first step is legal alone (same resolution prefix).
    const board = cells(rules);
    const own = state.units.filter((u) => u.owner === seat).map((u) => u.id);
    for (const first of firsts) {
      for (const unitId of own) {
        if (unitId === first.unitId) continue;
        for (const destination of board) {
          const a = make({ moves: [first, { unitId, destination }] });
          if (legal(a)) yield a;
        }
      }
    }
  }
}

/** Every legal PLAY_CARD for one card + mode (empty if none / blocked). Deterministic order. */
export function enumerateLegalCardPlays(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: string,
  mode: CardMode,
): PlayCardAction[] {
  return [...legalCardPlays(state, rules, seat, cardInstanceId, mode)];
}

/** Is there at least one legal PLAY_CARD for this card + mode? (stops at the first one) */
export function hasLegalCardPlay(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: string,
  mode: CardMode,
): boolean {
  return !legalCardPlays(state, rules, seat, cardInstanceId, mode).next().done;
}

function linearise(effect: CardEffect, params: CardParams): CardChoice[] {
  const unit = (unitId: string): CardChoice => ({ kind: 'UNIT', unitId });
  const cell = (position: Position): CardChoice => ({ kind: 'CELL', position });
  const target = (targetId: string | null): CardChoice => ({ kind: 'TARGET', targetId });
  switch (effect.kind) {
    case 'BONUS_ATTACK': {
      const p = params as TargetedAttackParams;
      return [unit(p.attackerId), target(p.targetId)];
    }
    case 'PINCER': {
      const p = params as PincerParams;
      return [unit(p.attackerIds[0]), unit(p.attackerIds[1]), target(p.targetId)];
    }
    case 'NORMAL_MOVE':
    case 'TYPED_MOVE': {
      const p = params as UnitMoveParams;
      return [unit(p.unitId), cell(p.destination)];
    }
    case 'MULTI_MOVE':
      return (params as { moves: readonly MoveStep[] }).moves.flatMap((m) => [
        unit(m.unitId),
        cell(m.destination),
      ]);
    case 'VOLLEY':
      return (params as { attacks: readonly AttackStep[] }).attacks.flatMap((a) => [
        unit(a.attackerId),
        target(a.targetId),
      ]);
    case 'CHARGE': {
      const p = params as ChargeParams;
      return [unit(p.unitId), cell(p.destination), target(p.targetId)];
    }
    case 'SHIELD':
      return [unit((params as UnitParams).unitId)];
    default: {
      const unreachable: never = effect;
      return unreachable;
    }
  }
}

const choiceKey = (c: CardChoice): string =>
  c.kind === 'UNIT'
    ? `U:${c.unitId}`
    : c.kind === 'CELL'
      ? `C:${c.position.x},${c.position.y}`
      : `T:${String(c.targetId)}`;

/** Legal next choices after `prefix`, and whether `prefix` is already a complete legal play. */
export function getNextCardChoices(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: string,
  mode: CardMode,
  prefix: readonly CardChoice[] = [],
): { readonly choices: CardChoice[]; readonly canFinish: boolean } {
  const card = validateCardOwnership(state.players[seat], cardInstanceId);
  const effect = card === undefined ? null : getCardEffect(card.definitionId, mode);
  if (effect === null) return { choices: [], canFinish: false };
  const want = prefix.map(choiceKey);
  const next = new Map<string, CardChoice>();
  let canFinish = false;
  for (const a of enumerateLegalCardPlays(state, rules, seat, cardInstanceId, mode)) {
    const seq = linearise(effect, a.params);
    if (seq.length < want.length || !want.every((k, i) => choiceKey(seq[i] as CardChoice) === k))
      continue;
    const c = seq[want.length];
    if (c === undefined) canFinish = true;
    else next.set(choiceKey(c), c);
  }
  return { choices: [...next.keys()].sort().map((k) => next.get(k) as CardChoice), canFinish };
}

/** Units / targets selectable next (UNIT and TARGET choices). `null` = "no target" (charge onto the base). */
export function getLegalCardTargets(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: string,
  mode: CardMode,
  prefix: readonly CardChoice[] = [],
): (string | null)[] {
  return getNextCardChoices(state, rules, seat, cardInstanceId, mode, prefix).choices.flatMap(
    (c) => (c.kind === 'UNIT' ? [c.unitId] : c.kind === 'TARGET' ? [c.targetId] : []),
  );
}

/** Cells selectable next (after a unit was chosen). */
export function getLegalCardDestinations(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: string,
  mode: CardMode,
  prefix: readonly CardChoice[] = [],
): Position[] {
  return getNextCardChoices(state, rules, seat, cardInstanceId, mode, prefix)
    .choices.flatMap((c) => (c.kind === 'CELL' ? [c.position] : []))
    .sort(comparePositions);
}

/** Modes in which this hand card can legally be used right now. */
export function getAvailableCardModes(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: string,
): CardPlayOption[] {
  if (checkActionContext(state, rules, seat) !== null) return [];
  const out: CardPlayOption[] = [];
  for (const mode of ['EXCLUSIVE', 'GENERIC'] as const) {
    if (hasLegalCardPlay(state, rules, seat, cardInstanceId, mode)) {
      out.push({ mode, action: 'PLAY_CARD' });
    }
  }
  if (
    resolveTacticalConversion(state, rules, { type: 'TACTICAL_CONVERSION', seat, cardInstanceId })
      .ok
  ) {
    out.push({ mode: 'GENERIC', action: 'TACTICAL_CONVERSION' });
  }
  return out;
}

/** Hand cards (acquisition order) with at least one legal use. Owner-only information. */
export function getPlayableCards(state: GameState, rules: Ruleset, seat: Seat): CardInstance[] {
  if (checkActionContext(state, rules, seat) !== null) return [];
  return state.players[seat].hand.filter(
    (c) => getAvailableCardModes(state, rules, seat, c.id).length > 0,
  );
}

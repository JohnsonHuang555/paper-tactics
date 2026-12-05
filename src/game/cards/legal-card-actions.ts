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
import type { Seat, Unit } from '../domain/unit';
import { checkActionContext } from '../engine/eligibility';
import { cardActionPoints, getCardEffect, type CardEffect } from './card-registry';
import { resolvePlayCardInContext } from './card-resolution';
import { validateCardOwnership } from './deck-manager';
import { checkTacticalConversionInContext } from './tactical-conversion';

/**
 * Legal card queries (what `seat` could submit RIGHT NOW).
 *
 * Validation contract (Phase 1B.1 F02): every public query first runs the
 * same context check as applyAction (`checkActionContext`: full GameState
 * validation, version, phase, turn phase, active seat) EXACTLY ONCE, and only
 * then touches `state.players[seat]`. Invalid state / blocked context / card
 * not in hand / unknown mode → [] | false | { choices: [], canFinish: false }.
 * Candidates are then resolved with the context-free transaction code
 * (`resolvePlayCardInContext`), never re-validating the whole state.
 *
 * Result contract (tested against an independent brute-force oracle):
 *  - Soundness: every enumerated PLAY_CARD passes validateAction.
 *  - Completeness: every PLAY_CARD that passes validateAction is enumerated.
 *  - Deterministic order: units in `state.units` order, cells by (y, x).
 * Pre-filters (unit type, already moved / attacked, AP) only drop candidates
 * the transaction would reject anyway, so they never change the result set.
 *
 * Partial selection: every effect's params are linearised into a sequence of
 * choices (unit → cell → target …). Given a chosen prefix, the next choices
 * come from the FULL legal set, so every offered choice can be completed and
 * every prefix of a legal play is reachable. Choices are compared with a
 * typed key (`null` target ≠ the string "null").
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

export interface NextCardChoices {
  readonly choices: CardChoice[];
  readonly canFinish: boolean;
}

const NO_CHOICES = (): NextCardChoices => ({ choices: [], canFinish: false });

const isSeat = (v: unknown): v is Seat => v === 0 || v === 1;
const isMode = (v: unknown): v is CardMode => v === 'EXCLUSIVE' || v === 'GENERIC';

/** Trusted, already-validated query context (internal only). */
interface CardQuery {
  readonly state: GameState;
  readonly rules: Ruleset;
  readonly seat: Seat;
  readonly card: CardInstance;
  readonly mode: CardMode;
  readonly effect: CardEffect;
}

/** Context check for one seat. Call once per public query. */
function contextOk(state: GameState, rules: Ruleset, seat: unknown): seat is Seat {
  return isSeat(seat) && checkActionContext(state, rules, seat) === null;
}

/** Card lookup after `contextOk` passed. null = no PLAY_CARD can exist (incl. AP short). */
function cardQueryInContext(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: unknown,
  mode: unknown,
): CardQuery | null {
  if (typeof cardInstanceId !== 'string' || !isMode(mode)) return null;
  const card = validateCardOwnership(state.players[seat], cardInstanceId);
  if (card === undefined) return null;
  const effect = getCardEffect(card.definitionId, mode);
  if (effect === null) return null;
  if (state.turn.actionPoints < cardActionPoints(rules, card.definitionId)) return null;
  return { state, rules, seat, card, mode, effect };
}

function openCardQuery(
  state: GameState,
  rules: Ruleset,
  seat: unknown,
  cardInstanceId: unknown,
  mode: unknown,
): CardQuery | null {
  return contextOk(state, rules, seat)
    ? cardQueryInContext(state, rules, seat, cardInstanceId, mode)
    : null;
}

const cells = (rules: Ruleset): Position[] => {
  const out: Position[] = [];
  for (let y = 0; y < rules.board.height; y += 1) {
    for (let x = 0; x < rules.board.width; x += 1) out.push({ x, y });
  }
  return out;
};

/** Own units that could take part in `effect` (type / per-turn usage pre-filter). */
function actors(q: CardQuery): string[] {
  const { state, seat, effect } = q;
  const moved = (u: Unit) => state.turn.movedUnitIds.includes(u.id);
  const attacked = (u: Unit) => state.turn.attackedUnitIds.includes(u.id);
  const typeOk = (u: Unit) =>
    !('unitType' in effect) || effect.unitType === null || u.type === effect.unitType;
  const usable = (u: Unit): boolean => {
    switch (effect.kind) {
      case 'BONUS_ATTACK':
      case 'PINCER':
      case 'VOLLEY':
        return !attacked(u);
      case 'NORMAL_MOVE':
      case 'TYPED_MOVE':
      case 'MULTI_MOVE':
        return !moved(u);
      case 'CHARGE':
        return !moved(u) && !attacked(u);
      case 'SHIELD':
        return true;
      default: {
        const unreachable: never = effect;
        return unreachable;
      }
    }
  };
  return state.units.filter((u) => u.owner === seat && typeOk(u) && usable(u)).map((u) => u.id);
}

function candidates(q: CardQuery): CardParams[] {
  const { state, rules, seat, effect } = q;
  const own = actors(q);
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
    case 'MULTI_MOVE':
      // Second steps are expanded from the legal first steps (see legalCardPlays).
      return moveSteps().map((m) => ({ moves: [m] }));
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
 * Deterministic work accounting for budgeted enumeration (Phase 1D.1a/1D.1b,
 * AI search). Owned by ONE caller (never global state). Before EVERY
 * candidate transaction dry-run the generator asks `tryConsumeCardCandidate()`,
 * which must atomically check AND consume all budgets that candidate uses
 * (one generated candidate + one card dry-run). On `false` the generator stops
 * immediately: no resolver call, no further candidates, no next unit pair.
 * A refused candidate consumes nothing.
 */
export interface CardWork {
  tryConsumeCardCandidate(): boolean;
}

/** Lazily yields every legal PLAY_CARD of a validated query. Deterministic order. */
function* legalCardPlays(q: CardQuery, work?: CardWork): Generator<PlayCardAction> {
  const { state, rules, seat, card, mode, effect } = q;
  const make = (params: CardParams): PlayCardAction => ({
    type: 'PLAY_CARD',
    seat,
    cardInstanceId: card.id,
    mode,
    params,
  });
  /** null = budget refused (stop); otherwise the formal dry-run verdict. */
  const legal = (a: PlayCardAction): boolean | null => {
    if (work !== undefined && !work.tryConsumeCardCandidate()) return null;
    return resolvePlayCardInContext(state, rules, a).ok;
  };
  const firsts: MoveStep[] = [];
  for (const params of candidates(q)) {
    const a = make(params);
    const ok = legal(a);
    if (ok === null) return;
    if (!ok) continue;
    if (effect.kind === 'MULTI_MOVE') {
      firsts.push((params as { moves: readonly MoveStep[] }).moves[0] as MoveStep);
    }
    yield a;
  }
  if (effect.kind === 'MULTI_MOVE') {
    // A 2-step play can only be legal if its first step is legal alone (same resolution prefix).
    const board = cells(rules);
    const own = actors(q);
    for (const first of firsts) {
      for (const unitId of own) {
        if (unitId === first.unitId) continue;
        for (const destination of board) {
          const a = make({ moves: [first, { unitId, destination }] });
          const ok = legal(a);
          if (ok === null) return;
          if (ok) yield a;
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
  const q = openCardQuery(state, rules, seat, cardInstanceId, mode);
  return q === null ? [] : [...legalCardPlays(q)];
}

/**
 * INTERNAL (trusted query host, Phase 1C.1): every legal PLAY_CARD when the
 * caller already validated this state once AND checked the turn context
 * (`checkTurnContext`) for `seat`. Same candidates and the same transaction
 * check as `enumerateLegalCardPlays`, without re-validating the whole state.
 */
export function legalCardPlaysInContext(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: string,
  mode: CardMode,
): PlayCardAction[] {
  const q = cardQueryInContext(state, rules, seat, cardInstanceId, mode);
  return q === null ? [] : [...legalCardPlays(q)];
}

/**
 * INTERNAL (AI search, Phase 1D.1a/1D.1b): like `legalCardPlaysInContext` but
 * every candidate dry-run must first obtain budget from `work`
 * (`tryConsumeCardCandidate`); enumeration stops at the first refusal. The
 * result is then a PREFIX of the full list — never presented as the complete
 * legal set. The public / host queries above never take a budget.
 */
export function legalCardPlaysBudgeted(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: string,
  mode: CardMode,
  work: CardWork,
): PlayCardAction[] {
  const q = cardQueryInContext(state, rules, seat, cardInstanceId, mode);
  return q === null ? [] : [...legalCardPlays(q, work)];
}

/** Is there at least one legal PLAY_CARD for this card + mode? (stops at the first one) */
export function hasLegalCardPlay(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: string,
  mode: CardMode,
): boolean {
  const q = openCardQuery(state, rules, seat, cardInstanceId, mode);
  return q !== null && legalCardPlays(q).next().done !== true;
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

/**
 * Unambiguous typed key: a JSON tuple, so `null` and the string "null" (or an
 * id that looks like a cell) can never collide. Returns null for anything that
 * is not a well-formed choice (untrusted prefixes from callers).
 */
function choiceKey(c: unknown): string | null {
  if (c === null || typeof c !== 'object') return null;
  const o = c as Record<string, unknown>;
  switch (o['kind']) {
    case 'UNIT':
      return typeof o['unitId'] === 'string' ? JSON.stringify(['UNIT', o['unitId']]) : null;
    case 'CELL': {
      const p = o['position'];
      if (p === null || typeof p !== 'object') return null;
      const { x, y } = p as Record<string, unknown>;
      return Number.isInteger(x) && Number.isInteger(y) ? JSON.stringify(['CELL', x, y]) : null;
    }
    case 'TARGET': {
      const t = o['targetId'];
      return t === null || typeof t === 'string' ? JSON.stringify(['TARGET', t]) : null;
    }
    default:
      return null;
  }
}

const KIND_RANK: Readonly<Record<CardChoice['kind'], number>> = { UNIT: 0, CELL: 1, TARGET: 2 };
const compareIds = (a: string | null, b: string | null): number =>
  a === b ? 0 : a === null ? -1 : b === null ? 1 : a < b ? -1 : 1;

/** Stable order: UNIT (by id) < CELL (by y, x) < TARGET (null first, then id). */
function compareChoices(a: CardChoice, b: CardChoice): number {
  if (a.kind !== b.kind) return KIND_RANK[a.kind] - KIND_RANK[b.kind];
  if (a.kind === 'UNIT' && b.kind === 'UNIT') return compareIds(a.unitId, b.unitId);
  if (a.kind === 'CELL' && b.kind === 'CELL') return comparePositions(a.position, b.position);
  if (a.kind === 'TARGET' && b.kind === 'TARGET') return compareIds(a.targetId, b.targetId);
  return 0;
}

/** Legal next choices after `prefix`, and whether `prefix` is already a complete legal play. */
export function getNextCardChoices(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: string,
  mode: CardMode,
  prefix: readonly CardChoice[] = [],
): NextCardChoices {
  if (!Array.isArray(prefix)) return NO_CHOICES();
  const want: string[] = [];
  for (let i = 0; i < prefix.length; i += 1) {
    const k = Object.hasOwn(prefix, i) ? choiceKey(prefix[i]) : null;
    if (k === null) return NO_CHOICES();
    want.push(k);
  }
  const q = openCardQuery(state, rules, seat, cardInstanceId, mode);
  if (q === null) return NO_CHOICES();
  const next = new Map<string, CardChoice>();
  let canFinish = false;
  for (const a of legalCardPlays(q)) {
    const seq = linearise(q.effect, a.params);
    if (seq.length < want.length) continue;
    if (!want.every((k, i) => choiceKey(seq[i]) === k)) continue;
    const c = seq[want.length];
    if (c === undefined) canFinish = true;
    else next.set(choiceKey(c) ?? '', c);
  }
  return { choices: [...next.values()].sort(compareChoices), canFinish };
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

/** Cells selectable next (after a unit was chosen), sorted by (y, x). */
export function getLegalCardDestinations(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: string,
  mode: CardMode,
  prefix: readonly CardChoice[] = [],
): Position[] {
  return getNextCardChoices(state, rules, seat, cardInstanceId, mode, prefix).choices.flatMap(
    (c) => (c.kind === 'CELL' ? [c.position] : []),
  );
}

/** Modes of a hand card, after the context check already passed. */
function cardModesInContext(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: unknown,
): CardPlayOption[] {
  const out: CardPlayOption[] = [];
  for (const mode of ['EXCLUSIVE', 'GENERIC'] as const) {
    const q = cardQueryInContext(state, rules, seat, cardInstanceId, mode);
    if (q !== null && legalCardPlays(q).next().done !== true) {
      out.push({ mode, action: 'PLAY_CARD' });
    }
  }
  if (typeof cardInstanceId === 'string') {
    const conv = checkTacticalConversionInContext(state, rules, {
      type: 'TACTICAL_CONVERSION',
      seat,
      cardInstanceId,
    });
    if (!('code' in conv)) out.push({ mode: 'GENERIC', action: 'TACTICAL_CONVERSION' });
  }
  return out;
}

/** Modes in which this hand card can legally be used right now. */
export function getAvailableCardModes(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  cardInstanceId: string,
): CardPlayOption[] {
  return contextOk(state, rules, seat)
    ? cardModesInContext(state, rules, seat, cardInstanceId)
    : [];
}

/** Hand cards (acquisition order) with at least one legal use. Owner-only information. */
export function getPlayableCards(state: GameState, rules: Ruleset, seat: Seat): CardInstance[] {
  if (!contextOk(state, rules, seat)) return [];
  return state.players[seat].hand.filter(
    (c) => cardModesInContext(state, rules, seat, c.id).length > 0,
  );
}

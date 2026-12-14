import { isInsideBoard, isSamePosition, isWellFormedPosition } from '../../board/coordinates';
import { deepFreeze } from '../../config/ruleset';
import { loneKingTimeoutAtTurnEnd } from '../../engine/lone-king';
import { hasExactKeys, isNonEmptyString, isPlainRecord } from '../../domain/input';
import type { GameResult } from '../../domain/game-state';
import type { Position } from '../../domain/position';
import { validateCompleteDeployment } from '../../deployment/army';
import { otherSeat, SEATS, UNIT_TYPES, type Seat, type Unit } from '../../domain/unit';
import {
  deriveSeatCardIdRngState,
  deriveSeatRngState,
  ENGINE_RANDOM_VERSION,
  isValidRngState,
} from '../../random/prng';
import { CARD_CATALOG_V2 } from '../config/catalog';
import {
  deckIdentityIssue,
  getDeckDefinitionV2,
  validateDeckV2,
  type DeckDefinitionV2,
} from '../config/decks';
import type { RulesetV2 } from '../config/ruleset-v2';
import {
  getCardDefinitionV2,
  type CardDefinitionV2,
  type CardWorkV2,
  type StepRecordV2,
} from '../cards/registry';
import { createDeckV2, drawBatchV2 } from '../deck/draw';
import { statusesAtTurnEnd, statusesAtTurnStart } from './status';
import { finishChoiceV2 } from './scout';
import type { GameActionV2, TimeoutCommandV2 } from '../domain/action';
import { errV2, type GameErrorV2 } from '../domain/error';
import type { GameEventV2 } from '../domain/event';
import type { CardInstanceV2, GameStateV2, PlayerStateV2 } from '../domain/state';
import { aliveTypes } from './atomic';
import { cardConservationIssues, validateStateV2 } from './validate';

export type ResultV2 =
  | { readonly ok: true; readonly state: GameStateV2; readonly events: readonly GameEventV2[] }
  | { readonly ok: false; readonly error: GameErrorV2 };

const fail = (code: GameErrorV2['code'], message: string): ResultV2 => ({
  ok: false,
  error: errV2(code, message),
});

const withPlayer = (s: GameStateV2, seat: Seat, p: PlayerStateV2): GameStateV2 => ({
  ...s,
  players: seat === 0 ? [p, s.players[1]] : [s.players[0], p],
});

// ------------------------------------------------------------------------------- turn flow

/** TURN_START (AP_AND_DECK_SPEC_V2 §7): AP growth, shields expire, natural draw of 1. */
function startTurn(
  s: GameStateV2,
  rules: RulesetV2,
  seat: Seat,
  turnNumber: number,
  events: GameEventV2[],
): GameStateV2 {
  const p = s.players[seat];
  const own = p.ownTurnNumber + 1;
  const maxAP = Math.min(own, rules.ap.cap);
  let next = withPlayer(s, seat, {
    ...p,
    ownTurnNumber: own,
    maxAP,
    currentAP: maxAP,
    lastStandUsedThisTurn: false,
  });
  next = {
    ...next,
    turn: {
      activeSeat: seat,
      turnNumber,
      phase: 'ACTION',
      hadProgressThisTurn: false,
      hadPlayerActionThisTurn: false,
    },
  };
  events.push({ type: 'TURN_STARTED', seat, turnNumber, ownTurnNumber: own, maxAP });
  next = statusesAtTurnStart(next, seat, events);
  const d = drawBatchV2(
    next.players[seat],
    seat,
    rules.hand.drawPerTurn,
    aliveTypes(next, seat),
    rules.hand.limit,
  );
  events.push(...d.events);
  return withPlayer(next, seat, d.player);
}

function finish(s: GameStateV2, result: GameResult, events: GameEventV2[]): GameStateV2 {
  events.push({ type: 'GAME_FINISHED', result });
  return { ...s, phase: 'FINISHED', result };
}

/**
 * TURN_END: unused AP is lost; then AFK (decided by the caller) > lone-king timeout >
 * no-progress / turn-limit draws; otherwise the other seat starts.
 */
function endTurn(
  s: GameStateV2,
  rules: RulesetV2,
  reason: 'END_TURN' | 'TIMEOUT',
  events: GameEventV2[],
): GameStateV2 {
  const seat = s.turn.activeSeat;
  let next = withPlayer(s, seat, { ...s.players[seat], currentAP: 0 });
  events.push({ type: 'TURN_ENDED', seat, turnNumber: s.turn.turnNumber, reason });
  next = statusesAtTurnEnd(next, seat, events);
  const lk = loneKingTimeoutAtTurnEnd(next);
  if (lk !== null) return finish(next, lk, events);
  const noProgress = next.turn.hadProgressThisTurn ? 0 : next.noProgressTurnCount + 1;
  next = { ...next, noProgressTurnCount: noProgress };
  if (noProgress >= rules.draw.noProgressTurnLimit) {
    return finish(next, { kind: 'DRAW', reason: 'DRAW_NO_PROGRESS' }, events);
  }
  if (next.turn.turnNumber >= rules.draw.totalTurnLimit) {
    return finish(next, { kind: 'DRAW', reason: 'DRAW_TURN_LIMIT' }, events);
  }
  return startTurn(next, rules, otherSeat(seat), next.turn.turnNumber + 1, events);
}

// ------------------------------------------------------------------------------- battle creation

/** Trusted battle setup (output of a completed deployment / reveal); same shape as V1's. */
export interface BattleSetupV2 {
  readonly matchId: string;
  /** uint32 match seed. Secret. */
  readonly seed: number;
  readonly firstSeat: Seat;
  readonly units: readonly Unit[];
  readonly bases: readonly [Position, Position];
}

const isUnitShape = (u: unknown): u is Unit => {
  if (!isPlainRecord(u)) return false;
  const type: unknown = u['type'];
  return (
    isNonEmptyString(u['id']) &&
    (u['owner'] === 0 || u['owner'] === 1) &&
    typeof type === 'string' &&
    (UNIT_TYPES as readonly string[]).includes(type) &&
    isWellFormedPosition(u['position']) &&
    Number.isSafeInteger(u['hp']) &&
    Number.isSafeInteger(u['maxHp']) &&
    Number.isSafeInteger(u['shield'])
  );
};

/**
 * V2-B.1 F01 — formal battle-creation validation (category A: trusted match setup). Never
 * throws on malformed data. Reuses the V1 deployment validators (pure, CoreRules only): budget,
 * ≤ maxUnits, exactly one king, per-type limits, deployment rows, king on the king row, integer
 * cells, unique ids, no overlap, full HP / no shield. Initial King-only armies stay legal.
 */
export function validateBattleSetupV2(rules: RulesetV2, setup: unknown): string[] {
  if (!isPlainRecord(setup)) return ['setup must be an object'];
  const issues: string[] = [];
  if (!isNonEmptyString(setup['matchId'])) issues.push('matchId must be non-empty');
  if (!isValidRngState(setup['seed'])) issues.push('seed must be a uint32');
  const firstSeat: unknown = setup['firstSeat'];
  if (firstSeat !== 0 && firstSeat !== 1) issues.push('firstSeat must be 0 or 1');
  const bases: unknown = setup['bases'];
  const okBases: Position[] | null =
    Array.isArray(bases) &&
    bases.length === 2 &&
    bases.every((b) => isWellFormedPosition(b) && isInsideBoard(b, rules.board))
      ? (bases as Position[])
      : null;
  if (okBases === null) issues.push('bases must be two board cells');
  const units: unknown = setup['units'];
  if (!Array.isArray(units)) return [...issues, 'units must be an array'];
  const bad = units.findIndex((u) => !isUnitShape(u));
  if (bad >= 0) return [...issues, `unit #${bad} is malformed (id, owner 0/1, type, position, hp)`];
  const typed = units as Unit[];
  const ids = new Set<string>();
  for (const u of typed) {
    if (ids.has(u.id)) issues.push(`unit id ${u.id} is duplicated`);
    ids.add(u.id);
  }
  for (const seat of SEATS) {
    const own = typed.filter((u) => u.owner === seat);
    issues.push(...validateCompleteDeployment(own, rules, seat));
    const base = okBases?.[seat];
    const king = own.find((u) => u.type === 'KING');
    if (base !== undefined && (king === undefined || !isSamePosition(king.position, base))) {
      issues.push(`seat ${seat}'s base must be its king's position at reveal`);
    }
  }
  return issues;
}

export interface CreateBattleV2Options {
  /** Engine development / tests only (V2_CORE_TEST). Default: `rules.defaultDeck`. */
  readonly deck?: DeckDefinitionV2;
  readonly initialStateVersion?: number;
}

export const DECK_SIZE_V2 = 30;

/** Battle start: per-seat shuffled deck + RNG, 5 opening cards, then the first seat's turn. */
export function createBattleV2(
  rules: RulesetV2,
  setup: BattleSetupV2,
  options: CreateBattleV2Options = {},
): ResultV2 {
  const deck = options.deck ?? rules.defaultDeck;
  const version = options.initialStateVersion ?? 0;
  const deckIssues = validateDeckV2(deck, DECK_SIZE_V2);
  const unimplemented = deckIssues.find((i) => i.code === 'DECK_HAS_UNIMPLEMENTED_CARD');
  if (unimplemented !== undefined) {
    return fail(
      'DECK_HAS_UNIMPLEMENTED_CARD',
      `deck ${deck.id} contains a card not implemented yet`,
    );
  }
  if (deckIssues.length > 0) return fail('INVALID_DECK', `deck ${deck.id} is invalid`);
  // V2-C.1 F08: a registered deck id must carry exactly its registered contents
  const identity = deckIdentityIssue(deck);
  if (identity !== null) return fail('INVALID_DECK', identity);
  // V2-C.2 F02: a registered deck is ALWAYS built from the registry's own definition, so the
  // caller's object (e.g. its key order) can never change the deck order, hand, ids or RNG.
  const canonical = getDeckDefinitionV2(deck.id) ?? deck;
  if (!Number.isSafeInteger(version) || version < 0) {
    return fail('INVALID_SETUP', 'bad state version');
  }
  const setupIssues = validateBattleSetupV2(rules, setup);
  if (setupIssues.length > 0) return fail('INVALID_SETUP', setupIssues.join('; '));
  const units: Unit[] = setup.units.map((u) => ({ ...u, position: { ...u.position } }));
  const events: GameEventV2[] = [];
  const players = SEATS.map((seat): PlayerStateV2 => {
    const d = createDeckV2(
      canonical,
      seat,
      deriveSeatRngState(setup.seed, seat),
      deriveSeatCardIdRngState(setup.seed, seat),
    );
    events.push(
      { type: 'DECK_INITIALIZED', seat, size: d.deck.length },
      { type: 'DECK_SHUFFLED', seat, reason: 'INITIAL', size: d.deck.length },
    );
    const empty: PlayerStateV2 = {
      ownTurnNumber: 0,
      maxAP: 0,
      currentAP: 0,
      lastStandUsedThisTurn: false,
      deck: d.deck,
      hand: [],
      discardPile: [],
      consecutiveAfkTimeouts: 0,
      rngState: d.rngState,
    };
    const opening = drawBatchV2(
      empty,
      seat,
      rules.hand.initial,
      aliveTypes({ units }, seat),
      rules.hand.limit,
    );
    events.push(...opening.events);
    return opening.player;
  });
  const hasArmy = (seat: Seat) => units.some((u) => u.owner === seat && u.type !== 'KING');
  const base: GameStateV2 = {
    family: 'V2',
    matchId: setup.matchId,
    rulesetVersion: rules.version,
    engineRandomVersion: ENGINE_RANDOM_VERSION,
    deckId: deck.id,
    stateVersion: version,
    phase: 'BATTLE',
    turn: {
      activeSeat: setup.firstSeat,
      turnNumber: 1,
      phase: 'ACTION',
      hadProgressThisTurn: false,
      hadPlayerActionThisTurn: false,
    },
    units,
    statuses: [],
    pendingChoice: null,
    bases: [{ ...setup.bases[0] }, { ...setup.bases[1] }],
    firstSeat: setup.firstSeat,
    players: [players[0] as PlayerStateV2, players[1] as PlayerStateV2],
    noProgressTurnCount: 0,
    result: null,
    // OD-21 (approved): initial King-only armies are exempt from the countdown.
    loneKing: { exempt: [!hasArmy(0), !hasArmy(1)], deadline: [null, null] },
  };
  const started = startTurn(base, rules, setup.firstSeat, 1, events);
  const issues = validateStateV2(started, rules, DECK_SIZE_V2);
  if (issues.length > 0) return fail('INVALID_SETUP', issues.join('; '));
  return { ok: true, state: deepFreeze(started), events: deepFreeze(events) };
}

// ------------------------------------------------------------------------------- actions

type Envelope =
  | {
      readonly kind: 'CHOOSE_CARD';
      readonly seat: Seat;
      readonly choiceId: string;
      readonly cardInstanceId: string;
      readonly expected: number | null;
    }
  | {
      readonly kind: 'PLAY_CARD';
      readonly seat: Seat;
      readonly cardInstanceId: string;
      readonly params: unknown;
      readonly expected: number | null;
    }
  | {
      readonly kind: 'END_TURN' | 'SURRENDER';
      readonly seat: Seat;
      readonly expected: number | null;
    };

const V1_ONLY = new Set(['BASIC_MOVE', 'BASIC_ATTACK', 'TACTICAL_CONVERSION', 'SELECT_DISCARDS']);

/** Strict action envelope parsing (unknown keys rejected; V1-only actions rejected). */
function parseEnvelope(input: unknown): Envelope | GameErrorV2 {
  if (!isPlainRecord(input)) return errV2('MALFORMED_ACTION', 'action must be an object');
  const type = input['type'];
  if (typeof type === 'string' && V1_ONLY.has(type)) {
    return errV2(
      'ACTION_NOT_IN_RULESET',
      `${type} does not exist in v2.0: battle actions are cards`,
    );
  }
  const seat = input['seat'];
  if (seat !== 0 && seat !== 1) return errV2('MALFORMED_ACTION', 'seat must be 0 or 1');
  const hasExpected = Object.hasOwn(input, 'expectedStateVersion');
  const ev: unknown = input['expectedStateVersion'];
  if (hasExpected && (!Number.isSafeInteger(ev) || (ev as number) < 0)) {
    return errV2('MALFORMED_ACTION', 'expectedStateVersion must be a non-negative integer');
  }
  const expected = hasExpected ? (ev as number) : null;
  const opt = hasExpected ? ['expectedStateVersion'] : [];
  if (type === 'PLAY_CARD') {
    if (!hasExactKeys(input, ['type', 'seat', 'cardInstanceId', 'params', ...opt])) {
      return errV2('MALFORMED_ACTION', 'PLAY_CARD has exactly type, seat, cardInstanceId, params');
    }
    if (!isNonEmptyString(input['cardInstanceId'])) return errV2('MALFORMED_ACTION', 'bad card id');
    return {
      kind: 'PLAY_CARD',
      seat,
      cardInstanceId: input['cardInstanceId'],
      params: input['params'],
      expected,
    };
  }
  if (type === 'CHOOSE_CARD') {
    if (!hasExactKeys(input, ['type', 'seat', 'choiceId', 'cardInstanceId', ...opt])) {
      return errV2('MALFORMED_ACTION', 'bad CHOOSE_CARD keys');
    }
    if (!isNonEmptyString(input['choiceId']) || !isNonEmptyString(input['cardInstanceId'])) {
      return errV2('MALFORMED_ACTION', 'bad choice or card id');
    }
    return {
      kind: type,
      seat,
      choiceId: input['choiceId'],
      cardInstanceId: input['cardInstanceId'],
      expected,
    };
  }
  if (type === 'END_TURN' || type === 'SURRENDER') {
    if (!hasExactKeys(input, ['type', 'seat', ...opt])) {
      return errV2('MALFORMED_ACTION', `${type} has exactly type and seat`);
    }
    return { kind: type, seat, expected };
  }
  return errV2('MALFORMED_ACTION', 'unknown action type');
}

function context(s: GameStateV2, env: Envelope, needsTurn: boolean): GameErrorV2 | null {
  if (s.phase === 'FINISHED' || s.result !== null)
    return errV2('GAME_FINISHED', 'the game is over');
  if (env.expected !== null && env.expected !== s.stateVersion) {
    return errV2(
      'STALE_STATE_VERSION',
      `action was built for state ${env.expected}, now ${s.stateVersion}`,
    );
  }
  if (s.pendingChoice !== null && env.kind !== 'CHOOSE_CARD' && env.kind !== 'SURRENDER') {
    return errV2('CHOICE_PENDING', 'finish the pending card choice first');
  }
  if (needsTurn && env.seat !== s.turn.activeSeat) return errV2('NOT_YOUR_TURN', 'not your turn');
  return null;
}

export interface PlayResolutionV2 {
  readonly ok: true;
  readonly state: GameStateV2;
  readonly events: readonly GameEventV2[];
  readonly steps: readonly StepRecordV2[];
}

export interface PlayPreconditionsV2 {
  readonly ok: true;
  readonly seat: Seat;
  readonly card: CardInstanceV2;
  readonly def: CardDefinitionV2;
  readonly cost: number;
  readonly params: unknown;
}

/**
 * Everything checked BEFORE any effect (CARD_CATALOG_V2 §2.4): envelope → context → card in
 * hand → implemented → strict params → AP. Shared by the resolver and the hidden-information
 * preview, so a preview reports exactly the errors `applyActionV2` would (and never reads the
 * deck, the opponent's hand or RNG state).
 */
export function checkPlayCardV2(
  s: GameStateV2,
  input: unknown,
): PlayPreconditionsV2 | { readonly ok: false; readonly error: GameErrorV2 } {
  const env = parseEnvelope(input);
  if ('code' in env) return { ok: false, error: env };
  if (env.kind !== 'PLAY_CARD')
    return { ok: false, error: errV2('MALFORMED_ACTION', 'not a PLAY_CARD') };
  const ctx = context(s, env, true);
  if (ctx !== null) return { ok: false, error: ctx };
  const player = s.players[env.seat];
  const card = player.hand.find((c) => c.id === env.cardInstanceId);
  if (card === undefined)
    return { ok: false, error: errV2('CARD_NOT_IN_HAND', 'card is not in your hand') };
  const def = getCardDefinitionV2(card.definitionId);
  if (def === null) {
    return {
      ok: false,
      error: errV2('CARD_NOT_IMPLEMENTED', `${card.definitionId} is not implemented yet`),
    };
  }
  if (!def.accepts(env.params)) {
    return { ok: false, error: errV2('INVALID_CARD_PARAMS', 'parameters do not match the card') };
  }
  const cost = CARD_CATALOG_V2[card.definitionId].ap;
  if (player.currentAP < cost) {
    return {
      ok: false,
      error: errV2('INSUFFICIENT_AP', `needs ${cost} AP, has ${player.currentAP}`),
    };
  }
  const specific = def.precheck?.(player.hand, card.id, env.params) ?? null;
  if (specific !== null) return { ok: false, error: specific };
  return { ok: true, seat: env.seat, card, def, cost, params: env.params };
}

/**
 * The transaction's opening (shared by the resolver and the legal enumeration / UI query, so they
 * see the same board): the card leaves the hand into the resolving zone (outside every zone) and
 * AP is paid once.
 */
export function openPlayWorkV2(
  s: GameStateV2,
  seat: Seat,
  card: CardInstanceV2,
  cost: number,
): CardWorkV2 {
  const player = s.players[seat];
  const paid: PlayerStateV2 = {
    ...player,
    hand: player.hand.filter((c) => c.id !== card.id),
    currentAP: player.currentAP - cost,
  };
  return {
    state: withPlayer(s, seat, paid),
    events: [{ type: 'CARD_PLAYED', seat, card, apCost: cost, currentAP: paid.currentAP }],
    steps: [],
  };
}

/**
 * PLAY_CARD as ONE transaction on an isolated copy. Any failure: nothing changes (AP, cards,
 * RNG, stateVersion, AFK, events). Returns the UNCOMMITTED result (no version bump);
 * `applyActionV2` commits it.
 */
export function resolvePlayCardV2(
  s: GameStateV2,
  rules: RulesetV2,
  input: unknown,
): PlayResolutionV2 | { readonly ok: false; readonly error: GameErrorV2 } {
  const pre = checkPlayCardV2(s, input);
  if (!pre.ok) return pre;
  const { seat, card, def } = pre;
  const work = openPlayWorkV2(s, seat, card, pre.cost);
  const error = def.run(work, rules, seat, pre.params);
  if (error !== null) return { ok: false, error };
  // the source card enters the discard pile LAST (after any draw batch's isolated cards)
  const after = work.state.players[seat];
  let state = withPlayer(work.state, seat, {
    ...after,
    discardPile: [...after.discardPile, card],
    consecutiveAfkTimeouts: 0,
  });
  state = { ...state, turn: { ...state.turn, hadPlayerActionThisTurn: true } };
  const events: GameEventV2[] = [...work.events, { type: 'CARD_RESOLVED', seat, card }];
  if (state.result !== null) events.push({ type: 'GAME_FINISHED', result: state.result });
  return { ok: true, state, events, steps: work.steps };
}

function commit(
  before: GameStateV2,
  rules: RulesetV2,
  s: GameStateV2,
  events: readonly GameEventV2[],
): ResultV2 {
  const next = { ...s, stateVersion: before.stateVersion + 1 };
  // B. persistent invariants after EVERY committed transaction: the trusted fixed deck size,
  // and the exact card instances (id + kind) of both seats preserved
  const issues = [
    ...validateStateV2(next, rules, DECK_SIZE_V2),
    ...cardConservationIssues(before, next),
  ];
  if (issues.length > 0) return fail('INVALID_STATE', `invariant violated: ${issues.join('; ')}`);
  return { ok: true, state: deepFreeze(next), events: deepFreeze([...events]) };
}

/** Apply one PLAYER action (PLAY_CARD, END_TURN, SURRENDER). Rejections change nothing. */
export function applyActionV2(s: GameStateV2, rules: RulesetV2, input: unknown): ResultV2 {
  const env = parseEnvelope(input);
  if ('code' in env) return { ok: false, error: env };
  if (env.kind === 'PLAY_CARD') {
    const r = resolvePlayCardV2(s, rules, input);
    return r.ok ? commit(s, rules, r.state, r.events) : r;
  }
  if (env.kind === 'CHOOSE_CARD') {
    const ctx = context(s, env, true);
    if (ctx !== null) return { ok: false, error: ctx };
    const choice = s.pendingChoice;
    if (choice === null || choice.choiceId !== env.choiceId || choice.seat !== env.seat) {
      return fail('STALE_CHOICE', 'choice is not pending for this seat');
    }
    if (!choice.selectable.includes(env.cardInstanceId)) {
      return fail('CARD_NOT_SELECTABLE', 'card is not selectable');
    }
    const events: GameEventV2[] = [];
    return commit(s, rules, finishChoiceV2(s, env.cardInstanceId, events), events);
  }
  if (env.kind === 'SURRENDER') {
    const ctx = context(s, env, false);
    if (ctx !== null) return { ok: false, error: ctx };
    const events: GameEventV2[] = [];
    const done = finish(
      finishChoiceV2(s, null, events),
      { kind: 'WIN', winner: otherSeat(env.seat), reason: 'SURRENDER' },
      events,
    );
    return commit(s, rules, done, events);
  }
  const ctx = context(s, env, true);
  if (ctx !== null) return { ok: false, error: ctx };
  const events: GameEventV2[] = [];
  const seat = env.seat;
  const reset = withPlayer(s, seat, { ...s.players[seat], consecutiveAfkTimeouts: 0 });
  return commit(s, rules, endTurn(reset, rules, 'END_TURN', events), events);
}

function parseTimeout(v: unknown): TimeoutCommandV2 | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['type', 'matchId', 'turnNumber', 'seat'])) return null;
  const { type, matchId, turnNumber, seat } = v;
  if (type !== 'TIMEOUT' || !isNonEmptyString(matchId) || !Number.isSafeInteger(turnNumber))
    return null;
  if (seat !== 0 && seat !== 1) return null;
  return { type, matchId, turnNumber: turnNumber as number, seat };
}

/** Trusted TIMEOUT command (identity must match the current turn, else STALE_TIMEOUT). */
export function applyTimeoutV2(s: GameStateV2, rules: RulesetV2, input: unknown): ResultV2 {
  const cmd = parseTimeout(input);
  if (cmd === null) return fail('MALFORMED_ACTION', 'malformed TIMEOUT command');
  if (s.phase === 'FINISHED') return fail('GAME_FINISHED', 'the game is over');
  if (
    cmd.matchId !== s.matchId ||
    cmd.turnNumber !== s.turn.turnNumber ||
    cmd.seat !== s.turn.activeSeat
  ) {
    return fail('STALE_TIMEOUT', 'timeout is for another turn');
  }
  if (s.pendingChoice !== null) {
    const events: GameEventV2[] = [];
    const picked = s.pendingChoice.selectable[0] ?? null;
    const chosen = finishChoiceV2(s, picked, events);
    return commit(s, rules, endTurn(chosen, rules, 'TIMEOUT', events), events);
  }
  const seat = s.turn.activeSeat;
  const p = s.players[seat];
  const afk = s.turn.hadPlayerActionThisTurn ? 0 : p.consecutiveAfkTimeouts + 1;
  const events: GameEventV2[] = [];
  const counted = withPlayer(s, seat, { ...p, consecutiveAfkTimeouts: afk });
  if (afk >= rules.afk.consecutiveAfkTimeoutLimit) {
    events.push({ type: 'TURN_ENDED', seat, turnNumber: s.turn.turnNumber, reason: 'AFK_TIMEOUT' });
    const expired = statusesAtTurnEnd(
      withPlayer(counted, seat, { ...counted.players[seat], currentAP: 0 }),
      seat,
      events,
    );
    const done = finish(expired, { kind: 'WIN', winner: otherSeat(seat), reason: 'AFK' }, events);
    return commit(s, rules, done, events);
  }
  return commit(s, rules, endTurn(counted, rules, 'TIMEOUT', events), events);
}

export type { GameActionV2 };

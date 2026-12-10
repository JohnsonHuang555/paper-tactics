import { drawCards, createDeck, discardCards } from '../cards/deck-manager';
import { isInsideBoard, isSamePosition, isWellFormedPosition } from '../board/coordinates';
import { getTurnActionPointLimit } from '../config/limits';
import type { Ruleset } from '../config/ruleset';
import type { CardInstance, PlayerState } from '../domain/card';
import type {
  EndTurnAction,
  SelectDiscardsAction,
  SurrenderAction,
  TimeoutCommand,
} from '../domain/action';
import { gameError, type GameError } from '../domain/error';
import type { GameEvent } from '../domain/event';
import type { GameResult, GameState } from '../domain/game-state';
import { initialLoneKingState, loneKingTimeoutAtTurnEnd } from '../engine/lone-king';
import type { Position } from '../domain/position';
import { SEATS, otherSeat, type Seat, type Unit } from '../domain/unit';
import { checkActionContext, checkStateIntegrity } from '../engine/eligibility';
import { validateGameState } from '../engine/state-validation';
import {
  ENGINE_RANDOM_VERSION,
  deriveSeatCardIdRngState,
  deriveSeatRngState,
  isValidRngState,
} from '../random/prng';

/**
 * Turn lifecycle (GAME_RULES §5): TURN_START → ACTION → [DISCARD] → TURN_END.
 * TURN_START and TURN_END are transient: they run inside one engine
 * transition, so a stored BATTLE state is always in ACTION or DISCARD.
 *
 * Results are produced here (AFK / DRAW / SURRENDER) but GAME_FINISHED is
 * appended by the action driver, always as the last event.
 */
export type TurnResolution =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly error: GameError };

const ok = (state: GameState, events: readonly GameEvent[]): TurnResolution => ({
  ok: true,
  state,
  events,
});
const fail = (code: GameError['code'], message: string): TurnResolution => ({
  ok: false,
  error: gameError(code, message),
});

export function withPlayer(
  state: GameState,
  seat: Seat,
  player: PlayerState,
): GameState['players'] {
  return seat === 0 ? [player, state.players[1]] : [state.players[0], player];
}

/**
 * TURN_START for `seat` / `turnNumber`: reset per-turn records, set AP,
 * expire the seat's own shields (a shield lasts until its holder's next turn
 * starts), then draw. Events: TURN_STARTED → SHIELD_EXPIRED* → [DECK_SHUFFLED] CARDS_DRAWN.
 */
export function startTurn(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  turnNumber: number,
): { readonly state: GameState; readonly events: GameEvent[] } {
  const actionPoints = getTurnActionPointLimit(rules, turnNumber);
  const events: GameEvent[] = [{ type: 'TURN_STARTED', seat, turnNumber, actionPoints }];
  const units = state.units.map((u): Unit => {
    if (u.owner !== seat || u.shield === 0) return u;
    events.push({ type: 'SHIELD_EXPIRED', unitId: u.id, expiredShield: u.shield });
    return { ...u, shield: 0 };
  });
  const count = turnNumber === 1 ? rules.turn.firstTurnDraw : rules.turn.drawPerTurn;
  const drawn = drawCards(state.players[seat], seat, count);
  events.push(...drawn.events);
  return {
    state: {
      ...state,
      units,
      players: withPlayer(state, seat, drawn.player),
      turn: {
        activeSeat: seat,
        turnNumber,
        phase: 'ACTION',
        actionPoints,
        movedUnitIds: [],
        attackedUnitIds: [],
        hadProgressThisTurn: false,
        tacticalConversionUsed: false,
        hadPlayerActionThisTurn: false,
      },
    },
    events,
  };
}

/**
 * The draw rule at TURN_END (single source of truth, shared with the AI's
 * turn-end preview): DRAW_NO_PROGRESS before DRAW_TURN_LIMIT, else null.
 * `noProgressTurnCount` is the counter AFTER this turn's update.
 */
export function drawAtTurnEnd(
  noProgressTurnCount: number,
  turnNumber: number,
  rules: Ruleset,
): GameResult | null {
  if (noProgressTurnCount >= rules.draw.noProgressTurnLimit) {
    return { kind: 'DRAW', reason: 'DRAW_NO_PROGRESS' };
  }
  if (turnNumber >= rules.draw.totalTurnLimit) return { kind: 'DRAW', reason: 'DRAW_TURN_LIMIT' };
  return null;
}

/**
 * What a PLAYER-initiated end of the current turn would do to the draw rules,
 * from PUBLIC data only (hadProgressThisTurn, noProgressTurnCount, turnNumber).
 * Pure; no draw, no RNG. AFK cannot apply to a player END_TURN (it resets).
 */
export function previewPlayerTurnEnd(
  state: Pick<GameState, 'noProgressTurnCount' | 'turn' | 'loneKing'>,
  rules: Ruleset,
): { readonly noProgressTurnCount: number; readonly result: GameResult | null } {
  const np = state.turn.hadProgressThisTurn ? 0 : state.noProgressTurnCount + 1;
  return {
    noProgressTurnCount: np,
    // Phase 1D.3b: an experimental lone-king timeout precedes the draw rules (public data).
    result: loneKingTimeoutAtTurnEnd(state) ?? drawAtTurnEnd(np, state.turn.turnNumber, rules),
  };
}

/**
 * TURN_END of the active seat, then (if the game goes on) TURN_START of the other seat.
 * Priority: AFK loss > draw (DRAW_NO_PROGRESS before DRAW_TURN_LIMIT) > next turn.
 * (Victory by king/base is resolved during the action itself and never reaches here.)
 */
export function completeTurn(
  state: GameState,
  rules: Ruleset,
  endedBy: 'PLAYER' | 'TIMEOUT',
): { readonly state: GameState; readonly events: GameEvent[] } {
  const seat = state.turn.activeSeat;
  const turnNumber = state.turn.turnNumber;
  const events: GameEvent[] = [];

  // AFK: a timeout with no valid player action this turn counts; anything else resets.
  const player = state.players[seat];
  const afk = endedBy === 'TIMEOUT' && !state.turn.hadPlayerActionThisTurn;
  const afkCount = afk ? player.consecutiveAfkTimeouts + 1 : 0;
  if (afkCount !== player.consecutiveAfkTimeouts) {
    events.push({ type: 'AFK_COUNT_UPDATED', seat, consecutiveAfkTimeouts: afkCount });
  }
  const hadProgress = state.turn.hadProgressThisTurn;
  const afkLoss = afkCount >= rules.afk.consecutiveAfkTimeoutLimit;
  // GAME_RULES §7.4: the counter is updated only when no AFK loss happened (single update point).
  const noProgressTurnCount = afkLoss
    ? state.noProgressTurnCount
    : hadProgress
      ? 0
      : state.noProgressTurnCount + 1;
  events.push({ type: 'TURN_ENDED', seat, turnNumber, endedBy, hadProgress, noProgressTurnCount });

  // Priority: AFK loss > experimental LONE_KING_TIMEOUT (Phase 1D.3b) > draw.
  const result: GameResult | null = afkLoss
    ? { kind: 'WIN', winner: otherSeat(seat), reason: 'AFK' }
    : (loneKingTimeoutAtTurnEnd(state) ?? drawAtTurnEnd(noProgressTurnCount, turnNumber, rules));

  const ended: GameState = {
    ...state,
    players: withPlayer(state, seat, { ...player, consecutiveAfkTimeouts: afkCount }),
    noProgressTurnCount,
    // The turn is over: AP 0 and no pending discard. If the game ends here this is
    // the stored final turn record (phase ACTION, as TURN_END is never persisted).
    turn: { ...state.turn, actionPoints: 0, phase: 'ACTION' },
  };
  if (result !== null) return { state: { ...ended, phase: 'FINISHED', result }, events };
  const next = startTurn(ended, rules, otherSeat(seat), turnNumber + 1);
  return { state: next.state, events: [...events, ...next.events] };
}

/** END_TURN: AP → 0 (forfeit); over the hand limit → DISCARD (same turn, same deadline, no draw); otherwise TURN_END. */
export function resolveEndTurn(
  state: GameState,
  rules: Ruleset,
  action: EndTurnAction,
): TurnResolution {
  const ctx = checkActionContext(state, rules, action.seat);
  if (ctx !== null) return { ok: false, error: ctx };
  // Ending the turn forfeits every remaining AP immediately (also before a DISCARD step).
  // Forfeiting is not spending: no AP_SPENT event; UI reads AP from the new state.
  const turn = { ...state.turn, actionPoints: 0, hadPlayerActionThisTurn: true };
  const excess = state.players[action.seat].hand.length - rules.turn.handLimit;
  if (excess > 0) {
    return ok({ ...state, turn: { ...turn, phase: 'DISCARD' } }, [
      { type: 'DISCARD_REQUIRED', seat: action.seat, count: excess },
    ]);
  }
  const done = completeTurn({ ...state, turn }, rules, 'PLAYER');
  return ok(done.state, done.events);
}

/** SELECT_DISCARDS (DISCARD phase only): exactly hand − handLimit distinct cards of the own hand. */
export function resolveSelectDiscards(
  state: GameState,
  rules: Ruleset,
  action: SelectDiscardsAction,
): TurnResolution {
  const ctx = checkActionContext(state, rules, action.seat, 'DISCARD');
  if (ctx !== null) return { ok: false, error: ctx };
  const player = state.players[action.seat];
  const required = player.hand.length - rules.turn.handLimit;
  const ids = action.cardInstanceIds;
  const inHand = ids.every((id) => player.hand.some((c) => c.id === id));
  if (ids.length !== required || new Set(ids).size !== ids.length || !inHand) {
    return fail(
      'INVALID_DISCARD_SELECTION',
      `select exactly ${required} distinct cards from your hand`,
    );
  }
  const after = discardCards(player, ids);
  const cards = ids.map((id) => player.hand.find((c) => c.id === id) as CardInstance);
  const discarded: GameState = { ...state, players: withPlayer(state, action.seat, after) };
  const done = completeTurn(discarded, rules, 'PLAYER');
  return ok(done.state, [
    { type: 'CARDS_DISCARDED', seat: action.seat, cards, reason: 'HAND_LIMIT' },
    ...done.events,
  ]);
}

/** SURRENDER: either seat, at any time during BATTLE (incl. the opponent's turn and DISCARD). */
export function resolveSurrender(
  state: GameState,
  rules: Ruleset,
  action: SurrenderAction,
): TurnResolution {
  const integrity = checkStateIntegrity(state, rules);
  if (integrity !== null) return { ok: false, error: integrity };
  if (state.result !== null || state.phase === 'FINISHED')
    return fail('GAME_FINISHED', 'the game is over');
  if (state.phase !== 'BATTLE') return fail('INVALID_PHASE', `cannot surrender in ${state.phase}`);
  return ok(
    {
      ...state,
      phase: 'FINISHED',
      result: { kind: 'WIN', winner: otherSeat(action.seat), reason: 'SURRENDER' },
    },
    [{ type: 'PLAYER_SURRENDERED', seat: action.seat }],
  );
}

/**
 * TIMEOUT (trusted command from the match server, never a player action).
 * Bound to {matchId, turnNumber, seat}; any mismatch is STALE_TIMEOUT and
 * changes nothing, so a late or duplicated timer can never end a newer turn.
 * ACTION and DISCARD share the same deadline (GAME_RULES §5.3): an
 * over-limit hand is auto-discarded from the earliest-acquired cards.
 */
export function resolveTimeout(
  state: GameState,
  rules: Ruleset,
  cmd: TimeoutCommand,
): TurnResolution {
  const integrity = checkStateIntegrity(state, rules);
  if (integrity !== null) return { ok: false, error: integrity };
  if (state.result !== null || state.phase === 'FINISHED')
    return fail('GAME_FINISHED', 'the game is over');
  if (state.phase !== 'BATTLE') return fail('INVALID_PHASE', `no turn timer in ${state.phase}`);
  if (
    cmd.matchId !== state.matchId ||
    cmd.turnNumber !== state.turn.turnNumber ||
    cmd.seat !== state.turn.activeSeat
  ) {
    return fail('STALE_TIMEOUT', 'timeout does not match the current turn');
  }
  const seat = state.turn.activeSeat;
  const afk = !state.turn.hadPlayerActionThisTurn;
  const events: GameEvent[] = [
    { type: 'TURN_TIMED_OUT', seat, turnNumber: state.turn.turnNumber, afk },
  ];
  let s = state;
  const player = state.players[seat];
  const excess = player.hand.length - rules.turn.handLimit;
  if (excess > 0) {
    const cards = player.hand.slice(0, excess);
    s = {
      ...s,
      players: withPlayer(
        s,
        seat,
        discardCards(
          player,
          cards.map((c) => c.id),
        ),
      ),
    };
    events.push({ type: 'CARDS_DISCARDED', seat, cards, reason: 'TIMEOUT_HAND_LIMIT' });
  }
  const done = completeTurn(s, rules, 'TIMEOUT');
  return ok(done.state, [...events, ...done.events]);
}

/** Trusted battle setup (output of a completed deployment/reveal). */
export interface BattleSetup {
  readonly matchId: string;
  /** uint32 match seed. Secret: never sent to players. */
  readonly seed: number;
  readonly firstSeat: Seat;
  readonly units: readonly Unit[];
  readonly bases: readonly [Position, Position];
}

/**
 * Battle initialization: each seat gets its own shuffled 30-card deck and RNG
 * stream, draws the initial hand (4), then global turn 1 starts for
 * `firstSeat` (draws 2, has 1 AP).
 * Events: DECK_INITIALIZED/DECK_SHUFFLED per seat → CARDS_DRAWN per seat → TURN_STARTED → CARDS_DRAWN.
 */
export function createBattleFromSetup(
  rules: Ruleset,
  setup: BattleSetup,
  /** Phase 1C: the match version continues across phases (never reset to 0). */
  initialStateVersion = 0,
): TurnResolution {
  if (!Number.isSafeInteger(initialStateVersion) || initialStateVersion < 0) {
    return fail('INVALID_SETUP', 'initial state version must be a non-negative integer');
  }
  if (typeof setup.matchId !== 'string' || setup.matchId.length === 0) {
    return fail('INVALID_SETUP', 'matchId must be a non-empty string');
  }
  if (!isValidRngState(setup.seed)) return fail('INVALID_SETUP', 'seed must be a uint32');
  const firstSeat: unknown = setup.firstSeat;
  if (firstSeat !== 0 && firstSeat !== 1) return fail('INVALID_SETUP', 'firstSeat must be 0 or 1');
  if (!setup.bases.every((b) => isWellFormedPosition(b) && isInsideBoard(b, rules.board))) {
    return fail('INVALID_SETUP', 'bases must be board cells');
  }
  for (const u of setup.units) {
    if (u.hp !== rules.units[u.type].hp || u.shield !== 0) {
      return fail('INVALID_SETUP', `unit ${u.id} must start with full HP and no shield`);
    }
    if (!rules.deployment.rows[u.owner].includes(u.position.y)) {
      return fail('INVALID_SETUP', `unit ${u.id} is outside its deployment rows`);
    }
  }
  if (
    !SEATS.every((seat) =>
      setup.units.some(
        (u) =>
          u.owner === seat && u.type === 'KING' && isSamePosition(u.position, setup.bases[seat]),
      ),
    )
  ) {
    return fail('INVALID_SETUP', 'each base must be the position of its king at reveal');
  }
  const events: GameEvent[] = [];
  const players = SEATS.map((seat): PlayerState => {
    const { deck, rngState } = createDeck(
      rules,
      seat,
      deriveSeatRngState(setup.seed, seat),
      deriveSeatCardIdRngState(setup.seed, seat),
    );
    events.push(
      { type: 'DECK_INITIALIZED', seat, size: deck.length },
      { type: 'DECK_SHUFFLED', seat, reason: 'INITIAL', size: deck.length },
    );
    return { deck, hand: [], discardPile: [], consecutiveAfkTimeouts: 0, rngState };
  });
  const dealt = SEATS.map((seat) => {
    const p = players[seat] as PlayerState;
    const d = drawCards(p, seat, rules.turn.initialHand);
    events.push(...d.events);
    return d.player;
  });
  const base: GameState = {
    matchId: setup.matchId,
    rulesetVersion: rules.version,
    engineRandomVersion: ENGINE_RANDOM_VERSION,
    stateVersion: initialStateVersion,
    phase: 'BATTLE',
    turn: {
      activeSeat: setup.firstSeat,
      turnNumber: 1,
      phase: 'ACTION',
      actionPoints: 0,
      movedUnitIds: [],
      attackedUnitIds: [],
      hadProgressThisTurn: false,
      tacticalConversionUsed: false,
      hadPlayerActionThisTurn: false,
    },
    units: setup.units.map((u) => ({ ...u, position: { ...u.position } })),
    bases: [{ ...setup.bases[0] }, { ...setup.bases[1] }],
    firstSeat: setup.firstSeat,
    players: [dealt[0] as PlayerState, dealt[1] as PlayerState],
    noProgressTurnCount: 0,
    result: null,
  };
  // Phase 1D.3b: the experimental lone-king state exists only under such a ruleset.
  const loneKing = initialLoneKingState(rules, base.units);
  const started = startTurn(
    loneKing === undefined ? base : { ...base, loneKing },
    rules,
    setup.firstSeat,
    1,
  );
  const issues = validateGameState(started.state, rules);
  if (issues.length > 0)
    return fail('INVALID_SETUP', `setup violates invariants: ${issues.join('; ')}`);
  return ok(started.state, [...events, ...started.events]);
}

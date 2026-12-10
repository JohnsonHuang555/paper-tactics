/**
 * Phase 1E.1: the ONE lone-king countdown display contract (UI_DESIGN_BRIEF §11).
 *
 * Pure function of public PlayerView data + the ruleset, so every client
 * (desktop, mobile, hot-seat, replay viewer) shows the same numbers and none
 * re-derives the formula. It never changes game semantics: the engine decides
 * LONE_KING_TIMEOUT (engine/lone-king.ts); this only describes it.
 *
 * Definitions (global `turnNumber` counts BOTH players' turns):
 * - deadlineTurn: the global turnNumber of the lone seat's LAST own turn; it
 *   loses at that turn's TURN_END unless the match ends first.
 * - remainingOwnTurns: the lone seat's own turns that have not finished yet,
 *   up to and including the deadline turn. The lone seat's own turn in
 *   progress (ACTION / DISCARD / TURN_START / TURN_END) counts: it is not
 *   finished. In legal v1.3 play this reads 5 → 4 → 3 → 2 → 1 over the lone
 *   seat's five own turns (a seat can only lose units on the OPPONENT's turn:
 *   attacks target enemy units only, nothing else removes units).
 */
import type { Ruleset } from '../config/ruleset';
import type { GameResult, LoneKingState, TurnPhase } from '../domain/game-state';
import { otherSeat, type Seat } from '../domain/unit';

/** The PlayerView (BattleView) fields the countdown needs — all public. */
export interface LoneKingCountdownSource {
  /** PlayerView 'BATTLE' | 'FINISHED' (a raw GameState phase is accepted too). */
  readonly phase: string;
  readonly turn: {
    readonly activeSeat: Seat;
    readonly turnNumber: number;
    readonly phase: TurnPhase;
  };
  readonly loneKing?: LoneKingState;
  readonly result: GameResult | null;
}

export type LoneKingCountdownStatus =
  /** Match in progress; the seat is counting down. */
  | 'COUNTING'
  /** Match over: this seat lost by LONE_KING_TIMEOUT. */
  | 'TIMED_OUT'
  /** Match over by anything else (decapitation, base capture, draw, …); history only. */
  | 'ENDED_OTHERWISE';

export interface LoneKingCountdown {
  readonly seat: Seat;
  readonly status: LoneKingCountdownStatus;
  /** Global turnNumber of the seat's last own turn (kept after the match ends). */
  readonly deadlineTurn: number;
  /** COUNTING only (else null): unfinished own turns up to the deadline, ≥ 1. */
  readonly remainingOwnTurns: number | null;
  /** COUNTING only: the turn in progress is this seat's and is one of remainingOwnTurns. */
  readonly includesCurrentTurn: boolean;
  /** COUNTING only: this is the seat's last own turn (it loses when this turn ends). */
  readonly isFinalOwnTurn: boolean;
  /**
   * COUNTING only: the deadline lies after the total turn limit, so the
   * turn-limit draw (or another ending) comes first; the countdown will not fire.
   */
  readonly turnLimitFirst: boolean;
  /** COUNTING + turnLimitFirst: own turns this seat still gets before the turn limit. */
  readonly ownTurnsBeforeTurnLimit: number | null;
}

/** Countdowns of both seats (0, 1 or 2 entries, seat order); [] when no countdown exists. */
export function getLoneKingCountdowns(
  view: LoneKingCountdownSource,
  rules: Ruleset,
): LoneKingCountdown[] {
  const lk = view.loneKing;
  if (lk === undefined) return [];
  const out: LoneKingCountdown[] = [];
  for (const seat of [0, 1] as const) {
    const deadlineTurn = lk.deadline[seat];
    if (deadlineTurn === null) continue;
    if (view.phase === 'FINISHED' || view.result !== null) {
      const r = view.result;
      const timedOut =
        r !== null &&
        r.kind === 'WIN' &&
        r.reason === 'LONE_KING_TIMEOUT' &&
        r.winner === otherSeat(seat);
      out.push({
        seat,
        status: timedOut ? 'TIMED_OUT' : 'ENDED_OTHERWISE',
        deadlineTurn,
        remainingOwnTurns: null,
        includesCurrentTurn: false,
        isFinalOwnTurn: false,
        turnLimitFirst: false,
        ownTurnsBeforeTurnLimit: null,
      });
      continue;
    }
    const { activeSeat, turnNumber } = view.turn;
    const includesCurrentTurn = activeSeat === seat;
    // first unfinished own turn of `seat` (same parity as deadlineTurn)
    const first = includesCurrentTurn ? turnNumber : turnNumber + 1;
    const remainingOwnTurns = Math.max(1, (deadlineTurn - first) / 2 + 1);
    const limit = rules.draw.totalTurnLimit;
    const turnLimitFirst = deadlineTurn > limit;
    out.push({
      seat,
      status: 'COUNTING',
      deadlineTurn,
      remainingOwnTurns,
      includesCurrentTurn,
      isFinalOwnTurn: includesCurrentTurn && remainingOwnTurns === 1,
      turnLimitFirst,
      ownTurnsBeforeTurnLimit: turnLimitFirst
        ? first > limit
          ? 0
          : Math.floor((limit - first) / 2) + 1
        : null,
    });
  }
  return out;
}

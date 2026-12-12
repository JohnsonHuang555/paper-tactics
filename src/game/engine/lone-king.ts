/**
 * Lone-king endgame: validated as A3 in Phase 1D.3b (LONE_KING_EXPERIMENT.md), FORMAL
 * since v1.3 (Phase 1E, GAME_RULES §7.6).
 * Active when the ruleset has the FORMAL `loneKing` (v1.3) or the experimental
 * `experimental.loneKing` (exp-lk-*); under
 * v1.2-baseline every function here is a no-op and no state field is added.
 *
 * - A seat is a LONE KING when its king lives and it has no non-king unit.
 * - The rule triggers only for a seat that STARTED the battle with ≥ 1
 *   non-king unit (initial King-only armies are exempt).
 * - ARMY_ELIMINATED: checked after every atomic step, after KING_KILLED /
 *   BASE_CAPTURED: the opponent of a (non-exempt) lone king wins at once. If
 *   both seats are (non-exempt) lone kings at the same check, the rule does
 *   not apply to either.
 * - COUNTDOWN N: when a seat becomes a lone king its deadline is the N-th of
 *   its OWN turns after the current turn (the current turn never counts); at
 *   that turn's TURN_END it loses with LONE_KING_TIMEOUT (after AFK, before
 *   the draw rules).
 */
import type { LoneKingRule, Ruleset } from '../config/ruleset';
import type { GameResult, GameState, LoneKingState } from '../domain/game-state';
import { otherSeat, type Seat, type Unit } from '../domain/unit';

/**
 * The lone-king rule of a ruleset: the FORMAL field (v1.3+) or the Phase 1D.3b
 * experimental one (exp-lk-*). One implementation serves both; a ruleset that
 * sets both is malformed (rulesetIssues) and the formal field wins here.
 */
export const loneKingRule = (rules: Ruleset): LoneKingRule | null =>
  rules.loneKing ?? rules.experimental?.loneKing ?? null;

const hasArmy = (units: readonly Unit[], seat: Seat) =>
  units.some((u) => u.owner === seat && u.type !== 'KING');
const hasKing = (units: readonly Unit[], seat: Seat) =>
  units.some((u) => u.owner === seat && u.type === 'KING');

/** King alive and no other unit. */
export const isLoneKing = (units: readonly Unit[], seat: Seat): boolean =>
  hasKing(units, seat) && !hasArmy(units, seat);

/** Battle-start state (undefined when the ruleset has no lone-king rule). */
export function initialLoneKingState(
  rules: Ruleset,
  units: readonly Unit[],
): LoneKingState | undefined {
  if (loneKingRule(rules) === null) return undefined;
  return { exempt: [!hasArmy(units, 0), !hasArmy(units, 1)], deadline: [null, null] };
}

/** First global turn of `seat` strictly after the current turn. */
const nextOwnTurn = (state: Pick<GameState, 'turn'>, seat: Seat): number =>
  state.turn.activeSeat === seat ? state.turn.turnNumber + 2 : state.turn.turnNumber + 1;

/**
 * Lone-king check after an atomic step whose king / base victory check found
 * nothing. Returns the state unchanged, with a new countdown, or finished
 * with ARMY_ELIMINATED.
 */
export function settleLoneKing(state: GameState, rules: Ruleset, actingSeat: Seat): GameState {
  const rule = loneKingRule(rules);
  const lk = state.loneKing;
  if (rule === null || lk === undefined || state.result !== null) return state;
  const lone = (s: Seat) => !lk.exempt[s] && isLoneKing(state.units, s);
  if (rule.mode === 'ARMY_ELIMINATED') {
    const opp = otherSeat(actingSeat);
    const loser =
      lone(opp) && !lone(actingSeat) ? opp : lone(actingSeat) && !lone(opp) ? actingSeat : null;
    if (loser === null) return state;
    const result: GameResult = { kind: 'WIN', winner: otherSeat(loser), reason: 'ARMY_ELIMINATED' };
    return { ...state, phase: 'FINISHED', result };
  }
  let deadline = lk.deadline;
  for (const s of [0, 1] as const) {
    if (deadline[s] === null && lone(s)) {
      const d = nextOwnTurn(state, s) + 2 * (rule.ownTurns - 1);
      deadline = s === 0 ? [d, deadline[1]] : [deadline[0], d];
    }
  }
  return deadline === lk.deadline ? state : { ...state, loneKing: { ...lk, deadline } };
}

/** LONE_KING_TIMEOUT for the active seat at this TURN_END, else null (public data only). */
export function loneKingTimeoutAtTurnEnd(state: {
  readonly turn: Pick<GameState['turn'], 'activeSeat' | 'turnNumber'>;
  readonly loneKing?: GameState['loneKing'];
}): GameResult | null {
  const seat = state.turn.activeSeat;
  const d = state.loneKing?.deadline[seat] ?? null;
  return d !== null && d === state.turn.turnNumber
    ? { kind: 'WIN', winner: otherSeat(seat), reason: 'LONE_KING_TIMEOUT' }
    : null;
}

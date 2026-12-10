import { resolvePlayCardInContext } from '../../cards/card-resolution';
import { deckDefinitions } from '../../cards/deck-manager';
import type { CardId, Ruleset } from '../../config/ruleset';
import type { GameAction } from '../../domain/action';
import type { CardInstance, PlayerState } from '../../domain/card';
import type { GameState } from '../../domain/game-state';
import { otherSeat, type Seat } from '../../domain/unit';
import { resolveBasicActionInContext } from '../../engine/basic-actions';
import { checkTurnContext } from '../../engine/eligibility';
import { validateGameState } from '../../engine/state-validation';
import { ENGINE_RANDOM_VERSION } from '../../random/prng';
import type { BattleView } from '../../view/player-view';
import { enumerateBattleActions } from '../agent-context';

/**
 * Observation-based Search Sandbox (Phase 1D.1, AI_SEARCH_SPEC.md §2 — "Approach A").
 *
 * Builds a SYNTHETIC battle state from a `BattleView` (+ the public ruleset)
 * ONLY. It is never an authoritative state and never leaves the AI module:
 *   - board, bases, turn, counters, own hand, all discard piles: copied from the view;
 *   - own deck: the exact unseen multiset (deck composition − own hand − own
 *     discard) in a CANONICAL order with synthetic ids — the real order is unknown;
 *   - opponent hand / deck: the unseen multiset (composition − opponent discard)
 *     split by the public hand COUNT in canonical order with synthetic ids.
 *     This is a PLACEHOLDER required for a structurally valid state, not a
 *     belief: no evaluation term reads opponent hand contents (only the count),
 *     and no simulated action draws a card;
 *   - RNG states: fixed synthetic constants (never the engine RNG).
 * Only DETERMINISTIC own-turn actions are simulated (basic moves / attacks,
 * card plays). TACTICAL_CONVERSION (a draw), END_TURN (draws, turn change) and
 * SELECT_DISCARDS are chance / turn boundaries and are never simulated: the
 * search treats them as leaves (AI_SEARCH_SPEC.md §5).
 */
export interface SyntheticBattle {
  readonly kind: 'SYNTHETIC_BATTLE';
  readonly seat: Seat;
  readonly state: GameState;
}

const SYNTHETIC_RNG: readonly [number, number] = [0x5eed0000, 0x5eed0001];

function synthCards(seat: Seat, tag: string, defs: readonly CardId[]): CardInstance[] {
  // `s{seat}-` prefix (card conservation) + a non-hex tag: never equal to an engine id.
  return defs.map((definitionId, i) => ({ id: `s${seat}-syn${tag}${i}`, definitionId }));
}

/** Multiset difference in canonical (ruleset) order. Returns null if `minus` is not contained. */
function minusDefs(all: readonly CardId[], minus: readonly CardId[]): CardId[] | null {
  const rest = [...all];
  for (const d of minus) {
    const i = rest.indexOf(d);
    if (i < 0) return null;
    rest.splice(i, 1);
  }
  return rest;
}

/** The unseen own cards (deck), as a multiset — exact from own information. */
export function ownUnseenCards(view: BattleView, rules: Ruleset): CardId[] | null {
  const own = view.own;
  if (own === null) return null;
  return minusDefs(deckDefinitions(rules), [
    ...own.hand.map((c) => c.definitionId),
    ...own.discardPile.map((c) => c.definitionId),
  ]);
}

/** The opponent's unseen cards (deck + hand together), from its PUBLIC discard pile. */
export function opponentUnseenCards(view: BattleView, rules: Ruleset, seat: Seat): CardId[] | null {
  return minusDefs(deckDefinitions(rules), view.seats[otherSeat(seat)].discardPile);
}

/**
 * Build the synthetic battle of `seat`, or null when the view cannot be
 * turned into a valid state (never expected; the caller falls back to a
 * search-free policy and reports it in the diagnostics).
 */
export function buildSyntheticBattle(
  view: BattleView,
  rules: Ruleset,
  seat: Seat,
): SyntheticBattle | null {
  const own = view.own;
  if (own === null || own.seat !== seat) return null;
  const opp = otherSeat(seat);
  const ownDeckDefs = ownUnseenCards(view, rules);
  const oppUnseen = opponentUnseenCards(view, rules, seat);
  if (ownDeckDefs === null || oppUnseen === null) return null;
  const oppHandCount = view.seats[opp].handCount;
  if (oppHandCount > oppUnseen.length) return null;
  const player = (s: Seat): PlayerState =>
    s === seat
      ? {
          deck: synthCards(s, 'd', ownDeckDefs),
          hand: own.hand.map((c) => ({ id: c.id, definitionId: c.definitionId })),
          discardPile: own.discardPile.map((c) => ({ id: c.id, definitionId: c.definitionId })),
          consecutiveAfkTimeouts: view.seats[s].consecutiveAfkTimeouts,
          rngState: SYNTHETIC_RNG[s],
        }
      : {
          deck: synthCards(s, 'd', oppUnseen.slice(oppHandCount)),
          hand: synthCards(s, 'h', oppUnseen.slice(0, oppHandCount)),
          discardPile: synthCards(s, 'x', view.seats[s].discardPile),
          consecutiveAfkTimeouts: view.seats[s].consecutiveAfkTimeouts,
          rngState: SYNTHETIC_RNG[s],
        };
  const state: GameState = {
    matchId: view.matchId,
    rulesetVersion: view.rulesetVersion,
    engineRandomVersion: ENGINE_RANDOM_VERSION,
    stateVersion: view.publicVersion,
    phase: view.phase,
    turn: {
      activeSeat: view.turn.activeSeat,
      turnNumber: view.turn.turnNumber,
      phase: view.turn.phase,
      actionPoints: view.turn.actionPoints,
      movedUnitIds: [...view.turn.movedUnitIds],
      attackedUnitIds: [...view.turn.attackedUnitIds],
      hadProgressThisTurn: view.turn.hadProgressThisTurn,
      tacticalConversionUsed: view.turn.tacticalConversionUsed,
      hadPlayerActionThisTurn: view.turn.hadPlayerActionThisTurn,
    },
    units: view.units.map((u) => ({ ...u, position: { ...u.position } })),
    bases: [{ ...view.bases[0] }, { ...view.bases[1] }],
    firstSeat: view.firstSeat,
    players: [player(0), player(1)],
    noProgressTurnCount: view.noProgressTurnCount,
    result: view.result,
    ...(view.loneKing === undefined
      ? {}
      : {
          loneKing: {
            exempt: [view.loneKing.exempt[0], view.loneKing.exempt[1]],
            deadline: [view.loneKing.deadline[0], view.loneKing.deadline[1]],
          },
        }),
  };
  if (validateGameState(state, rules).length > 0) return null; // validated ONCE per decision
  return { kind: 'SYNTHETIC_BATTLE', seat, state };
}

export type SandboxStep =
  | { readonly kind: 'NEXT'; readonly state: GameState }
  | { readonly kind: 'LEAF'; readonly reason: 'CHANCE' | 'TURN_BOUNDARY' }
  | { readonly kind: 'ILLEGAL' };

/**
 * Apply one own action to a synthetic state. Deterministic actions only; the
 * state must descend (through this function) from a validated synthetic root.
 * Uses the formal resolvers (same movement / combat / card code as the engine)
 * after the cheap turn-context check — never `applyMatchAction`, never the
 * authoritative state, no events kept, no RNG touched.
 */
export function sandboxApply(state: GameState, rules: Ruleset, action: GameAction): SandboxStep {
  switch (action.type) {
    case 'TACTICAL_CONVERSION':
      return { kind: 'LEAF', reason: 'CHANCE' };
    case 'END_TURN':
    case 'SELECT_DISCARDS':
    case 'SURRENDER':
      return { kind: 'LEAF', reason: 'TURN_BOUNDARY' };
    case 'BASIC_MOVE':
    case 'BASIC_ATTACK':
    case 'PLAY_CARD': {
      if (checkTurnContext(state, action.seat, 'ACTION') !== null) return { kind: 'ILLEGAL' };
      const r =
        action.type === 'PLAY_CARD'
          ? resolvePlayCardInContext(state, rules, action)
          : resolveBasicActionInContext(state, rules, action);
      if (!r.ok) return { kind: 'ILLEGAL' };
      return { kind: 'NEXT', state: { ...r.state, stateVersion: state.stateVersion + 1 } };
    }
    default: {
      const unreachable: never = action;
      return unreachable;
    }
  }
}

/** Legal own actions in a synthetic state (same enumeration as the agent context). */
export function sandboxLegalActions(state: GameState, rules: Ruleset, seat: Seat): GameAction[] {
  return enumerateBattleActions(state, rules, seat);
}

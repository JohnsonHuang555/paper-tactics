import type { Ruleset } from '../config/ruleset';
import type { TacticalConversionAction } from '../domain/action';
import type { CardInstance } from '../domain/card';
import { gameError, type GameError } from '../domain/error';
import type { GameEvent } from '../domain/event';
import type { GameState } from '../domain/game-state';
import { checkActionContext } from '../engine/eligibility';
import { isConvertible } from './card-registry';
import type { CardResolution } from './card-resolution';
import { drawCards, validateCardOwnership } from './deck-manager';

/**
 * 戰術轉換 (GAME_RULES §6.4): 0 AP, once per own turn (shared by both source
 * cards), ACTION phase only (AP 0 allowed). Draw the replacement FIRST — the
 * source is not in the discard pile yet, so a reshuffle can never return it —
 * then move the source to the discard pile.
 * Rejected (nothing changes, RNG not advanced) when deck + discard are empty.
 * Counts as a valid player action (AFK) but never as HP progress.
 * Event order: [DECK_SHUFFLED] → CARDS_DRAWN(private) → TACTICAL_CONVERTED.
 */
export function resolveTacticalConversion(
  state: GameState,
  rules: Ruleset,
  action: TacticalConversionAction,
): CardResolution {
  const ctx = checkActionContext(state, rules, action.seat);
  if (ctx !== null) return { ok: false, error: ctx };
  const checked = checkTacticalConversionInContext(state, rules, action);
  if ('code' in checked) return { ok: false, error: checked };
  const seat = action.seat;
  const player = state.players[seat];
  const card = checked;
  const withoutSource = { ...player, hand: player.hand.filter((c) => c.id !== card.id) };
  const drawn = drawCards(withoutSource, seat, 1);
  const after = { ...drawn.player, discardPile: [...drawn.player.discardPile, card] };
  const events: GameEvent[] = [
    ...drawn.events,
    { type: 'TACTICAL_CONVERTED', seat, source: { ...card } },
  ];
  return {
    ok: true,
    state: {
      ...state,
      players: seat === 0 ? [after, state.players[1]] : [state.players[0], after],
      turn: { ...state.turn, tacticalConversionUsed: true, hadPlayerActionThisTurn: true },
    },
    events,
  };
}

/**
 * Conversion rules after the context check (CARD_NOT_IN_HAND → NOT_CONVERTIBLE →
 * CONVERSION_ALREADY_USED → NO_CARD_TO_DRAW). INTERNAL: only call when
 * `checkActionContext(state, rules, action.seat)` already passed for this state.
 * Returns the source card, or the error.
 */
export function checkTacticalConversionInContext(
  state: GameState,
  rules: Ruleset,
  action: TacticalConversionAction,
): CardInstance | GameError {
  const player = state.players[action.seat];
  const card = validateCardOwnership(player, action.cardInstanceId);
  if (card === undefined) {
    return gameError('CARD_NOT_IN_HAND', `${action.cardInstanceId} is not in hand`);
  }
  if (!isConvertible(card.definitionId, rules)) {
    return gameError('NOT_CONVERTIBLE', `${card.definitionId} cannot be converted`);
  }
  if (state.turn.tacticalConversionUsed) {
    return gameError('CONVERSION_ALREADY_USED', 'tactical conversion already used this turn');
  }
  if (player.deck.length + player.discardPile.length === 0) {
    return gameError('NO_CARD_TO_DRAW', 'no replacement card available');
  }
  return card;
}

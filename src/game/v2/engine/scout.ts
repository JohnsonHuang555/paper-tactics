import type { Seat } from '../../domain/unit';
import { shuffle } from '../../random/shuffle';
import { isCardValidForArmy } from '../config/catalog';
import type { CardWorkV2 } from '../cards/work';
import type { GameEventV2 } from '../domain/event';
import type { GameStateV2 } from '../domain/state';
import { aliveTypes } from './atomic';

export function finishChoiceV2(
  s: GameStateV2,
  pickedId: string | null,
  events: GameEventV2[],
): GameStateV2 {
  const choice = s.pendingChoice;
  if (choice === null) return s;
  const seat = choice.seat;
  const player = s.players[seat];
  const picked = choice.options.find((c) => c.id === pickedId);
  const rest = choice.options.filter((c) => c.id !== pickedId);
  const next = {
    ...player,
    hand: picked === undefined ? player.hand : [...player.hand, picked],
    deck: [...player.deck, ...rest],
  };
  events.push({
    type: 'CARD_CHOSEN',
    seat,
    picked: picked === undefined ? 0 : 1,
    returnedToBottom: rest.length,
  });
  if (picked !== undefined) events.push({ type: 'CARD_TAKEN', seat, card: picked });
  return {
    ...s,
    players: seat === 0 ? [next, s.players[1]] : [s.players[0], next],
    pendingChoice: null,
    turn: { ...s.turn, phase: 'ACTION' },
  };
}

/** The source card was removed from the hand by the opening transaction. */
export function scoutV2(w: CardWorkV2, seat: Seat, sourceCardId: string): void {
  const s = w.state;
  const p = s.players[seat];
  let player = p;
  if (p.deck.length === 0 && p.discardPile.length > 0) {
    const shuffled = shuffle(p.discardPile, p.rngState);
    player = { ...p, deck: shuffled.items, discardPile: [], rngState: shuffled.state };
    w.events.push({
      type: 'DECK_SHUFFLED',
      seat,
      reason: 'RESHUFFLE',
      size: player.deck.length,
    });
  }
  const options = player.deck.slice(0, 3);
  const army = aliveTypes(s, seat);
  const selectable = options
    .filter((c) => isCardValidForArmy(c.definitionId, army))
    .map((c) => c.id);
  const next = { ...player, deck: player.deck.slice(options.length) };
  w.events.push({ type: 'SCOUT_RESOLVED', seat, looked: options.length });
  w.state = {
    ...s,
    players: seat === 0 ? [next, s.players[1]] : [s.players[0], next],
    pendingChoice: {
      choiceId: `${s.matchId}:${s.turn.turnNumber}:${s.stateVersion}`,
      seat,
      source: 'SCOUT',
      sourceCardId,
      options,
      selectable,
      pickCount: 1,
    },
    turn: { ...s.turn, phase: 'CARD_CHOICE' },
  };
  if (selectable.length === 0) w.state = finishChoiceV2(w.state, null, w.events);
  w.steps.push({ effect: 'CHOICE', outcome: 'EXECUTED' });
}

/** Never expose private options or instance IDs to a different seat or spectator. */
export function projectPendingChoiceV2(s: GameStateV2, viewer: Seat | 'SPECTATOR') {
  const choice = s.pendingChoice;
  return choice !== null && choice.seat === viewer ? choice : null;
}

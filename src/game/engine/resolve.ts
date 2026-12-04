import { resolvePlayCard } from '../cards/card-resolution';
import { resolveTacticalConversion } from '../cards/tactical-conversion';
import type { Ruleset } from '../config/ruleset';
import type { GameAction } from '../domain/action';
import type { GameError } from '../domain/error';
import type { GameEvent } from '../domain/event';
import type { GameState } from '../domain/game-state';
import { resolveEndTurn, resolveSelectDiscards, resolveSurrender } from '../turn/turn-manager';
import { resolveBasicAction } from './basic-actions';
import { parseAction } from './parse-action';

export type Resolution =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly error: GameError };

/** Dispatch a parsed player action. Pure; GAME_FINISHED / version handled by `commit`. */
export function resolveParsedAction(
  state: GameState,
  rules: Ruleset,
  action: GameAction,
): Resolution {
  switch (action.type) {
    case 'BASIC_MOVE':
    case 'BASIC_ATTACK':
      return resolveBasicAction(state, rules, action);
    case 'PLAY_CARD':
      return resolvePlayCard(state, rules, action);
    case 'TACTICAL_CONVERSION':
      return resolveTacticalConversion(state, rules, action);
    case 'END_TURN':
      return resolveEndTurn(state, rules, action);
    case 'SELECT_DISCARDS':
      return resolveSelectDiscards(state, rules, action);
    case 'SURRENDER':
      return resolveSurrender(state, rules, action);
    default: {
      const unreachable: never = action;
      return unreachable;
    }
  }
}

export function resolveAction(state: GameState, rules: Ruleset, input: unknown): Resolution {
  const parsed = parseAction(input);
  if ('code' in parsed) return { ok: false, error: parsed };
  return resolveParsedAction(state, rules, parsed);
}

/** Append GAME_FINISHED (always last) when this transition ended the game. */
export function withGameFinished(
  before: GameState,
  after: GameState,
  events: readonly GameEvent[],
): GameEvent[] {
  const out = [...events];
  if (before.result === null && after.result !== null)
    out.push({ type: 'GAME_FINISHED', result: after.result });
  return out;
}

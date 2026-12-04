import type { GameError } from './error';
import type { GameEvent } from './event';
import type { GameState } from './game-state';

/** The single result type of `applyAction`. On failure `state` is the untouched input. */
export type ActionResult =
  | {
      readonly ok: true;
      readonly state: GameState;
      readonly events: readonly GameEvent[];
    }
  | {
      readonly ok: false;
      readonly error: GameError;
      readonly state: GameState;
      readonly events: readonly [];
    };

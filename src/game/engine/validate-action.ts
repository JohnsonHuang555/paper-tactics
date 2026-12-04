import type { Ruleset } from '../config/ruleset';
import { gameError, type GameError } from '../domain/error';
import type { GameState } from '../domain/game-state';
import { resolveAction } from './resolve';

export { parseAction } from './parse-action';

export type ValidationResult =
  { readonly ok: true } | { readonly ok: false; readonly error: GameError };

/**
 * Would `applyAction(state, rules, input)` succeed? Same code path as
 * applyAction (the transition is simulated on a working copy and dropped),
 * so validation and execution can never disagree. Never changes `state`.
 */
export function validateAction(state: GameState, rules: Ruleset, input: unknown): ValidationResult {
  const r = resolveAction(state, rules, input);
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

/**
 * validateAction restricted to card actions (PLAY_CARD / TACTICAL_CONVERSION).
 * Any other action type is MALFORMED_ACTION here.
 */
export function validateCardAction(
  state: GameState,
  rules: Ruleset,
  input: unknown,
): ValidationResult {
  const t =
    typeof input === 'object' && input !== null ? (input as { type?: unknown }).type : undefined;
  if (t !== 'PLAY_CARD' && t !== 'TACTICAL_CONVERSION') {
    return { ok: false, error: gameError('MALFORMED_ACTION', 'not a card action') };
  }
  return validateAction(state, rules, input);
}

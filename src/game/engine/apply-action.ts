import { deepFreeze, type Ruleset } from '../config/ruleset';
import type { GameError } from '../domain/error';
import type { GameEvent } from '../domain/event';
import type { GameState } from '../domain/game-state';
import type { ActionResult } from '../domain/result';
import { createBattleFromSetup, resolveTimeout, type BattleSetup } from '../turn/turn-manager';
import { parseTimeoutCommand } from './parse-action';
import { resolveAction, withGameFinished, type Resolution } from './resolve';

/** Fresh copy of every nested object so freezing the result never touches the input. */
function cloneState(s: GameState): GameState {
  return {
    ...s,
    turn: {
      ...s.turn,
      movedUnitIds: [...s.turn.movedUnitIds],
      attackedUnitIds: [...s.turn.attackedUnitIds],
    },
    units: s.units.map((u) => ({ ...u, position: { ...u.position } })),
    bases: [{ ...s.bases[0] }, { ...s.bases[1] }],
    players: [s.players[0], s.players[1]].map((p) => ({
      ...p,
      deck: p.deck.map((c) => ({ ...c })),
      hand: p.hand.map((c) => ({ ...c })),
      discardPile: p.discardPile.map((c) => ({ ...c })),
    })) as unknown as GameState['players'],
    result: s.result === null ? null : { ...s.result },
  };
}

function commit(state: GameState, r: Resolution): ActionResult {
  if (!r.ok) return { ok: false, error: r.error, state, events: [] };
  const events = withGameFinished(state, r.state, r.events);
  const next = cloneState({ ...r.state, stateVersion: state.stateVersion + 1 });
  return {
    ok: true,
    state: deepFreeze(next),
    events: deepFreeze(events.map((e) => structuredCloneEvent(e))),
  };
}

/** Events may share objects with the state; copy so freezing events never freezes the input. */
function structuredCloneEvent<T>(e: T): T {
  return JSON.parse(JSON.stringify(e)) as T;
}

/**
 * The only way for a PLAYER to change a GameState. Never mutates `state`.
 * Success: new frozen state with stateVersion + 1 and the ordered events
 * (GAME_FINISHED always last). Failure: the SAME state object, an error and
 * no events — a rejected action consumes nothing (card, AP, RNG, usage, version).
 */
export function applyAction(state: GameState, rules: Ruleset, input: unknown): ActionResult {
  return commit(state, resolveAction(state, rules, input));
}

/**
 * TRUSTED: apply a turn-timeout decided by the match server/simulator
 * (`serverTime >= deadline`). Stale or duplicate commands → STALE_TIMEOUT, no change.
 * The engine never reads a clock; online timing security is the server's job.
 */
export function applyTimeout(state: GameState, rules: Ruleset, command: unknown): ActionResult {
  const parsed = parseTimeoutCommand(command);
  if ('code' in parsed) return { ok: false, error: parsed, state, events: [] };
  return commit(state, resolveTimeout(state, rules, parsed));
}

export type BattleResult =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly error: GameError };

/** TRUSTED: create the BATTLE state from a completed deployment. Seed must stay server-side. */
export type { BattleSetup };
export function createBattle(rules: Ruleset, setup: BattleSetup): BattleResult {
  return createBattleAtVersion(rules, setup, 0);
}

/**
 * INTERNAL (Phase 1C match engine): create the battle with the continued match
 * version. Not exported from the public index.
 */
export function createBattleAtVersion(
  rules: Ruleset,
  setup: BattleSetup,
  stateVersion: number,
): BattleResult {
  const r = createBattleFromSetup(rules, setup, stateVersion);
  if (!r.ok) return r;
  return {
    ok: true,
    state: deepFreeze(cloneState(r.state)),
    events: deepFreeze(r.events.map(structuredCloneEvent)),
  };
}

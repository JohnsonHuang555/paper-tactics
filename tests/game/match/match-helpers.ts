import { expect } from 'vitest';
import {
  applyMatchAction,
  applyMatchSystemCommand,
  createAgentContext,
  createMatch,
  getMatchStateVersion,
  validateMatchState,
  type MatchEvent,
  type MatchState,
} from '../../../src/game';
import { RULES, snapshot } from '../helpers';

export const MATCH_ID = 'match-1c';

export function newMatch(seed = 20261205, matchId = MATCH_ID) {
  const r = createMatch(RULES, { matchId, seed });
  if (!r.ok) throw new Error(r.error.message);
  return r;
}

/** Apply a player action that must succeed; checks validity and version + 1. */
export function act(state: MatchState, action: unknown) {
  const r = applyMatchAction(state, RULES, action);
  if (!r.ok) throw new Error(`${JSON.stringify(action)} → ${r.error.code}: ${r.error.message}`);
  expect(validateMatchState(r.state, RULES)).toEqual([]);
  expect(getMatchStateVersion(r.state)).toBe(getMatchStateVersion(state) + 1);
  return r;
}

/** Apply a trusted system command that must succeed. */
export function sys(state: MatchState, command: unknown) {
  const r = applyMatchSystemCommand(state, RULES, command);
  if (!r.ok) throw new Error(`${JSON.stringify(command)} → ${r.error.code}: ${r.error.message}`);
  expect(validateMatchState(r.state, RULES)).toEqual([]);
  expect(getMatchStateVersion(r.state)).toBe(getMatchStateVersion(state) + 1);
  return r;
}

/** Expect a rejection with `code`, no change at all, no events. */
export function rejectAction(state: MatchState, action: unknown, code: string, system = false) {
  const before = snapshot(state);
  const r = system
    ? applyMatchSystemCommand(state, RULES, action)
    : applyMatchAction(state, RULES, action);
  expect(r.ok ? 'OK' : r.error.code).toBe(code);
  expect(r.state).toBe(state);
  expect(r.events).toEqual([]);
  expect(snapshot(state)).toBe(before);
}

export const DEPLOYMENT_TIMEOUT = (matchId = MATCH_ID) => ({
  type: 'DEPLOYMENT_TIMEOUT',
  matchId,
  phase: 'DEPLOYMENT',
});
export const REVEAL_COMPLETE = (matchId = MATCH_ID) => ({
  type: 'REVEAL_COMPLETE',
  matchId,
  phase: 'REVEAL',
});
export const preset = (seat: 0 | 1, presetId: string) => ({
  type: 'APPLY_FORMATION_PRESET',
  seat,
  presetId,
});
export const lock = (seat: 0 | 1) => ({ type: 'LOCK_DEPLOYMENT', seat });
export const place = (seat: 0 | 1, unitType: string, x: number, y: number) => ({
  type: 'PLACE_UNIT',
  seat,
  unitType,
  position: { x, y },
});

/** Run a list of player actions; returns the final state and all events. */
export function run(state: MatchState, actions: readonly unknown[]) {
  const events: MatchEvent[] = [];
  let s = state;
  for (const a of actions) {
    const r = act(s, a);
    events.push(...r.events);
    s = r.state;
  }
  return { state: s, events };
}

export const types = (events: readonly { type: string }[]) => events.map((e) => e.type);

/** Unwrap createAgentContext (Phase 1C.1 result type) for tests. */
export function agentContext(state: MatchState, seat: 0 | 1) {
  const r = createAgentContext(state, RULES, seat);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.context;
}

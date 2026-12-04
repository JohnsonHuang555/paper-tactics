/**
 * Phase 1B.1 F03 — END_TURN forfeits AP; DISCARD always has 0 AP and allows
 * only SELECT_DISCARDS / SURRENDER / the trusted timeout.
 */
import { describe, expect, it } from 'vitest';
import { applyAction, applyTimeout, validateGameState, type GameState } from '../../../src/game';
import type { CardId } from '../../../src/game/config/ruleset';
import { P, RULES, battle, cardId, must, snapshot, types } from '../helpers';

const EIGHT: CardId[] = [
  'ASSAULT',
  'MARCH',
  'FORTIFY',
  'PINCER',
  'GALLOP',
  'MOBILIZE',
  'REPOSITION',
  'ARROW_VOLLEY',
];
const units = [
  { id: 'I', owner: 0 as const, type: 'INFANTRY' as const, x: 3, y: 3 },
  { id: 'A', owner: 0 as const, type: 'ARCHER' as const, x: 3, y: 1 },
  { id: 'e', owner: 1 as const, type: 'INFANTRY' as const, x: 3, y: 4 },
];
const at = (ap: number, hand: CardId[] = EIGHT) =>
  battle(units, { hands: [hand, []], actionPoints: ap });

function ok(state: GameState, action: unknown) {
  const r = applyAction(state, RULES, action);
  if (!r.ok) throw new Error(`expected success, got ${r.error.code}: ${r.error.message}`);
  expect(validateGameState(r.state, RULES)).toEqual([]);
  return r;
}
function code(state: GameState, action: unknown) {
  const before = snapshot(state);
  const r = applyAction(state, RULES, action);
  expect(snapshot(state)).toBe(before);
  if (!r.ok) expect(r.state).toBe(state);
  return r.ok ? 'OK' : r.error.code;
}
const END = { type: 'END_TURN', seat: 0 } as const;

describe('F03: END_TURN → DISCARD with 0 AP', () => {
  it.each([2, 1, 0])(
    '%i AP + 8 cards: END_TURN → DISCARD, AP 0, same seat, one version bump',
    (ap) => {
      const s = at(ap);
      const r = ok(s, END);
      expect(r.state.turn).toMatchObject({
        phase: 'DISCARD',
        actionPoints: 0,
        activeSeat: 0,
        turnNumber: s.turn.turnNumber,
        hadPlayerActionThisTurn: true,
        hadProgressThisTurn: s.turn.hadProgressThisTurn,
      });
      expect(r.state.stateVersion).toBe(s.stateVersion + 1);
      expect(r.events).toEqual([{ type: 'DISCARD_REQUIRED', seat: 0, count: 2 }]);
      // no draw on entering DISCARD; AFK counter untouched
      expect(r.state.players[0].hand).toEqual(s.players[0].hand);
      expect(r.state.players[0].deck).toEqual(s.players[0].deck);
      expect(r.state.players[0].consecutiveAfkTimeouts).toBe(s.players[0].consecutiveAfkTimeouts);
      // discarding still works at 0 AP
      const ids = r.state.players[0].hand.slice(0, 2).map((c) => c.id);
      const d = ok(r.state, { type: 'SELECT_DISCARDS', seat: 0, cardInstanceIds: ids });
      expect(d.state.turn).toMatchObject({ activeSeat: 1, phase: 'ACTION', actionPoints: 2 });
    },
  );

  it('HP progress of the turn is kept across DISCARD', () => {
    const s = at(2);
    const hit = ok(s, { type: 'BASIC_ATTACK', seat: 0, unitId: 'I', targetId: 'e' });
    const d = ok(hit.state, END);
    expect(d.state.turn.hadProgressThisTurn).toBe(true);
    expect(d.state.turn.attackedUnitIds).toEqual(['I']);
  });

  it('within the hand limit END_TURN goes straight to the next player', () => {
    const r = ok(at(2, EIGHT.slice(0, 6)), END);
    expect(r.state.turn).toMatchObject({ activeSeat: 1, phase: 'ACTION', actionPoints: 2 });
  });

  it('a DISCARD state that still has AP is invalid', () => {
    const d = ok(at(2), END).state;
    const bad: GameState = { ...d, turn: { ...d.turn, actionPoints: 1 } };
    expect(validateGameState(bad, RULES).join()).toMatch(/DISCARD phase requires actionPoints = 0/);
    expect(code(bad, { type: 'SELECT_DISCARDS', seat: 0, cardInstanceIds: [] })).toBe(
      'INVALID_STATE',
    );
  });

  it('DISCARD rejects every combat / card action', () => {
    const s = at(2);
    const d = ok(s, END).state;
    expect(code(d, { type: 'BASIC_MOVE', seat: 0, unitId: 'A', destination: P(2, 2) })).toBe(
      'INVALID_TURN_PHASE',
    );
    expect(code(d, { type: 'BASIC_ATTACK', seat: 0, unitId: 'I', targetId: 'e' })).toBe(
      'INVALID_TURN_PHASE',
    );
    expect(
      code(d, {
        type: 'PLAY_CARD',
        seat: 0,
        cardInstanceId: cardId(d, 0, 'FORTIFY'),
        mode: 'EXCLUSIVE',
        params: { unitId: 'I' },
      }),
    ).toBe('INVALID_TURN_PHASE');
    expect(
      code(d, {
        type: 'TACTICAL_CONVERSION',
        seat: 0,
        cardInstanceId: cardId(d, 0, 'ARROW_VOLLEY'),
      }),
    ).toBe('INVALID_TURN_PHASE');
    expect(code(d, END)).toBe('INVALID_TURN_PHASE');
  });

  it('DISCARD timeout auto-discards the two earliest cards and is not AFK', () => {
    // Phase 1C: an AFK streak of 2 needs 2 completed own turns → turn 6.
    const s = battle(units, {
      hands: [EIGHT, []],
      actionPoints: 2,
      afk: [2, 0],
      turnNumber: 6,
      activeSeat: 0,
    });
    const d = ok(s, END).state;
    const earliest = d.players[0].hand.slice(0, 2);
    const t = applyTimeout(d, RULES, {
      type: 'TIMEOUT',
      matchId: d.matchId,
      turnNumber: d.turn.turnNumber,
      seat: 0,
    });
    if (!t.ok) throw new Error(t.error.code);
    expect(t.events[0]).toEqual({
      type: 'TURN_TIMED_OUT',
      seat: 0,
      turnNumber: d.turn.turnNumber,
      afk: false,
    });
    expect(t.events[1]).toEqual({
      type: 'CARDS_DISCARDED',
      seat: 0,
      cards: earliest,
      reason: 'TIMEOUT_HAND_LIMIT',
    });
    expect(t.state.players[0].consecutiveAfkTimeouts).toBe(0); // END_TURN reset the streak
    expect(t.state.turn.activeSeat).toBe(1);
    expect(t.state.result).toBeNull();
    expect(types(t.events)).toContain('TURN_STARTED');
  });

  it('surrender during DISCARD finishes the game with a valid state', () => {
    const d = ok(at(1), END).state;
    for (const seat of [0, 1] as const) {
      const r = ok(d, { type: 'SURRENDER', seat });
      expect(r.state.result).toEqual({
        kind: 'WIN',
        winner: seat === 0 ? 1 : 0,
        reason: 'SURRENDER',
      });
      expect(r.state.turn).toMatchObject({ phase: 'DISCARD', actionPoints: 0 });
      const ids = must(r.state.players[0].hand[0]).id;
      expect(code(r.state, { type: 'SELECT_DISCARDS', seat: 0, cardInstanceIds: [ids, ids] })).toBe(
        'GAME_FINISHED',
      );
    }
  });
});

describe('AFK counter semantics (Phase 1B.1 §11)', () => {
  // The stored counter = consecutive AFK timeouts over COMPLETED own turns.
  // It is evaluated once, at TURN_END (GAME_RULES §7.3 single update point).
  it('a valid action breaks the streak at the end of that turn; a rejected one does not', () => {
    const s = battle(units, { afk: [2, 0], turnNumber: 6, activeSeat: 0 });
    const moved = ok(s, { type: 'BASIC_MOVE', seat: 0, unitId: 'A', destination: P(2, 2) });
    expect(moved.state.players[0].consecutiveAfkTimeouts).toBe(2); // not yet: turn still running
    const t = applyTimeout(moved.state, RULES, {
      type: 'TIMEOUT',
      matchId: s.matchId,
      turnNumber: s.turn.turnNumber,
      seat: 0,
    });
    if (!t.ok) throw new Error(t.error.code);
    expect(t.state.players[0].consecutiveAfkTimeouts).toBe(0);

    // a rejected action is not a player action: the third AFK timeout still loses
    const rejected = applyAction(s, RULES, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'A',
      destination: P(6, 6),
    });
    expect(rejected.ok).toBe(false);
    const lost = applyTimeout(rejected.state, RULES, {
      type: 'TIMEOUT',
      matchId: s.matchId,
      turnNumber: s.turn.turnNumber,
      seat: 0,
    });
    if (!lost.ok) throw new Error(lost.error.code);
    expect(lost.state.result).toEqual({ kind: 'WIN', winner: 1, reason: 'AFK' });
  });

  it('surrender or an immediate win mid-turn with a streak of 2 gives a consistent final state', () => {
    const s = battle([...units, { id: 'K1', owner: 1, type: 'KING', x: 4, y: 3, hp: 1 }], {
      afk: [2, 2],
      turnNumber: 6,
      activeSeat: 0,
    });
    const sur = ok(s, { type: 'SURRENDER', seat: 0 });
    expect(sur.state.players[0].consecutiveAfkTimeouts).toBe(2);
    const win = ok(s, { type: 'BASIC_ATTACK', seat: 0, unitId: 'I', targetId: 'K1' });
    expect(win.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
  });
});

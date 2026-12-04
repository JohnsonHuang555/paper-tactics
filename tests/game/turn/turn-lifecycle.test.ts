/**
 * Sections F/G — battle initialization, turn lifecycle, hand limit, discard,
 * timeout, shields, draw, AFK and surrender.
 */
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  applyTimeout,
  createBattle,
  isPrivateEvent,
  validateGameState,
  type BattleSetup,
  type GameState,
} from '../../../src/game';
import { makeUnit } from '../../../src/game/testing/fixtures';
import { P, RULES, battle, cardBattle, must, snapshot, types } from '../helpers';

const SETUP: BattleSetup = {
  matchId: 'm-1',
  seed: 20260101,
  firstSeat: 0,
  units: [
    makeUnit({ id: 'K0', owner: 0, type: 'KING', x: 3, y: 0 }),
    makeUnit({ id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 1 }),
    makeUnit({ id: 'K1', owner: 1, type: 'KING', x: 3, y: 6 }),
    makeUnit({ id: 'I1', owner: 1, type: 'INFANTRY', x: 3, y: 5 }),
  ],
  bases: [P(3, 0), P(3, 6)],
};

function start(setup: BattleSetup = SETUP) {
  const r = createBattle(RULES, setup);
  if (!r.ok) throw new Error(r.error.message);
  return r;
}
function ok(state: GameState, action: unknown) {
  const r = applyAction(state, RULES, action);
  if (!r.ok) throw new Error(`expected success, got ${r.error.code}: ${r.error.message}`);
  return r;
}
const endTurn = (seat: 0 | 1) => ({ type: 'END_TURN' as const, seat });
const timeout = (s: GameState) => ({
  type: 'TIMEOUT' as const,
  matchId: s.matchId,
  turnNumber: s.turn.turnNumber,
  seat: s.turn.activeSeat,
});
/** END_TURN, discarding the earliest cards if the hand is over the limit. */
function passTurn(s: GameState, seat: 0 | 1): GameState {
  const e = ok(s, endTurn(seat)).state;
  if (e.turn.phase !== 'DISCARD') return e;
  const hand = e.players[seat].hand;
  const ids = hand.slice(0, hand.length - RULES.turn.handLimit).map((c) => c.id);
  return ok(e, { type: 'SELECT_DISCARDS', seat, cardInstanceIds: ids }).state;
}
function timeoutOk(s: GameState) {
  const r = applyTimeout(s, RULES, timeout(s));
  if (!r.ok) throw new Error(r.error.code);
  return r;
}

describe('battle initialization', () => {
  it('30-card decks, initial hand 4, first player draws 2 and gets 1 AP', () => {
    const { state, events } = start();
    expect(validateGameState(state, RULES)).toEqual([]);
    expect(state.turn).toMatchObject({
      activeSeat: 0,
      turnNumber: 1,
      phase: 'ACTION',
      actionPoints: 1,
    });
    expect(state.players[0].hand).toHaveLength(6);
    expect(state.players[1].hand).toHaveLength(4);
    expect(state.players[0].deck).toHaveLength(24);
    expect(state.players[1].deck).toHaveLength(26);
    expect(state.stateVersion).toBe(0);
    expect(state.firstSeat).toBe(0);
    expect(types(events)).toEqual([
      'DECK_INITIALIZED',
      'DECK_SHUFFLED',
      'DECK_INITIALIZED',
      'DECK_SHUFFLED',
      'CARDS_DRAWN',
      'CARDS_DRAWN',
      'TURN_STARTED',
      'CARDS_DRAWN',
    ]);
    expect(events.filter(isPrivateEvent).every((e) => e.type === 'CARDS_DRAWN')).toBe(true);
  });

  it('is deterministic per seed; different seeds / seats give different decks', () => {
    const a = start().state;
    const b = start().state;
    expect(snapshot(a)).toBe(snapshot(b));
    const c = start({ ...SETUP, seed: SETUP.seed + 1 }).state;
    expect(c.players[0].hand.map((x) => x.definitionId)).not.toEqual(
      a.players[0].hand.map((x) => x.definitionId),
    );
    expect(a.players[0].deck.map((x) => x.definitionId)).not.toEqual(
      a.players[1].deck.map((x) => x.definitionId),
    );
  });

  it('firstSeat 1 starts turn 1', () => {
    const { state } = start({ ...SETUP, firstSeat: 1 });
    expect(state.turn.activeSeat).toBe(1);
    expect(state.players[1].hand).toHaveLength(6);
  });

  it('rejects invalid setups', () => {
    const bad = (s: Partial<BattleSetup>) => {
      const r = createBattle(RULES, { ...SETUP, ...s });
      return r.ok ? null : r.error.code;
    };
    expect(bad({ seed: -1 })).toBe('INVALID_SETUP');
    expect(bad({ seed: 2 ** 32 })).toBe('INVALID_SETUP');
    expect(bad({ matchId: '' })).toBe('INVALID_SETUP');
    expect(bad({ firstSeat: 2 as 0 })).toBe('INVALID_SETUP');
    expect(bad({ bases: [P(9, 9), P(3, 6)] })).toBe('INVALID_SETUP');
    expect(bad({ bases: [P(2, 0), P(3, 6)] })).toBe('INVALID_SETUP');
    expect(bad({ units: SETUP.units.map((u) => (u.id === 'I0' ? { ...u, hp: 1 } : u)) })).toBe(
      'INVALID_SETUP',
    );
    expect(
      bad({ units: SETUP.units.map((u) => (u.id === 'I0' ? { ...u, position: P(3, 3) } : u)) }),
    ).toBe('INVALID_SETUP');
    expect(bad({ units: SETUP.units.filter((u) => u.id !== 'K1') })).toBe('INVALID_SETUP');
  });
});

describe('turn lifecycle', () => {
  it('END_TURN: AP→0, TURN_ENDED, next seat starts (AP 2, draws 2), records reset', () => {
    const s0 = start().state;
    const moved = ok(s0, { type: 'BASIC_MOVE', seat: 0, unitId: 'I0', destination: P(3, 2) }).state;
    const hand0 = moved.players[0].hand.length;
    // seat 0 has 6 cards → no discard
    const r = ok(moved, endTurn(0));
    expect(types(r.events)).toEqual(['TURN_ENDED', 'TURN_STARTED', 'CARDS_DRAWN']);
    expect(r.events[0]).toEqual({
      type: 'TURN_ENDED',
      seat: 0,
      turnNumber: 1,
      endedBy: 'PLAYER',
      hadProgress: false,
      noProgressTurnCount: 1,
    });
    expect(r.state.turn).toEqual({
      activeSeat: 1,
      turnNumber: 2,
      phase: 'ACTION',
      actionPoints: 2,
      movedUnitIds: [],
      attackedUnitIds: [],
      hadProgressThisTurn: false,
      tacticalConversionUsed: false,
      hadPlayerActionThisTurn: false,
    });
    expect(r.state.players[0].hand).toHaveLength(hand0);
    expect(r.state.players[1].hand).toHaveLength(6);
    expect(r.state.noProgressTurnCount).toBe(1);
  });

  it('hand > 6 at END_TURN → DISCARD; SELECT_DISCARDS exactly hand−6 own cards', () => {
    const s = battle([], {
      hands: [
        ['ASSAULT', 'ASSAULT', 'ASSAULT', 'MARCH', 'MARCH', 'FORTIFY', 'FORTIFY', 'PINCER'],
        [],
      ],
    });
    const d = ok(s, endTurn(0));
    expect(d.events).toEqual([{ type: 'DISCARD_REQUIRED', seat: 0, count: 2 }]);
    expect(d.state.turn.phase).toBe('DISCARD');
    const ids = d.state.players[0].hand.map((c) => c.id);
    const rej = (cardInstanceIds: string[], code: string) => {
      const r = applyAction(d.state, RULES, { type: 'SELECT_DISCARDS', seat: 0, cardInstanceIds });
      expect(r.ok ? null : r.error.code).toBe(code);
    };
    rej([must(ids[0])], 'INVALID_DISCARD_SELECTION');
    rej([must(ids[0]), must(ids[0])], 'INVALID_DISCARD_SELECTION');
    rej([must(ids[0]), must(s.players[1].deck[0]).id], 'INVALID_DISCARD_SELECTION');
    // no other actions during DISCARD
    const play = applyAction(d.state, RULES, { type: 'END_TURN', seat: 0 });
    expect(play.ok ? null : play.error.code).toBe('INVALID_TURN_PHASE');
    const r = ok(d.state, {
      type: 'SELECT_DISCARDS',
      seat: 0,
      cardInstanceIds: [must(ids[7]), must(ids[2])],
    });
    expect(types(r.events)[0]).toBe('CARDS_DISCARDED');
    expect(r.events[0]).toMatchObject({ reason: 'HAND_LIMIT' });
    expect(r.state.players[0].hand).toHaveLength(6);
    expect(r.state.players[0].discardPile.slice(-2).map((c) => c.id)).toEqual([ids[7], ids[2]]);
    expect(r.state.turn.activeSeat).toBe(1);
    // SELECT_DISCARDS outside DISCARD
    const outside = applyAction(s, RULES, {
      type: 'SELECT_DISCARDS',
      seat: 0,
      cardInstanceIds: [],
    });
    expect(outside.ok ? null : outside.error.code).toBe('INVALID_TURN_PHASE');
  });

  it('shields expire at the start of the holder’s next turn', () => {
    const s = cardBattle([{ id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 1 }], ['FORTIFY']);
    const f = ok(s, {
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: must(s.players[0].hand[0]).id,
      mode: 'EXCLUSIVE',
      params: { unitId: 'I' },
    });
    const e1 = ok(f.state, endTurn(0));
    expect(e1.state.units.find((u) => u.id === 'I')?.shield).toBe(2); // still up on the opponent's turn
    const e2 = ok(e1.state, endTurn(1));
    expect(e2.state.units.find((u) => u.id === 'I')?.shield).toBe(0);
    expect(types(e2.events)).toEqual([
      'TURN_ENDED',
      'TURN_STARTED',
      'SHIELD_EXPIRED',
      'CARDS_DRAWN',
    ]);
    expect(e2.events[2]).toEqual({ type: 'SHIELD_EXPIRED', unitId: 'I', expiredShield: 2 });
  });

  it('deck exhaustion mid-draw: CARDS_DRAWN → DECK_SHUFFLED → CARDS_DRAWN', () => {
    const s = battle([], { deckSizes: [26, 1] });
    const r = ok(s, endTurn(0));
    expect(types(r.events)).toEqual([
      'TURN_ENDED',
      'TURN_STARTED',
      'CARDS_DRAWN',
      'DECK_SHUFFLED',
      'CARDS_DRAWN',
    ]);
    expect(r.state.players[1].hand).toHaveLength(6);
    expect(validateGameState(r.state, RULES)).toEqual([]);
  });
});

describe('timeout (trusted command)', () => {
  it('stale or mismatching identity → STALE_TIMEOUT, no change', () => {
    const s = start().state;
    for (const cmd of [
      { ...timeout(s), turnNumber: 2 },
      { ...timeout(s), seat: 1 },
      { ...timeout(s), matchId: 'other' },
    ]) {
      const r = applyTimeout(s, RULES, cmd);
      expect(r.ok ? null : r.error.code).toBe('STALE_TIMEOUT');
      expect(r.state).toBe(s);
    }
    const first = timeoutOk(s);
    const dup = applyTimeout(first.state, RULES, timeout(s));
    expect(dup.ok ? null : dup.error.code).toBe('STALE_TIMEOUT');
  });

  it('TIMEOUT is not a player action; malformed commands are rejected', () => {
    const s = start().state;
    const r = applyAction(s, RULES, timeout(s));
    expect(r.ok ? null : r.error.code).toBe('MALFORMED_ACTION');
    const m = applyTimeout(s, RULES, { ...timeout(s), extra: 1 });
    expect(m.ok ? null : m.error.code).toBe('MALFORMED_ACTION');
  });

  it('auto-discards the earliest-acquired cards and counts AFK only without a player action', () => {
    const s = battle([], {
      hands: [
        ['ASSAULT', 'MARCH', 'FORTIFY', 'PINCER', 'GALLOP', 'MOBILIZE', 'REPOSITION', 'ASSAULT'],
        [],
      ],
    });
    const ids = s.players[0].hand.map((c) => c.id);
    const r = timeoutOk(s);
    expect(types(r.events).slice(0, 4)).toEqual([
      'TURN_TIMED_OUT',
      'CARDS_DISCARDED',
      'AFK_COUNT_UPDATED',
      'TURN_ENDED',
    ]);
    expect(r.events[1]).toMatchObject({
      reason: 'TIMEOUT_HAND_LIMIT',
      cards: [{ id: ids[0] }, { id: ids[1] }],
    });
    expect(r.state.players[0].consecutiveAfkTimeouts).toBe(1);
    expect(r.events[3]).toMatchObject({ endedBy: 'TIMEOUT' });
    // with a player action first: not AFK, counter resets
    const acted = ok(battle([], { turnNumber: 6, activeSeat: 0, afk: [2, 0] }), {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'K0',
      destination: P(1, 1),
    });
    const t = timeoutOk(acted.state);
    expect(t.events[0]).toMatchObject({ type: 'TURN_TIMED_OUT', afk: false });
    expect(t.state.players[0].consecutiveAfkTimeouts).toBe(0);
  });

  it('timeout during DISCARD uses the same deadline', () => {
    const s = battle([], {
      hands: [['ASSAULT', 'MARCH', 'FORTIFY', 'PINCER', 'GALLOP', 'MOBILIZE', 'REPOSITION'], []],
    });
    const d = ok(s, endTurn(0)).state;
    const r = timeoutOk(d);
    expect(r.state.players[0].hand).toHaveLength(6);
    expect(r.state.players[0].consecutiveAfkTimeouts).toBe(0); // END_TURN was a player action
  });
});

describe('AFK, draw and surrender resolution', () => {
  it('3 consecutive AFK timeouts → the opponent wins by AFK', () => {
    let s = start().state;
    for (let k = 0; k < 2; k += 1) {
      s = timeoutOk(s).state; // seat 0 AFK
      s = passTurn(s, 1);
    }
    expect(s.players[0].consecutiveAfkTimeouts).toBe(2);
    const r = timeoutOk(s);
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 1, reason: 'AFK' });
    expect(types(r.events)).toEqual([
      'TURN_TIMED_OUT',
      'CARDS_DISCARDED',
      'AFK_COUNT_UPDATED',
      'TURN_ENDED',
      'GAME_FINISHED',
    ]);
    expect(validateGameState(r.state, RULES)).toEqual([]);
  });

  it('20 completed turns without HP loss → DRAW_NO_PROGRESS', () => {
    // Turn 20 (19 completed passive turns so far; Phase 1B.1 counter ≤ completed turns).
    const s = battle([], { turnNumber: 20, activeSeat: 0, noProgressTurnCount: 19 });
    const r = ok(s, endTurn(0));
    expect(r.state.result).toEqual({ kind: 'DRAW', reason: 'DRAW_NO_PROGRESS' });
    expect(types(r.events)).toEqual(['TURN_ENDED', 'GAME_FINISHED']);
    // real HP loss resets the counter
    const hit = battle(
      [
        { id: 'I', owner: 0, type: 'INFANTRY', x: 5, y: 5 },
        { id: 'e', owner: 1, type: 'INFANTRY', x: 5, y: 4 },
      ],
      { turnNumber: 20, activeSeat: 0, noProgressTurnCount: 19 },
    );
    const a = ok(hit, { type: 'BASIC_ATTACK', seat: 0, unitId: 'I', targetId: 'e' });
    expect(ok(a.state, endTurn(0)).state.noProgressTurnCount).toBe(0);
  });

  it('turn 60 completed → DRAW_TURN_LIMIT; NO_PROGRESS has priority when both hold', () => {
    const s = battle([], { turnNumber: 60, activeSeat: 0 });
    const r = ok(s, endTurn(0));
    expect(r.state.result).toEqual({ kind: 'DRAW', reason: 'DRAW_TURN_LIMIT' });
    const both = battle([], { turnNumber: 60, activeSeat: 0, noProgressTurnCount: 19 });
    expect(ok(both, endTurn(0)).state.result).toEqual({ kind: 'DRAW', reason: 'DRAW_NO_PROGRESS' });
  });

  it('AFK has priority over draw', () => {
    const s = battle([], { turnNumber: 60, activeSeat: 0, noProgressTurnCount: 19, afk: [2, 0] });
    const r = timeoutOk(s);
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 1, reason: 'AFK' });
    // §7.4: the no-progress counter is not updated when the AFK loss applies
    expect(r.state.noProgressTurnCount).toBe(19);
    expect(validateGameState(r.state, RULES)).toEqual([]);
  });

  it('surrender: either seat, any time in BATTLE (incl. opponent turn and DISCARD)', () => {
    const s = start().state;
    const r = ok(s, { type: 'SURRENDER', seat: 1 });
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'SURRENDER' });
    expect(r.events).toEqual([
      { type: 'PLAYER_SURRENDERED', seat: 1 },
      { type: 'GAME_FINISHED', result: { kind: 'WIN', winner: 0, reason: 'SURRENDER' } },
    ]);
    const after = applyAction(r.state, RULES, { type: 'SURRENDER', seat: 0 });
    expect(after.ok ? null : after.error.code).toBe('GAME_FINISHED');
    const t = applyTimeout(r.state, RULES, timeout(r.state));
    expect(t.ok ? null : t.error.code).toBe('GAME_FINISHED');
    const d = ok(
      battle([], {
        hands: [['ASSAULT', 'MARCH', 'FORTIFY', 'PINCER', 'GALLOP', 'MOBILIZE', 'REPOSITION'], []],
      }),
      endTurn(0),
    );
    expect(ok(d.state, { type: 'SURRENDER', seat: 0 }).state.result).toMatchObject({ winner: 1 });
    const pre = applyAction({ ...s, phase: 'DEPLOYMENT' }, RULES, { type: 'SURRENDER', seat: 0 });
    expect(pre.ok ? null : pre.error.code).toBe('INVALID_PHASE');
  });

  it('state version overflow is rejected for every action and timeout', () => {
    const s = { ...start().state, stateVersion: Number.MAX_SAFE_INTEGER };
    for (const a of [endTurn(0), { type: 'SURRENDER', seat: 0 }]) {
      const r = applyAction(s, RULES, a);
      expect(r.ok ? null : r.error.code).toBe('STATE_VERSION_OVERFLOW');
    }
    const t = applyTimeout(s, RULES, timeout(s));
    expect(t.ok ? null : t.error.code).toBe('STATE_VERSION_OVERFLOW');
    const below = ok({ ...s, stateVersion: Number.MAX_SAFE_INTEGER - 1 }, endTurn(0));
    expect(below.state.stateVersion).toBe(Number.MAX_SAFE_INTEGER);
  });
});

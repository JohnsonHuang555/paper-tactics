/**
 * Phase 1B.1 end-to-end scenarios A–E (in addition to the 8 complete-match
 * regressions in complete-matches.test.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  applyTimeout,
  createBattle,
  projectEventsForPlayer,
  validateGameState,
  type BattleSetup,
  type GameEvent,
  type GameState,
} from '../../../src/game';
import { validateCardConservation } from '../../../src/game/cards/deck-manager';
import type { CardId } from '../../../src/game/config/ruleset';
import { makeUnit } from '../../../src/game/testing/fixtures';
import { P, RULES, battle, cardId, snapshot, types } from '../helpers';

function ok(state: GameState, action: unknown) {
  const r = applyAction(state, RULES, action);
  if (!r.ok) throw new Error(`${JSON.stringify(action)} → ${r.error.code}: ${r.error.message}`);
  expect(validateGameState(r.state, RULES)).toEqual([]);
  expect(r.state.stateVersion).toBe(state.stateVersion + 1);
  return r;
}

describe('Scenario A — invalid multi-unit card, then the legal one', () => {
  it('sparse params are rejected with no effect; the legal resubmission consumes card + AP once', () => {
    const s = battle(
      [
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 1 },
        { id: 'I2', owner: 0, type: 'INFANTRY', x: 2, y: 1 },
      ],
      { hands: [['MARCH'], []] },
    );
    const id = cardId(s, 0, 'MARCH');
    const sparse = new Array(2);
    sparse[1] = { unitId: 'I2', destination: P(2, 2) };
    const before = snapshot(s);
    const bad = applyAction(s, RULES, {
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: id,
      mode: 'EXCLUSIVE',
      params: { moves: sparse },
    });
    expect(bad.ok ? 'OK' : bad.error.code).toBe('INVALID_CARD_PARAMS');
    expect(bad.state).toBe(s);
    expect(snapshot(s)).toBe(before);
    const good = ok(s, {
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: id,
      mode: 'EXCLUSIVE',
      params: {
        moves: [
          { unitId: 'I1', destination: P(1, 2) },
          { unitId: 'I2', destination: P(2, 2) },
        ],
      },
    });
    expect(good.state.turn.actionPoints).toBe(s.turn.actionPoints - 1);
    expect(good.state.players[0].hand).toEqual([]);
    expect(good.state.players[0].discardPile.map((c) => c.id)).toEqual([id]);
    expect(good.events.filter((e) => e.type === 'AP_SPENT')).toHaveLength(1);
  });
});

describe('Scenario B — discard timeout', () => {
  it('8 cards + 2 AP → END_TURN → DISCARD (0 AP) → timeout discards the 2 earliest, not AFK', () => {
    const hand: CardId[] = [
      'ASSAULT',
      'MARCH',
      'FORTIFY',
      'PINCER',
      'GALLOP',
      'MOBILIZE',
      'REPOSITION',
      'ASSAULT',
    ];
    const s = battle([], {
      hands: [hand, []],
      actionPoints: 2,
      afk: [1, 0],
      turnNumber: 4,
      activeSeat: 0,
    });
    const earliest = s.players[0].hand.slice(0, 2).map((c) => c.id);
    const d = ok(s, { type: 'END_TURN', seat: 0 }).state;
    expect(d.turn).toMatchObject({ phase: 'DISCARD', actionPoints: 0 });
    const t = applyTimeout(d, RULES, {
      type: 'TIMEOUT',
      matchId: d.matchId,
      turnNumber: d.turn.turnNumber,
      seat: 0,
    });
    if (!t.ok) throw new Error(t.error.code);
    expect(validateGameState(t.state, RULES)).toEqual([]);
    expect(t.state.players[0].discardPile.slice(-2).map((c) => c.id)).toEqual(earliest);
    expect(t.state.players[0].hand).toHaveLength(6);
    expect(t.state.players[0].consecutiveAfkTimeouts).toBe(0);
    expect(t.events[0]).toMatchObject({ type: 'TURN_TIMED_OUT', afk: false });
    expect(t.state.turn).toMatchObject({ activeSeat: 1, phase: 'ACTION', actionPoints: 2 });
  });
});

describe('Scenario C — surrender during discard', () => {
  it.each([0, 1] as const)(
    'seat %i surrenders in DISCARD: opponent wins, valid, nothing more accepted',
    (who) => {
      const hand: CardId[] = [
        'ASSAULT',
        'MARCH',
        'FORTIFY',
        'PINCER',
        'GALLOP',
        'MOBILIZE',
        'REPOSITION',
      ];
      const d = ok(battle([], { hands: [hand, []] }), { type: 'END_TURN', seat: 0 }).state;
      const r = ok(d, { type: 'SURRENDER', seat: who });
      expect(r.state.result).toEqual({
        kind: 'WIN',
        winner: who === 0 ? 1 : 0,
        reason: 'SURRENDER',
      });
      for (const a of [
        { type: 'SELECT_DISCARDS', seat: 0, cardInstanceIds: [r.state.players[0].hand[0]?.id] },
        { type: 'SURRENDER', seat: 1 },
        { type: 'END_TURN', seat: 0 },
      ]) {
        const x = applyAction(r.state, RULES, a);
        expect(x.ok ? 'OK' : x.error.code).toBe('GAME_FINISHED');
        expect(x.state).toBe(r.state);
      }
      const t = applyTimeout(r.state, RULES, {
        type: 'TIMEOUT',
        matchId: r.state.matchId,
        turnNumber: r.state.turn.turnNumber,
        seat: 0,
      });
      expect(t.ok ? 'OK' : t.error.code).toBe('GAME_FINISHED');
    },
  );
});

describe('Scenario D — final turn victory', () => {
  it('turn 60: a card kills the king → KING_KILLED, not a turn-limit draw', () => {
    const s = battle(
      [
        { id: 'I', owner: 0, type: 'INFANTRY', x: 6, y: 5 },
        { id: 'K1', owner: 1, type: 'KING', x: 6, y: 6, hp: 2 },
      ],
      { turnNumber: 60, activeSeat: 0, noProgressTurnCount: 19, hands: [['ASSAULT'], []] },
    );
    const r = ok(s, {
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: cardId(s, 0, 'ASSAULT'),
      mode: 'EXCLUSIVE',
      params: { attackerId: 'I', targetId: 'K1' },
    });
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
    expect(r.events.at(-1)?.type).toBe('GAME_FINISHED');
  });
  it('turn 60: a charge captures the base → BASE_CAPTURED', () => {
    const s = battle([{ id: 'C', owner: 0, type: 'CAVALRY', x: 5, y: 3 }], {
      turnNumber: 60,
      activeSeat: 0,
      bases: [P(0, 0), P(5, 6)],
      hands: [['CAVALRY_CHARGE'], []],
    });
    const r = ok(s, {
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: cardId(s, 0, 'CAVALRY_CHARGE'),
      mode: 'EXCLUSIVE',
      params: { unitId: 'C', destination: P(5, 6), targetId: null },
    });
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
  });
});

describe('Scenario E — private card information across a full flow', () => {
  const SETUP: BattleSetup = {
    matchId: 'scenario-e',
    seed: 31337,
    firstSeat: 0,
    units: [
      makeUnit({ id: 'K0', owner: 0, type: 'KING', x: 3, y: 0 }),
      makeUnit({ id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 1 }),
      makeUnit({ id: 'C0', owner: 0, type: 'CAVALRY', x: 4, y: 1 }),
      makeUnit({ id: 'K1', owner: 1, type: 'KING', x: 3, y: 6 }),
      makeUnit({ id: 'I1', owner: 1, type: 'INFANTRY', x: 4, y: 5 }),
    ],
    bases: [P(3, 0), P(3, 6)],
  };

  /** No projection for `viewer` may contain any card id of the other seat. */
  function expectNoLeak(log: readonly GameEvent[], state: GameState) {
    for (const viewer of [0, 1] as const) {
      const other = viewer === 0 ? 1 : 0;
      const json = JSON.stringify(projectEventsForPlayer(log, viewer));
      const p = state.players[other];
      for (const c of [...p.deck, ...p.hand, ...p.discardPile]) expect(json).not.toContain(c.id);
      expect(json).not.toMatch(/rngState/);
    }
  }

  it('decks → initial hands → card → conversion → discard → reshuffle: no private leak, conservation, determinism', () => {
    const run = () => {
      const created = createBattle(RULES, SETUP);
      if (!created.ok) throw new Error(created.error.message);
      const log: GameEvent[] = [...created.events];
      let s = created.state;
      const act = (a: unknown) => {
        const r = ok(s, a);
        log.push(...r.events);
        s = r.state;
      };
      let turnGuard = 0;
      let sawConversion = false;
      let sawDiscard = false;
      // Seat 0's cavalry walks up on turn 1 and then hits the enemy infantry
      // (real HP progress keeps the no-progress draw away); both seats convert
      // whenever possible, seat 0 plays FORTIFY when it can, discards when needed.
      while (!log.some((e) => e.type === 'DECK_SHUFFLED' && e.reason === 'RESHUFFLE')) {
        turnGuard += 1;
        if (turnGuard > 40 || s.result !== null) throw new Error('no reshuffle reached');
        const seat = s.turn.activeSeat;
        const convertible = s.players[seat].hand.find(
          (c) => c.definitionId === 'ARROW_VOLLEY' || c.definitionId === 'CAVALRY_CHARGE',
        );
        if (convertible !== undefined) {
          act({ type: 'TACTICAL_CONVERSION', seat, cardInstanceId: convertible.id });
          sawConversion = true;
        }
        const c0 = s.units.find((u) => u.id === 'C0');
        if (seat === 0 && c0 !== undefined && c0.position.y < 4) {
          act({ type: 'BASIC_MOVE', seat, unitId: 'C0', destination: P(4, c0.position.y + 1) });
        } else if (seat === 0 && c0 !== undefined && s.units.some((u) => u.id === 'I1')) {
          act({ type: 'BASIC_ATTACK', seat, unitId: 'C0', targetId: 'I1' });
        }
        const fortify = s.players[seat].hand.find((c) => c.definitionId === 'FORTIFY');
        if (seat === 0 && fortify !== undefined && s.turn.actionPoints >= 1) {
          act({
            type: 'PLAY_CARD',
            seat,
            cardInstanceId: fortify.id,
            mode: 'GENERIC',
            params: { unitId: 'K0' },
          });
        }
        act({ type: 'END_TURN', seat });
        if (s.turn.phase === 'DISCARD') {
          const hand = s.players[seat].hand;
          act({
            type: 'SELECT_DISCARDS',
            seat,
            cardInstanceIds: hand.slice(0, hand.length - 6).map((c) => c.id),
          });
          sawDiscard = true;
        }
      }
      return { s, log, sawConversion, sawDiscard };
    };
    const a = run();
    expect(a.sawConversion).toBe(true);
    expect(a.sawDiscard).toBe(true);
    expect(types(a.log)).toContain('CARD_PLAYED');
    expect(types(a.log)).toContain('TACTICAL_CONVERTED');
    expect(types(a.log)).toContain('CARDS_DISCARDED');
    for (const seat of [0, 1] as const) {
      expect(validateCardConservation(a.s.players[seat], RULES, seat)).toEqual([]);
    }
    expectNoLeak(a.log, a.s);
    const b = run();
    expect(snapshot(b.s)).toBe(snapshot(a.s));
    expect(JSON.stringify(b.log)).toBe(JSON.stringify(a.log));
  });
});

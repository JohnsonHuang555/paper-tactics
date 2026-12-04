/**
 * Section J — complete-match regressions and invariant sequence (property) tests.
 * All randomness comes from fixed seeds: every run is identical.
 */
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  applyTimeout,
  createBattle,
  getExecutableAttackTargets,
  getExecutableMoves,
  getPlayableCards,
  projectEventsForPlayer,
  validateGameState,
  type BattleSetup,
  type GameEvent,
  type GameState,
} from '../../../src/game';
import { enumerateLegalCardPlays } from '../../../src/game/cards/legal-card-actions';
import { validateCardConservation } from '../../../src/game/cards/deck-manager';
import { nextUint32, randomInt } from '../../../src/game/random/prng';
import { makeUnit } from '../../../src/game/testing/fixtures';
import { P, RULES, battle, cardId, snapshot, types } from '../helpers';

function step(s: GameState, action: unknown) {
  const r = applyAction(s, RULES, action);
  if (!r.ok) throw new Error(`${JSON.stringify(action)} → ${r.error.code}: ${r.error.message}`);
  expect(validateGameState(r.state, RULES)).toEqual([]);
  expect(r.state.stateVersion).toBe(s.stateVersion + 1);
  return r;
}
function pass(s: GameState): { state: GameState; events: GameEvent[] } {
  const seat = s.turn.activeSeat;
  const e = step(s, { type: 'END_TURN', seat });
  if (e.state.turn.phase !== 'DISCARD') return { state: e.state, events: [...e.events] };
  const hand = e.state.players[seat].hand;
  const ids = hand.slice(0, hand.length - RULES.turn.handLimit).map((c) => c.id);
  const d = step(e.state, { type: 'SELECT_DISCARDS', seat, cardInstanceIds: ids });
  return { state: d.state, events: [...e.events, ...d.events] };
}
const play = (
  s: GameState,
  def: Parameters<typeof cardId>[2],
  mode: 'EXCLUSIVE' | 'GENERIC',
  params: unknown,
) => ({
  type: 'PLAY_CARD',
  seat: s.turn.activeSeat,
  cardInstanceId: cardId(s, s.turn.activeSeat, def),
  mode,
  params,
});

const SETUP: BattleSetup = {
  matchId: 'regression',
  seed: 777,
  firstSeat: 0,
  units: [
    makeUnit({ id: 'K0', owner: 0, type: 'KING', x: 3, y: 0 }),
    makeUnit({ id: 'I0', owner: 0, type: 'INFANTRY', x: 2, y: 1 }),
    makeUnit({ id: 'A0', owner: 0, type: 'ARCHER', x: 3, y: 1 }),
    makeUnit({ id: 'C0', owner: 0, type: 'CAVALRY', x: 4, y: 1 }),
    makeUnit({ id: 'K1', owner: 1, type: 'KING', x: 3, y: 6 }),
    makeUnit({ id: 'I1', owner: 1, type: 'INFANTRY', x: 2, y: 5 }),
    makeUnit({ id: 'A1', owner: 1, type: 'ARCHER', x: 3, y: 5 }),
    makeUnit({ id: 'C1', owner: 1, type: 'CAVALRY', x: 4, y: 5 }),
  ],
  bases: [P(3, 0), P(3, 6)],
};

describe('complete match regressions', () => {
  it('card king kill (HEAVY_STRIKE then ASSAULT over two own turns)', () => {
    let s = battle([{ id: 'I', owner: 0, type: 'INFANTRY', x: 6, y: 5 }], {
      hands: [['HEAVY_STRIKE', 'ASSAULT'], []],
    });
    s = step(s, play(s, 'HEAVY_STRIKE', 'EXCLUSIVE', { attackerId: 'I', targetId: 'K1' })).state;
    expect(s.units.find((u) => u.id === 'K1')?.hp).toBe(1);
    s = pass(s).state;
    s = pass(s).state;
    const r = step(s, play(s, 'ASSAULT', 'EXCLUSIVE', { attackerId: 'I', targetId: 'K1' }));
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
    expect(r.events.at(-1)?.type).toBe('GAME_FINISHED');
    const after = applyAction(r.state, RULES, { type: 'END_TURN', seat: 0 });
    expect(after.ok ? null : after.error.code).toBe('GAME_FINISHED');
  });

  it('charge base capture after a MOBILIZE approach', () => {
    let s = battle([{ id: 'C', owner: 0, type: 'CAVALRY', x: 5, y: 1 }], {
      hands: [['MOBILIZE', 'CAVALRY_CHARGE'], []],
      bases: [P(0, 0), P(5, 6)],
    });
    s = step(s, play(s, 'MOBILIZE', 'EXCLUSIVE', { unitId: 'C', destination: P(5, 3) })).state;
    s = pass(pass(s).state).state;
    const r = step(
      s,
      play(s, 'CAVALRY_CHARGE', 'EXCLUSIVE', { unitId: 'C', destination: P(5, 6), targetId: null }),
    );
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
  });

  it('volley focus fire kills a full-HP infantry', () => {
    const s = battle(
      [
        { id: 'A1', owner: 0, type: 'ARCHER', x: 2, y: 1 },
        { id: 'A2', owner: 0, type: 'ARCHER', x: 4, y: 1 },
        { id: 't', owner: 1, type: 'INFANTRY', x: 3, y: 3 },
      ],
      { hands: [['ARROW_VOLLEY'], []] },
    );
    const r = step(
      s,
      play(s, 'ARROW_VOLLEY', 'EXCLUSIVE', {
        attacks: [
          { attackerId: 'A1', targetId: 't' },
          { attackerId: 'A2', targetId: 't' },
        ],
      }),
    );
    expect(r.state.units.find((u) => u.id === 't')).toBeUndefined();
  });

  it('shield blocks damage (no HP progress) and expires at the holder’s next turn', () => {
    let s = battle(
      [
        { id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 3 },
        { id: 'e', owner: 1, type: 'INFANTRY', x: 3, y: 4 },
      ],
      { hands: [['FORTIFY'], []] },
    );
    s = step(s, play(s, 'FORTIFY', 'EXCLUSIVE', { unitId: 'I' })).state;
    s = pass(s).state;
    const hit = step(s, { type: 'BASIC_ATTACK', seat: 1, unitId: 'e', targetId: 'I' });
    const unitI = hit.state.units.find((u) => u.id === 'I');
    expect(unitI).toMatchObject({ hp: 4, shield: 1 });
    expect(hit.state.turn.hadProgressThisTurn).toBe(false);
    const next = pass(hit.state);
    expect(next.events).toContainEqual({ type: 'SHIELD_EXPIRED', unitId: 'I', expiredShield: 1 });
    expect(next.state.units.find((u) => u.id === 'I')?.shield).toBe(0);
  });

  it('deck exhaustion: the discard pile is reshuffled and conservation holds', () => {
    let s = battle([], { deckSizes: [3, 3] });
    const seen: string[] = [];
    for (let t = 0; t < 6; t += 1) {
      const r = pass(s);
      seen.push(...types(r.events));
      s = r.state;
      for (const seat of [0, 1] as const)
        expect(validateCardConservation(s.players[seat], RULES, seat)).toEqual([]);
    }
    expect(seen).toContain('DECK_SHUFFLED');
  });

  it('no-progress draw after 20 passive turns from battle start', () => {
    let s = createBattleOk(SETUP);
    let last: GameEvent[] = [];
    for (let t = 0; t < 20; t += 1) {
      const r = pass(s);
      s = r.state;
      last = r.events;
    }
    expect(s.result).toEqual({ kind: 'DRAW', reason: 'DRAW_NO_PROGRESS' });
    expect(s.turn.turnNumber).toBe(20);
    expect(last.at(-1)?.type).toBe('GAME_FINISHED');
  });

  it('AFK loss after three consecutive timeouts without action', () => {
    let s = createBattleOk(SETUP);
    for (let k = 0; k < 3 && s.result === null; k += 1) {
      const t = applyTimeout(s, RULES, {
        type: 'TIMEOUT',
        matchId: s.matchId,
        turnNumber: s.turn.turnNumber,
        seat: 0,
      });
      if (!t.ok) throw new Error(t.error.code);
      s = t.state;
      if (s.result === null) s = pass(s).state;
    }
    expect(s.result).toEqual({ kind: 'WIN', winner: 1, reason: 'AFK' });
  });

  it('surrender mid-match', () => {
    let s = createBattleOk(SETUP);
    s = pass(s).state;
    const r = step(s, { type: 'SURRENDER', seat: 0 });
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 1, reason: 'SURRENDER' });
  });
});

function createBattleOk(setup: BattleSetup): GameState {
  const r = createBattle(RULES, setup);
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
}

/** Deterministic random legal play. Returns the event log for replay comparison. */
function randomMatch(seed: number, maxSteps: number): { final: GameState; log: string } {
  let s = createBattleOk({ ...SETUP, seed });
  let rng = nextUint32(seed ^ 0x5bd1e995).state;
  const pick = <T>(xs: readonly T[]): T => {
    const r = randomInt(rng, xs.length);
    rng = r.state;
    return xs[r.value] as T;
  };
  const log: string[] = [];
  const conversionsPerTurn = new Map<number, number>();
  for (let i = 0; i < maxSteps && s.result === null; i += 1) {
    const seat = s.turn.activeSeat;
    const before = snapshot(s);
    // Phase 1B.1: every few steps, a malformed action must be rejected safely.
    if (i % 3 === 0) {
      const bad = pick(malformedActions(s));
      let rejected: ReturnType<typeof applyAction> | undefined;
      expect(() => {
        rejected = applyAction(s, RULES, bad);
      }).not.toThrow();
      expect(rejected?.ok).toBe(false);
      expect(rejected?.state).toBe(s);
      expect(rejected?.events).toEqual([]);
      expect(snapshot(s)).toBe(before); // RNG, AP, hand, board, version untouched
    }
    let action: unknown;
    let timeout = false;
    if (s.turn.phase === 'DISCARD') {
      const hand = s.players[seat].hand;
      action = {
        type: 'SELECT_DISCARDS',
        seat,
        cardInstanceIds: hand.slice(-(hand.length - RULES.turn.handLimit)).map((c) => c.id),
      };
    } else {
      const roll = pick([0, 1, 2, 3, 3, 3, 4, 5]);
      const own = s.units.filter((u) => u.owner === seat);
      if (roll === 0) action = { type: 'END_TURN', seat };
      else if (roll === 1) {
        timeout = true;
        action = { type: 'TIMEOUT', matchId: s.matchId, turnNumber: s.turn.turnNumber, seat };
      } else if (roll === 2 && i % 97 === 96)
        action = { type: 'SURRENDER', seat: pick([0, 1] as const) };
      else if (roll === 3) {
        const cards = getPlayableCards(s, RULES, seat);
        const plays = cards.flatMap((c) =>
          (['EXCLUSIVE', 'GENERIC'] as const).flatMap((m) =>
            enumerateLegalCardPlays(s, RULES, seat, c.id, m),
          ),
        );
        const conv = cards.filter(
          (c) => c.definitionId === 'ARROW_VOLLEY' || c.definitionId === 'CAVALRY_CHARGE',
        );
        const options: unknown[] = [
          ...plays,
          ...conv.map((c) => ({ type: 'TACTICAL_CONVERSION', seat, cardInstanceId: c.id })),
        ];
        action = options.length > 0 ? pick(options) : { type: 'END_TURN', seat };
      } else {
        const u = pick(own);
        const moves = getExecutableMoves(s, RULES, seat, u.id);
        const targets = getExecutableAttackTargets(s, RULES, seat, u.id);
        if (roll === 4 && moves.length > 0)
          action = { type: 'BASIC_MOVE', seat, unitId: u.id, destination: pick(moves) };
        else if (targets.length > 0)
          action = { type: 'BASIC_ATTACK', seat, unitId: u.id, targetId: pick(targets).id };
        else action = { type: 'END_TURN', seat };
      }
    }
    const r = timeout ? applyTimeout(s, RULES, action) : applyAction(s, RULES, action);
    expect(snapshot(s)).toBe(before); // input never mutated
    if (!r.ok) {
      // only conversions picked without a legal draw/second use may fail; never a broken state
      expect(['CONVERSION_ALREADY_USED', 'NO_CARD_TO_DRAW']).toContain(r.error.code);
      expect(r.state).toBe(s);
      continue;
    }
    const issues = validateGameState(r.state, RULES);
    expect(issues, JSON.stringify(action)).toEqual([]);
    expect(r.state.stateVersion).toBe(s.stateVersion + 1);
    const finishedIdx = r.events.findIndex((e) => e.type === 'GAME_FINISHED');
    if (finishedIdx >= 0) expect(finishedIdx).toBe(r.events.length - 1);
    expect(finishedIdx >= 0).toBe(r.state.result !== null); // s.result is null inside the loop
    // Phase 1B.1 invariants
    if (r.state.turn.phase === 'DISCARD') expect(r.state.turn.actionPoints).toBe(0);
    const ids0 = allCardIds(r.state, 0);
    const ids1 = allCardIds(r.state, 1);
    expect(new Set([...ids0, ...ids1]).size).toBe(60);
    const conv = r.events.filter((e) => e.type === 'TACTICAL_CONVERTED').length;
    const tn = s.turn.turnNumber;
    conversionsPerTurn.set(tn, (conversionsPerTurn.get(tn) ?? 0) + conv);
    expect(conversionsPerTurn.get(tn) ?? 0).toBeLessThanOrEqual(1);
    for (const viewer of [0, 1] as const) {
      const json = JSON.stringify(projectEventsForPlayer(r.events, viewer));
      for (const id of viewer === 0 ? ids1 : ids0) expect(json).not.toContain(id);
    }
    log.push(types(r.events).join(','));
    s = r.state;
  }
  return { final: s, log: log.join('\n') };
}

const allCardIds = (s: GameState, seat: 0 | 1) =>
  [...s.players[seat].deck, ...s.players[seat].hand, ...s.players[seat].discardPile].map(
    (c) => c.id,
  );

/** Malformed / illegal player inputs that must always be rejected without side effects. */
function malformedActions(s: GameState): unknown[] {
  const seat = s.turn.activeSeat;
  const card = s.players[seat].hand[0]?.id ?? 'none';
  const sparse = new Array(2);
  sparse[1] = { unitId: 'x', destination: { x: 0, y: 0 } };
  return [
    { type: 'PLAY_CARD', seat, cardInstanceId: card, mode: 'EXCLUSIVE', params: { moves: sparse } },
    { type: 'PLAY_CARD', seat, cardInstanceId: card, mode: 'EXCLUSIVE', params: null },
    { type: 'SELECT_DISCARDS', seat, cardInstanceIds: new Array(1) },
    { type: 'END_TURN', seat, actionPoints: 5 },
    { type: 'END_TURN', seat: seat === 0 ? 1 : 0 },
    { type: 'TIMEOUT', matchId: s.matchId, turnNumber: s.turn.turnNumber, seat },
    { type: 'BASIC_ATTACK', seat, unitId: 'ghost', targetId: 'ghost' },
    new Array(3),
    'END_TURN',
    null,
  ];
}

const STATS: string[] = [];
describe('invariant sequences (fixed seeds)', () => {
  it.each([1, 2, 3, 4, 5, 6])(
    'seed %i: every step keeps all invariants and replays identically',
    (seed) => {
      const a = randomMatch(seed, 160);
      const b = randomMatch(seed, 160);
      expect(snapshot(b.final)).toBe(snapshot(a.final));
      expect(b.log).toBe(a.log);
      STATS.push(a.log);
    },
  );
  it('the sequences exercise cards, turns and endings', () => {
    const all = STATS.join('\n');
    for (const t of [
      'CARD_PLAYED',
      'TACTICAL_CONVERTED',
      'TURN_TIMED_OUT',
      'CARDS_DISCARDED',
      'UNIT_ATTACKED',
      'UNIT_MOVED',
      'SHIELD_GRANTED',
      'GAME_FINISHED',
    ]) {
      expect(all, t).toContain(t);
    }
  });
});

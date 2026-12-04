/**
 * Phase 1C — H. player state / event projection privacy, metadata leakage,
 * and the AI information boundary.
 */
import { describe, expect, it } from 'vitest';
import {
  createAgentContext,
  projectEventsForPlayer,
  projectPlayerState,
  type MatchEvent,
  type MatchState,
} from '../../../src/game';
import { RULES, snapshot } from '../helpers';
import {
  DEPLOYMENT_TIMEOUT,
  REVEAL_COMPLETE,
  act,
  lock,
  newMatch,
  place,
  preset,
  run,
  sys,
} from './match-helpers';

const VIEWERS = [0, 1, 'SPECTATOR', 2, -1, '0', null, undefined, { seat: 0 }] as const;

/** Every string that identifies seat `seat`'s secret formation (ids). */
function secretIds(s: MatchState, seat: 0 | 1): string[] {
  if (s.kind !== 'DEPLOYMENT') return [];
  return s.deployments[seat].units.map((u) => u.id);
}

describe('H. DEPLOYMENT projection', () => {
  const build = () =>
    run(newMatch().state, [
      place(0, 'KING', 1, 0),
      place(0, 'CAVALRY', 0, 1),
      preset(1, 'CAVALRY_RUSH'),
      lock(1),
    ]);

  it('the owner sees its formation, budget, counts, king / candidate base and both lock flags', () => {
    const { state } = build();
    const v = projectPlayerState(state, RULES, 0);
    if (v.phase !== 'DEPLOYMENT' || v.own === null) throw new Error('expected own deployment view');
    expect(v.locked).toEqual([false, true]);
    expect(v.own).toMatchObject({
      seat: 0,
      unitCount: 2,
      usedBudget: 4,
      remainingBudget: 16,
      budget: 20,
      kingPosition: { x: 1, y: 0 },
      candidateBase: { x: 1, y: 0 },
      locked: false,
      counts: { KING: 1, INFANTRY: 0, ARCHER: 0, CAVALRY: 1 },
    });
  });

  it('the opponent / spectator / invalid viewers see nothing of a secret formation', () => {
    const { state } = build();
    for (const viewer of VIEWERS) {
      const v = projectPlayerState(state, RULES, viewer);
      if (v.phase !== 'DEPLOYMENT') throw new Error('expected DEPLOYMENT');
      const json = JSON.stringify(v);
      const hidden =
        viewer === 0
          ? secretIds(state, 1)
          : viewer === 1
            ? secretIds(state, 0)
            : [...secretIds(state, 0), ...secretIds(state, 1)];
      for (const id of hidden) expect(json).not.toContain(id);
      expect(json).not.toContain(String(state.seed));
      expect(json).not.toMatch(/stateVersion|unitIdCounter|seed|rng/i);
      if (viewer !== 0 && viewer !== 1) expect(v.own).toBeNull();
    }
  });

  it('non-interference: two different secret enemy formations give the identical own view', () => {
    const a = run(newMatch().state, [
      place(0, 'KING', 3, 0),
      preset(1, 'DEFENSIVE'),
      place(0, 'ARCHER', 2, 1),
    ]).state;
    // a much longer enemy edit history, different units, removes and moves
    let b: MatchState = newMatch().state;
    b = act(b, place(0, 'KING', 3, 0)).state;
    b = run(b, [
      preset(1, 'CAVALRY_RUSH'),
      preset(1, 'BALANCED'),
      { type: 'CLEAR_DEPLOYMENT', seat: 1 },
      place(1, 'ARCHER', 0, 5),
      place(1, 'ARCHER', 1, 5),
    ]).state;
    b = act(b, place(0, 'ARCHER', 2, 1)).state;
    for (const viewer of [0, 'SPECTATOR'] as const) {
      expect(snapshot(projectPlayerState(b, RULES, viewer))).toBe(
        snapshot(projectPlayerState(a, RULES, viewer)),
      );
    }
    // own unit ids do not depend on how many edits the opponent made
    if (a.kind !== 'DEPLOYMENT' || b.kind !== 'DEPLOYMENT') throw new Error('expected DEPLOYMENT');
    expect(b.deployments[0].units.map((u) => u.id)).toEqual(
      a.deployments[0].units.map((u) => u.id),
    );
  });

  it('secret edit events reach only the owner; the opponent gets only DEPLOYMENT_LOCKED', () => {
    const { state, events } = build();
    const toSeat0 = projectEventsForPlayer(events, 0);
    expect(toSeat0.map((e) => e.type)).toEqual([
      'UNIT_DEPLOYED',
      'UNIT_DEPLOYED',
      'DEPLOYMENT_LOCKED',
    ]);
    const toSeat1 = projectEventsForPlayer(events, 1);
    expect(toSeat1.map((e) => e.type)).toEqual(['FORMATION_PRESET_APPLIED', 'DEPLOYMENT_LOCKED']);
    for (const id of secretIds(state, 0)) expect(JSON.stringify(toSeat1)).not.toContain(id);
    const spect = projectEventsForPlayer(events, 'SPECTATOR');
    expect(spect).toEqual([{ type: 'DEPLOYMENT_LOCKED', seat: 1 }]);
    // timeout: auto-completion details only to the owner
    const t = sys(state, DEPLOYMENT_TIMEOUT());
    const opp = projectEventsForPlayer(t.events, 1).map((e) => e.type);
    expect(opp).not.toContain('DEPLOYMENT_AUTO_COMPLETED');
    expect(projectEventsForPlayer(t.events, 0).map((e) => e.type)).toContain(
      'DEPLOYMENT_AUTO_COMPLETED',
    );
  });

  it('unknown event types are dropped (fail-closed), never forwarded raw', () => {
    const fake = { type: 'SECRET_DEBUG_DUMP', seed: 123, units: [] } as unknown as MatchEvent;
    expect(projectEventsForPlayer([fake], 0)).toEqual([]);
    expect(projectEventsForPlayer([fake], 'SPECTATOR')).toEqual([]);
  });
});

describe('H. REVEAL / BATTLE / FINISHED projection', () => {
  const revealed = () =>
    sys(
      run(newMatch().state, [preset(0, 'BALANCED'), lock(0), place(1, 'KING', 2, 6)]).state,
      DEPLOYMENT_TIMEOUT(),
    );

  it('REVEAL: full board, bases, first seat, armies — but no seed, rng, decks or edit history', () => {
    const r = revealed();
    const s = r.state;
    if (s.kind !== 'REVEAL') throw new Error('expected REVEAL');
    for (const viewer of VIEWERS) {
      const v = projectPlayerState(s, RULES, viewer);
      if (v.phase !== 'REVEAL') throw new Error('expected REVEAL view');
      expect(v.units).toHaveLength(s.units.length);
      expect(v.bases).toEqual(s.bases);
      expect(v.firstSeat).toBe(s.firstSeat);
      expect(v.publicVersion).toBe(0);
      const json = JSON.stringify(v);
      expect(json).not.toMatch(/seed|rng|revision|unitIdCounter|hand|deck/i);
    }
    const toAll = projectEventsForPlayer(r.events, 'SPECTATOR').map((e) => e.type);
    expect(toAll).toEqual([
      'DEPLOYMENT_TIMED_OUT',
      'DEPLOYMENT_LOCKED',
      'FORMATIONS_REVEALED',
      'BASES_INITIALIZED',
      'FIRST_SEAT_SELECTED',
    ]);
  });

  it('BATTLE: own hand with ids; opponent hand count only; no deck order, rng or seed', () => {
    const b = sys(revealed().state, REVEAL_COMPLETE());
    const s = b.state;
    if (s.kind !== 'BATTLE') throw new Error('expected BATTLE');
    for (const viewer of [0, 1] as const) {
      const other = viewer === 0 ? 1 : 0;
      const v = projectPlayerState(s, RULES, viewer);
      if (v.phase !== 'BATTLE' || v.own === null) throw new Error('expected own battle view');
      expect(v.own.hand).toEqual(s.battle.players[viewer].hand);
      expect(v.seats[other].handCount).toBe(s.battle.players[other].hand.length);
      expect(v.seats[viewer].deckCount).toBe(s.battle.players[viewer].deck.length);
      const json = JSON.stringify(v);
      const p = s.battle.players[other];
      for (const c of [...p.hand, ...p.deck, ...p.discardPile]) expect(json).not.toContain(c.id);
      for (const c of s.battle.players[viewer].deck) expect(json).not.toContain(c.id); // own deck order hidden
      expect(json).not.toMatch(/rngState|seed/);
    }
    const spect = JSON.stringify(projectPlayerState(s, RULES, 'SPECTATOR'));
    for (const p of s.battle.players)
      for (const c of [...p.hand, ...p.deck]) expect(spect).not.toContain(c.id);
    // battle draw events: only counts for the opponent
    const opp = projectEventsForPlayer(b.events, s.battle.firstSeat === 0 ? 1 : 0);
    expect(opp.some((e) => e.type === 'CARDS_DRAWN_COUNT')).toBe(true);
  });

  it('FINISHED keeps the conservative policy (hidden cards stay hidden)', () => {
    const b = sys(revealed().state, REVEAL_COMPLETE()).state;
    const f = act(b, { type: 'SURRENDER', seat: 1 }).state;
    if (f.kind !== 'FINISHED') throw new Error('expected FINISHED');
    const v = projectPlayerState(f, RULES, 0);
    if (v.phase !== 'FINISHED') throw new Error('expected FINISHED view');
    expect(v.result).toEqual({ kind: 'WIN', winner: 0, reason: 'SURRENDER' });
    const json = JSON.stringify(v);
    for (const c of [...f.battle.players[1].hand, ...f.battle.players[1].deck])
      expect(json).not.toContain(c.id);
  });

  it('projection is an allowlist copy: no shared objects, input untouched, deterministic', () => {
    const s = revealed().state;
    const before = snapshot(s);
    const a = projectPlayerState(s, RULES, 0);
    expect(projectPlayerState(s, RULES, 0)).toEqual(a);
    expect(snapshot(s)).toBe(before);
    if (a.phase !== 'REVEAL' || s.kind !== 'REVEAL') throw new Error('expected REVEAL');
    expect(a.units[0]).not.toBe(s.units[0]);
    // a future internal field is not exposed
    const extended = { ...s, secretNote: 'leak' } as MatchState;
    expect(JSON.stringify(projectPlayerState(extended, RULES, 0))).not.toContain('leak');
  });
});

describe('AI information boundary', () => {
  it('the agent gets only its own view; legal deployment actions ignore the opponent', () => {
    const a = run(newMatch().state, [place(0, 'KING', 3, 0), preset(1, 'DEFENSIVE')]).state;
    const b = run(newMatch().state, [
      place(0, 'KING', 3, 0),
      preset(1, 'CAVALRY_RUSH'),
      lock(1),
    ]).state;
    const ca = createAgentContext(a, RULES, 0);
    const cb = createAgentContext(b, RULES, 0);
    expect(cb.legalActions).toEqual(ca.legalActions);
    expect(JSON.stringify(ca)).not.toMatch(/seed|unitIdCounter/);
    for (const id of secretIds(a, 1)) expect(JSON.stringify(ca)).not.toContain(id);
    expect(ca.legalActions.length).toBeGreaterThan(10);
  });

  it('battle context: every legal action is accepted; no hidden opponent data', () => {
    const s = sys(sys(newMatch().state, DEPLOYMENT_TIMEOUT()).state, REVEAL_COMPLETE()).state;
    if (s.kind !== 'BATTLE') throw new Error('expected BATTLE');
    const seat = s.battle.turn.activeSeat;
    const ctx = createAgentContext(s, RULES, seat);
    expect(ctx.legalActions.map((x) => x.type)).toContain('END_TURN');
    for (const x of ctx.legalActions) act(s, x); // all legal (act asserts success)
    const other = seat === 0 ? 1 : 0;
    const json = JSON.stringify(ctx);
    for (const c of [...s.battle.players[other].hand, ...s.battle.players[other].deck])
      expect(json).not.toContain(c.id);
    expect(createAgentContext(s, RULES, other).legalActions.map((x) => x.type)).toEqual([
      'SURRENDER',
    ]);
  });
});

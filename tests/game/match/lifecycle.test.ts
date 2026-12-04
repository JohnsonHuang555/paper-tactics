/**
 * Phase 1C — match lifecycle: initialization (A), deployment actions (C),
 * manual auto-complete (D), deployment timeout (E), reveal (F), battle
 * transition (G). Each successful transition: valid MatchState, version + 1.
 */
import { describe, expect, it } from 'vitest';
import {
  applyMatchAction,
  getMatchStateVersion,
  validateMatchState,
  type DeploymentMatchState,
  type MatchState,
  type Unit,
} from '../../../src/game';
import { RULES, must, snapshot } from '../helpers';
import {
  DEPLOYMENT_TIMEOUT,
  MATCH_ID,
  REVEAL_COMPLETE,
  act,
  lock,
  newMatch,
  place,
  preset,
  rejectAction,
  run,
  sys,
  types,
} from './match-helpers';

const dep = (s: MatchState): DeploymentMatchState => {
  if (s.kind !== 'DEPLOYMENT') throw new Error(`expected DEPLOYMENT, got ${s.kind}`);
  return s;
};
const own = (s: MatchState, seat: 0 | 1): readonly Unit[] => dep(s).deployments[seat].units;
const unitOf = (s: MatchState, seat: 0 | 1, type: string) =>
  must(own(s, seat).find((u) => u.type === type));

describe('A. match initialization', () => {
  it('starts in DEPLOYMENT, version 0, empty formations, no bases / first seat / decks', () => {
    const { state, events } = newMatch();
    expect(state.kind).toBe('DEPLOYMENT');
    expect(state.stateVersion).toBe(0);
    expect(
      state.deployments.map((d) => [d.units.length, d.locked, d.unitIdCounter, d.revision]),
    ).toEqual([
      [0, false, 0, 0],
      [0, false, 0, 0],
    ]);
    expect(Object.keys(state).sort()).toEqual(
      [
        'deployments',
        'engineRandomVersion',
        'kind',
        'matchId',
        'rulesetVersion',
        'seed',
        'stateVersion',
      ].sort(),
    );
    expect(validateMatchState(state, RULES)).toEqual([]);
    expect(types(events)).toEqual(['MATCH_CREATED', 'DEPLOYMENT_STARTED']);
    expect(JSON.stringify(events)).not.toContain(String(state.seed));
  });
  it('same seed → identical; invalid inputs rejected', () => {
    expect(snapshot(newMatch(5).state)).toBe(snapshot(newMatch(5).state));
    expect(() => newMatch(-1)).toThrow();
    expect(() => newMatch(2 ** 32)).toThrow();
    expect(() => newMatch(1, '')).toThrow();
  });
});

describe('C. deployment actions', () => {
  it('place, move, remove (budget refunded), clear — only for the acting seat', () => {
    let s: MatchState = newMatch().state;
    s = act(s, place(0, 'CAVALRY', 0, 1)).state;
    const cav = unitOf(s, 0, 'CAVALRY');
    expect(cav).toMatchObject({ owner: 0, hp: 3, maxHp: 3, shield: 0, position: { x: 0, y: 1 } });
    expect(cav.id).toMatch(/^u0-[0-9a-f]{8}$/);
    // move is free (no battle movement rules): cavalry to the back row corner
    const moved = act(s, {
      type: 'MOVE_DEPLOYED_UNIT',
      seat: 0,
      unitId: cav.id,
      position: { x: 6, y: 0 },
    });
    expect(unitOf(moved.state, 0, 'CAVALRY')).toMatchObject({
      id: cav.id,
      position: { x: 6, y: 0 },
    });
    expect(types(moved.events)).toEqual(['DEPLOYED_UNIT_MOVED']);
    s = moved.state;
    // fill the budget, then removing refunds it
    s = run(s, [
      place(0, 'CAVALRY', 1, 1),
      place(0, 'CAVALRY', 2, 1),
      place(0, 'CAVALRY', 3, 1),
      place(0, 'ARCHER', 4, 1),
    ]).state;
    rejectAction(s, place(0, 'ARCHER', 5, 1), 'ARMY_LIMIT_EXCEEDED'); // 22 > 20
    s = act(s, { type: 'REMOVE_DEPLOYED_UNIT', seat: 0, unitId: cav.id }).state;
    s = act(s, place(0, 'ARCHER', 5, 1)).state; // 18 again → fits
    expect(own(s, 1)).toEqual([]); // the other seat is never touched
    const cleared = act(s, { type: 'CLEAR_DEPLOYMENT', seat: 0 });
    expect(own(cleared.state, 0)).toEqual([]);
    expect(dep(cleared.state).deployments[0].revision).toBe(dep(s).deployments[0].revision + 1);
  });

  it('illegal placements are rejected with no side effects (no id consumed)', () => {
    const s = newMatch().state;
    rejectAction(s, place(0, 'ARCHER', 3, 2), 'OUTSIDE_DEPLOYMENT_AREA');
    rejectAction(s, place(0, 'ARCHER', 3, 5), 'OUTSIDE_DEPLOYMENT_AREA'); // enemy rows
    rejectAction(s, place(1, 'ARCHER', 3, 1), 'OUTSIDE_DEPLOYMENT_AREA');
    rejectAction(s, place(0, 'KING', 3, 1), 'KING_ROW_REQUIRED');
    rejectAction(s, place(1, 'KING', 3, 5), 'KING_ROW_REQUIRED');
    const one = act(s, place(0, 'ARCHER', 3, 1)).state;
    rejectAction(one, place(0, 'INFANTRY', 3, 1), 'DESTINATION_OCCUPIED');
    expect(dep(one).deployments[0].unitIdCounter).toBe(1);
    const k = act(act(one, place(0, 'KING', 0, 0)).state, place(0, 'INFANTRY', 1, 0)).state;
    rejectAction(k, place(0, 'KING', 2, 0), 'ARMY_LIMIT_EXCEEDED'); // second king
    // 5th infantry
    const fourInf = run(
      newMatch().state,
      [0, 1, 2, 3].map((x) => place(0, 'INFANTRY', x, 1)),
    ).state;
    rejectAction(fourInf, place(0, 'INFANTRY', 4, 1), 'ARMY_LIMIT_EXCEEDED');
  });

  it('king slot is reserved: ≤ 6 others without a king, so a king-row cell always stays free', () => {
    const six = run(newMatch().state, [
      place(0, 'INFANTRY', 0, 0),
      place(0, 'INFANTRY', 1, 0),
      place(0, 'INFANTRY', 2, 0),
      place(0, 'ARCHER', 3, 0),
      place(0, 'ARCHER', 4, 0),
      place(0, 'ARCHER', 5, 0),
    ]).state; // 18 pts, 6 others; (6,0) is the last free king-row cell
    rejectAction(six, place(0, 'ARCHER', 6, 0), 'ARMY_LIMIT_EXCEEDED'); // a 7th other unit
    rejectAction(six, place(0, 'ARCHER', 6, 1), 'ARMY_LIMIT_EXCEEDED');
    // On a 7-wide king row, "≤ 6 others" already guarantees a free cell; the
    // validator also checks the cell explicitly (see army-and-autofill.test.ts).
    const withKing = act(six, place(0, 'KING', 6, 0));
    expect(validateMatchState(withKing.state, RULES)).toEqual([]);
    const done = act(withKing.state, lock(0));
    expect(dep(done.state).deployments[0].locked).toBe(true);
  });

  it('moving / removing: own units only; unknown and enemy ids give the same answer', () => {
    let s: MatchState = newMatch().state;
    s = act(s, place(1, 'ARCHER', 1, 5)).state;
    const enemy = unitOf(s, 1, 'ARCHER');
    rejectAction(
      s,
      { type: 'MOVE_DEPLOYED_UNIT', seat: 0, unitId: enemy.id, position: { x: 1, y: 1 } },
      'UNIT_NOT_FOUND',
    );
    rejectAction(s, { type: 'REMOVE_DEPLOYED_UNIT', seat: 0, unitId: enemy.id }, 'UNIT_NOT_FOUND');
    rejectAction(
      s,
      { type: 'REMOVE_DEPLOYED_UNIT', seat: 0, unitId: 'u0-ffffffff' },
      'UNIT_NOT_FOUND',
    );
    s = act(s, place(0, 'KING', 3, 0)).state;
    const king = unitOf(s, 0, 'KING');
    rejectAction(
      s,
      { type: 'MOVE_DEPLOYED_UNIT', seat: 0, unitId: king.id, position: { x: 3, y: 1 } },
      'KING_ROW_REQUIRED',
    );
    rejectAction(
      s,
      { type: 'MOVE_DEPLOYED_UNIT', seat: 0, unitId: king.id, position: { x: 3, y: 0 } },
      'DESTINATION_OCCUPIED',
    );
    // the king may be removed and placed again while unlocked; a NEW id is issued
    const removed = act(s, { type: 'REMOVE_DEPLOYED_UNIT', seat: 0, unitId: king.id }).state;
    const again = unitOf(act(removed, place(0, 'KING', 2, 0)).state, 0, 'KING');
    expect(again.id).not.toBe(king.id);
  });

  it('preset replaces the formation atomically; lock is required to stop editing', () => {
    let s: MatchState = act(newMatch().state, place(0, 'ARCHER', 0, 1)).state;
    const p = act(s, preset(0, 'ARCHER_PRESSURE'));
    expect(own(p.state, 0).map((u) => u.type)).toEqual([
      'KING',
      'INFANTRY',
      'INFANTRY',
      'ARCHER',
      'ARCHER',
      'ARCHER',
      'ARCHER',
    ]);
    expect(dep(p.state).deployments[0].locked).toBe(false); // presets never lock
    expect(types(p.events)).toEqual(['FORMATION_PRESET_APPLIED']);
    s = act(p.state, lock(0)).state;
    for (const a of [
      place(0, 'CAVALRY', 0, 1),
      {
        type: 'MOVE_DEPLOYED_UNIT',
        seat: 0,
        unitId: unitOf(s, 0, 'KING').id,
        position: { x: 0, y: 0 },
      },
      { type: 'REMOVE_DEPLOYED_UNIT', seat: 0, unitId: unitOf(s, 0, 'KING').id },
      { type: 'CLEAR_DEPLOYMENT', seat: 0 },
      preset(0, 'BALANCED'),
      { type: 'AUTO_COMPLETE_DEPLOYMENT', seat: 0 },
      lock(0),
    ]) {
      rejectAction(s, a, 'DEPLOYMENT_ALREADY_LOCKED');
    }
  });

  it('lock needs a king; an under-spent army is locked exactly as placed', () => {
    const s = act(newMatch().state, place(0, 'ARCHER', 0, 1)).state;
    rejectAction(s, lock(0), 'KING_REQUIRED');
    const k = act(s, place(0, 'KING', 3, 0)).state;
    const l = act(k, lock(0));
    expect(own(l.state, 0)).toEqual(own(k, 0)); // 3 / 20 points, 2 units: no auto-fill
    expect(types(l.events)).toEqual(['DEPLOYMENT_LOCKED']);
  });

  it('battle actions and system commands are not accepted as deployment-phase player actions', () => {
    const s = newMatch().state;
    rejectAction(s, { type: 'END_TURN', seat: 0 }, 'INVALID_PHASE');
    rejectAction(s, { type: 'SURRENDER', seat: 0 }, 'INVALID_PHASE');
    rejectAction(s, DEPLOYMENT_TIMEOUT(), 'MALFORMED_ACTION');
    rejectAction(s, REVEAL_COMPLETE(), 'MALFORMED_ACTION');
  });
});

describe('D. manual auto-complete', () => {
  it('keeps units and ids, adds the deterministic completion, does not lock', () => {
    const s = act(newMatch().state, place(0, 'CAVALRY', 3, 0)).state; // centre of the king row taken
    const before = own(s, 0);
    const r = act(s, { type: 'AUTO_COMPLETE_DEPLOYMENT', seat: 0 });
    const after = own(r.state, 0);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.find((u) => u.type === 'KING')?.position).toEqual({ x: 2, y: 0 });
    expect(dep(r.state).deployments[0].locked).toBe(false);
    expect(types(r.events)).toEqual(['DEPLOYMENT_AUTO_COMPLETED']);
    // same own input → same types & cells, whatever the opponent did
    const other = act(
      act(newMatch().state, preset(1, 'CAVALRY_RUSH')).state,
      place(0, 'CAVALRY', 3, 0),
    ).state;
    const r2 = act(other, { type: 'AUTO_COMPLETE_DEPLOYMENT', seat: 0 });
    const cells = (us: readonly Unit[]) => us.map((u) => [u.type, u.position.x, u.position.y]);
    expect(cells(own(r2.state, 0))).toEqual(cells(after));
  });
  it('empty → BALANCED', () => {
    const r = act(newMatch().state, { type: 'AUTO_COMPLETE_DEPLOYMENT', seat: 1 });
    expect(own(r.state, 1).map((u) => [u.type, u.position.x, u.position.y])).toEqual([
      ['KING', 3, 6],
      ['INFANTRY', 2, 5],
      ['INFANTRY', 4, 5],
      ['ARCHER', 2, 6],
      ['ARCHER', 5, 6],
      ['CAVALRY', 0, 5],
      ['CAVALRY', 6, 5],
    ]);
  });
});

describe('E. deployment timeout', () => {
  it('both seats empty: both BALANCED, locked, revealed — one version step', () => {
    const s = newMatch().state;
    const r = sys(s, DEPLOYMENT_TIMEOUT());
    expect(r.state.kind).toBe('REVEAL');
    expect(types(r.events)).toEqual([
      'DEPLOYMENT_TIMED_OUT',
      'DEPLOYMENT_AUTO_COMPLETED',
      'DEPLOYMENT_LOCKED',
      'DEPLOYMENT_AUTO_COMPLETED',
      'DEPLOYMENT_LOCKED',
      'FORMATIONS_REVEALED',
      'BASES_INITIALIZED',
      'FIRST_SEAT_SELECTED',
    ]);
  });
  it('a locked seat is kept exactly; only the unlocked seat is completed', () => {
    let s: MatchState = newMatch().state;
    s = run(s, [
      place(0, 'KING', 1, 0),
      place(0, 'ARCHER', 2, 1),
      lock(0),
      place(1, 'INFANTRY', 3, 5),
    ]).state;
    const locked0 = own(s, 0);
    const partial1 = own(s, 1);
    const r = sys(s, DEPLOYMENT_TIMEOUT());
    if (r.state.kind !== 'REVEAL') throw new Error('expected REVEAL');
    expect(r.state.units.filter((u) => u.owner === 0)).toEqual(locked0);
    const s1 = r.state.units.filter((u) => u.owner === 1);
    expect(s1.slice(0, partial1.length)).toEqual(partial1);
    expect(s1.length).toBeGreaterThan(partial1.length);
    expect(r.events.filter((e) => e.type === 'DEPLOYMENT_AUTO_COMPLETED')).toHaveLength(1);
  });
  it('seat 1 completion does not depend on seat 0 (independent results)', () => {
    const a = sys(act(newMatch().state, preset(0, 'DEFENSIVE')).state, DEPLOYMENT_TIMEOUT());
    const b = sys(act(newMatch().state, preset(0, 'CAVALRY_RUSH')).state, DEPLOYMENT_TIMEOUT());
    if (a.state.kind !== 'REVEAL' || b.state.kind !== 'REVEAL') throw new Error('expected REVEAL');
    expect(a.state.units.filter((u) => u.owner === 1)).toEqual(
      b.state.units.filter((u) => u.owner === 1),
    );
  });
  it('stale, duplicate and wrong-match timeouts change nothing; not a player action', () => {
    const s = newMatch().state;
    rejectAction(s, DEPLOYMENT_TIMEOUT('other-match'), 'STALE_COMMAND', true);
    rejectAction(
      s,
      { type: 'DEPLOYMENT_TIMEOUT', matchId: MATCH_ID, phase: 'REVEAL' },
      'MALFORMED_ACTION',
      true,
    );
    rejectAction(s, { ...DEPLOYMENT_TIMEOUT(), extra: 1 }, 'MALFORMED_ACTION', true);
    const r = sys(s, DEPLOYMENT_TIMEOUT());
    rejectAction(r.state, DEPLOYMENT_TIMEOUT(), 'STALE_COMMAND', true); // duplicate, now in REVEAL
    rejectAction(s, DEPLOYMENT_TIMEOUT(), 'MALFORMED_ACTION'); // via the player API
  });
  it('deployment timeout is not battle AFK: counters 0, normal hand and AP', () => {
    const r = sys(sys(newMatch().state, DEPLOYMENT_TIMEOUT()).state, REVEAL_COMPLETE());
    if (r.state.kind !== 'BATTLE') throw new Error('expected BATTLE');
    const b = r.state.battle;
    expect(b.players.map((p) => p.consecutiveAfkTimeouts)).toEqual([0, 0]);
    expect(b.players[b.firstSeat].hand).toHaveLength(6);
    expect(b.players[b.firstSeat === 0 ? 1 : 0].hand).toHaveLength(4);
    expect(b.turn.actionPoints).toBe(1);
  });
});

describe('F. reveal', () => {
  const twoPresets = () =>
    run(newMatch().state, [preset(0, 'BALANCED'), preset(1, 'DEFENSIVE')]).state;

  it('one lock is not enough; the second lock reveals both at once', () => {
    let s = twoPresets();
    s = act(s, lock(0)).state;
    expect(s.kind).toBe('DEPLOYMENT');
    const r = act(s, lock(1));
    if (r.state.kind !== 'REVEAL') throw new Error('expected REVEAL');
    expect(r.state.units).toHaveLength(14);
    expect(r.state.bases).toEqual([
      { x: 3, y: 0 },
      { x: 3, y: 6 },
    ]);
    expect(r.state.revealVersion).toBe(r.state.stateVersion);
    expect(types(r.events)).toEqual([
      'DEPLOYMENT_LOCKED',
      'FORMATIONS_REVEALED',
      'BASES_INITIALIZED',
      'FIRST_SEAT_SELECTED',
    ]);
  });

  it('REVEAL accepts no deployment or battle action; first seat and bases are fixed', () => {
    const s = act(act(twoPresets(), lock(0)).state, lock(1)).state;
    for (const a of [place(0, 'ARCHER', 0, 1), lock(0), preset(1, 'BALANCED')])
      rejectAction(s, a, 'INVALID_PHASE');
    for (const a of [
      { type: 'END_TURN', seat: 0 },
      { type: 'BASIC_MOVE', seat: 0, unitId: 'x', destination: { x: 0, y: 1 } },
    ]) {
      rejectAction(s, a, 'INVALID_PHASE');
    }
    rejectAction(
      s,
      { type: 'TIMEOUT', matchId: MATCH_ID, turnNumber: 1, seat: 0 },
      'STALE_COMMAND',
      true,
    );
  });

  it('the first seat depends only on the seed (~50/50 over seeds)', () => {
    let zeros = 0;
    for (let seed = 1; seed <= 400; seed += 1) {
      const r = sys(newMatch(seed).state, DEPLOYMENT_TIMEOUT());
      if (r.state.kind !== 'REVEAL') throw new Error('expected REVEAL');
      if (r.state.firstSeat === 0) zeros += 1;
      // same seed, different armies → same first seat
      const other = sys(
        act(newMatch(seed).state, preset(0, 'CAVALRY_RUSH')).state,
        DEPLOYMENT_TIMEOUT(),
      );
      if (other.state.kind !== 'REVEAL') throw new Error('expected REVEAL');
      expect(other.state.firstSeat).toBe(r.state.firstSeat);
    }
    expect(zeros).toBeGreaterThan(160);
    expect(zeros).toBeLessThan(240);
  });
});

describe('G. battle transition', () => {
  it('REVEAL_COMPLETE starts the battle once: decks, hands, AP, same units / ids / bases, version continues', () => {
    const revealed = sys(
      act(
        act(act(newMatch().state, preset(0, 'BALANCED')).state, lock(0)).state,
        preset(1, 'ARCHER_PRESSURE'),
      ).state,
      DEPLOYMENT_TIMEOUT(),
    ).state;
    if (revealed.kind !== 'REVEAL') throw new Error('expected REVEAL');
    const r = sys(revealed, REVEAL_COMPLETE());
    if (r.state.kind !== 'BATTLE') throw new Error('expected BATTLE');
    const b = r.state.battle;
    expect(b.stateVersion).toBe(revealed.stateVersion + 1);
    expect(getMatchStateVersion(r.state)).toBe(revealed.stateVersion + 1);
    expect(b.units).toEqual(revealed.units);
    expect(b.bases).toEqual(revealed.bases);
    expect(b.firstSeat).toBe(revealed.firstSeat);
    for (const p of b.players)
      expect(p.deck.length + p.hand.length + p.discardPile.length).toBe(30);
    const first = b.firstSeat;
    const second = first === 0 ? 1 : 0;
    expect(b.players[first].hand).toHaveLength(6); // 4 + 2 on turn 1
    expect(b.players[second].hand).toHaveLength(4);
    expect(b.turn).toMatchObject({
      activeSeat: first,
      turnNumber: 1,
      actionPoints: 1,
      phase: 'ACTION',
    });
    expect(b.noProgressTurnCount).toBe(0);
    expect(types(r.events).slice(0, 2)).toEqual(['BATTLE_STARTED', 'DECK_INITIALIZED']);
    // duplicate REVEAL_COMPLETE: rejected, nothing re-initialized
    rejectAction(r.state, REVEAL_COMPLETE(), 'STALE_COMMAND', true);
    // the battle works with the existing rules; the second player's first turn has 2 AP
    const e = act(r.state, { type: 'END_TURN', seat: first });
    if (e.state.kind !== 'BATTLE') throw new Error('expected BATTLE');
    expect(e.state.battle.turn).toMatchObject({ activeSeat: second, actionPoints: 2 });
  });

  it('deployment edits are rejected in BATTLE; battle actions are delegated', () => {
    const b = sys(sys(newMatch().state, DEPLOYMENT_TIMEOUT()).state, REVEAL_COMPLETE()).state;
    rejectAction(b, place(0, 'ARCHER', 0, 1), 'INVALID_PHASE');
    const r = applyMatchAction(b, RULES, { type: 'SURRENDER', seat: 0 });
    expect(r.ok && r.state.kind).toBe('FINISHED');
    if (!r.ok) return;
    rejectAction(r.state, place(0, 'ARCHER', 0, 1), 'GAME_FINISHED');
    rejectAction(r.state, { type: 'END_TURN', seat: 0 }, 'GAME_FINISHED');
    expect(validateMatchState(r.state, RULES)).toEqual([]);
  });

  it('match version overflow is rejected', () => {
    // r0 + r1 = stateVersion (Phase 1C.1 F03 invariant).
    const m = newMatch().state;
    const d1 = { ...m.deployments[1], revision: Number.MAX_SAFE_INTEGER };
    const s = {
      ...m,
      stateVersion: Number.MAX_SAFE_INTEGER,
      deployments: [m.deployments[0], d1] as const,
    };
    rejectAction(s, place(0, 'ARCHER', 0, 1), 'STATE_VERSION_OVERFLOW');
    rejectAction(s, DEPLOYMENT_TIMEOUT(), 'STATE_VERSION_OVERFLOW', true);
  });
});

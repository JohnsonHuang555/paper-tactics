/**
 * Phase 1C — complete-match regressions A–F (create → deploy → reveal →
 * battle → finished), every one recorded and replayed.
 */
import { describe, expect, it } from 'vitest';
import {
  applyMatchAction,
  applyMatchSystemCommand,
  projectEventsForPlayer,
  projectPlayerState,
  recordStep,
  replayGame,
  serializeReplay,
  startReplay,
  validateMatchState,
  type MatchState,
  type ReplaySession,
} from '../../../src/game';
import { RULES, snapshot } from '../helpers';

type Session = ReplaySession;
const MID = 'scenario';

function start(seed: number): Session {
  const r = startReplay(RULES, { matchId: MID, seed });
  if (!r.ok) throw new Error('start failed');
  return r.session;
}
function act(s: Session, input: unknown, kind: 'ACTION' | 'SYSTEM' = 'ACTION'): Session {
  const r = recordStep(RULES, s, kind, input);
  if (!r.ok) throw new Error(`${JSON.stringify(input)} → ${r.error.code}: ${r.error.message}`);
  expect(validateMatchState(r.session.state, RULES)).toEqual([]);
  return r.session;
}
const sys = (s: Session, input: unknown) => act(s, input, 'SYSTEM');
const place = (seat: 0 | 1, unitType: string, x: number, y: number) => ({
  type: 'PLACE_UNIT',
  seat,
  unitType,
  position: { x, y },
});
const lock = (seat: 0 | 1) => ({ type: 'LOCK_DEPLOYMENT', seat });
const TIMEOUT = { type: 'DEPLOYMENT_TIMEOUT', matchId: MID, phase: 'DEPLOYMENT' };
const REVEAL_DONE = { type: 'REVEAL_COMPLETE', matchId: MID, phase: 'REVEAL' };

function battle(s: Session) {
  if (s.state.kind !== 'BATTLE' && s.state.kind !== 'FINISHED')
    throw new Error(`not in battle: ${s.state.kind}`);
  return s.state.battle;
}
const unitId = (s: Session, owner: 0 | 1, type: string, x: number, y: number) => {
  const u = battle(s).units.find(
    (v) => v.owner === owner && v.type === type && v.position.x === x && v.position.y === y,
  );
  if (u === undefined) throw new Error(`no ${type} at ${x},${y}`);
  return u.id;
};
/** End the active seat's turn (discarding the earliest cards if needed). */
function pass(s: Session): Session {
  const seat = battle(s).turn.activeSeat;
  let n = act(s, { type: 'END_TURN', seat });
  const b = battle(n);
  if (b.turn.phase === 'DISCARD') {
    const hand = b.players[seat].hand;
    n = act(n, {
      type: 'SELECT_DISCARDS',
      seat,
      cardInstanceIds: hand.slice(0, hand.length - RULES.turn.handLimit).map((c) => c.id),
    });
  }
  return n;
}
/** Play `seat`'s next own turn with `actions` (the other seat just passes). */
function ownTurn(s: Session, seat: 0 | 1, actions: (s: Session) => unknown[]): Session {
  let n = s;
  if (battle(n).turn.activeSeat !== seat) n = pass(n);
  for (const a of actions(n)) n = act(n, a);
  return battle(n).result === null ? pass(n) : n;
}
function expectReplays(s: Session) {
  const r = replayGame(JSON.parse(serializeReplay(s.record)), RULES);
  if (!r.ok) throw new Error(r.error.message);
  expect(snapshot(r.state)).toBe(snapshot(s.state));
  expect(JSON.stringify(r.events)).toBe(JSON.stringify(s.events));
}

describe('Scenario A — manual deployment to a king kill', () => {
  it('secret until both lock, simultaneous reveal, battle, KING_KILLED, replay identical', () => {
    let s = start(1001);
    // seat 0: two cavalry on the right flank; seat 1: a lone king in its corner
    s = act(s, place(0, 'KING', 3, 0));
    s = act(s, place(0, 'CAVALRY', 6, 1));
    s = act(s, place(0, 'CAVALRY', 5, 1));
    s = act(s, place(1, 'KING', 6, 6));
    s = act(s, lock(1));
    // seat 1 is locked, seat 0 still editing: seat 1 sees nothing of seat 0
    const v1 = JSON.stringify(projectPlayerState(s.state, RULES, 1));
    if (s.state.kind !== 'DEPLOYMENT') throw new Error('expected DEPLOYMENT');
    for (const u of s.state.deployments[0].units) expect(v1).not.toContain(u.id);
    s = act(s, lock(0));
    expect(s.state.kind).toBe('REVEAL');
    s = sys(s, REVEAL_DONE);
    // march C1 up the x = 6 file and C2 up x = 5, then attack the king
    const plan: [number, number][][] = [
      [[6, 1]],
      [
        [6, 2],
        [5, 1],
      ],
      [
        [6, 3],
        [5, 2],
      ],
      [
        [6, 4],
        [5, 3],
      ],
      [[5, 4]],
      [[5, 5]],
    ];
    for (const [i, moves] of plan.entries()) {
      s = ownTurn(s, 0, (n) => {
        const out: unknown[] = moves.map(([x, y]) => ({
          type: 'BASIC_MOVE',
          seat: 0,
          unitId: unitId(n, 0, 'CAVALRY', x, y),
          destination: { x, y: y + 1 },
        }));
        if (i >= 4) {
          out.unshift({
            type: 'BASIC_ATTACK',
            seat: 0,
            unitId: unitId(n, 0, 'CAVALRY', 6, 5),
            targetId: unitId(n, 1, 'KING', 6, 6),
          });
        }
        return out;
      });
    }
    for (let k = 0; k < 3 && battle(s).result === null; k += 1) {
      s = ownTurn(s, 0, (n) =>
        [
          {
            type: 'BASIC_ATTACK',
            seat: 0,
            unitId: unitId(n, 0, 'CAVALRY', 6, 5),
            targetId: unitId(n, 1, 'KING', 6, 6),
          },
          {
            type: 'BASIC_ATTACK',
            seat: 0,
            unitId: unitId(n, 0, 'CAVALRY', 5, 6),
            targetId: unitId(n, 1, 'KING', 6, 6),
          },
        ].slice(0, battle(n).units.some((u) => u.type === 'KING' && u.owner === 1) ? 2 : 0),
      );
    }
    expect(s.state.kind).toBe('FINISHED');
    expect(battle(s).result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
    expectReplays(s);
  });
});

describe('Scenario B — double deployment timeout', () => {
  it('one empty seat, one partial seat: both completed independently, partial units kept', () => {
    let s = start(2002);
    s = act(s, place(1, 'ARCHER', 0, 5));
    s = act(s, place(1, 'ARCHER', 1, 6));
    if (s.state.kind !== 'DEPLOYMENT') throw new Error('expected DEPLOYMENT');
    const partial = s.state.deployments[1].units;
    s = sys(s, TIMEOUT);
    if (s.state.kind !== 'REVEAL') throw new Error('expected REVEAL');
    const seat0 = s.state.units
      .filter((u) => u.owner === 0)
      .map((u) => [u.type, u.position.x, u.position.y]);
    expect(seat0).toEqual([
      ['KING', 3, 0],
      ['INFANTRY', 2, 1],
      ['INFANTRY', 4, 1],
      ['ARCHER', 2, 0],
      ['ARCHER', 5, 0],
      ['CAVALRY', 0, 1],
      ['CAVALRY', 6, 1],
    ]); // BALANCED
    expect(s.state.units.filter((u) => u.owner === 1).slice(0, 2)).toEqual(partial);
    s = sys(s, REVEAL_DONE);
    s = pass(s); // the battle runs normally
    expect(battle(s).turn.turnNumber).toBe(2);
    expectReplays(s);
  });
});

describe('Scenario C — manual underspending', () => {
  it('a locked 3-point army is kept exactly; only the other seat is auto-completed', () => {
    let s = start(3003);
    s = act(s, place(0, 'KING', 2, 0));
    s = act(s, place(0, 'ARCHER', 2, 1));
    s = act(s, lock(0));
    if (s.state.kind !== 'DEPLOYMENT') throw new Error('expected DEPLOYMENT');
    const locked = s.state.deployments[0].units;
    s = sys(s, TIMEOUT);
    if (s.state.kind !== 'REVEAL') throw new Error('expected REVEAL');
    expect(s.state.units.filter((u) => u.owner === 0)).toEqual(locked);
    expect(s.state.units.filter((u) => u.owner === 1)).toHaveLength(7);
    expect(s.events.filter((e) => e.type === 'DEPLOYMENT_AUTO_COMPLETED')).toHaveLength(1);
    expectReplays(s);
  });
});

describe('Scenario D — base capture of a moved king', () => {
  it('the base stays where the king was revealed; an enemy entering it wins', () => {
    let s = start(4004);
    s = act(s, place(0, 'KING', 3, 0));
    s = act(s, place(0, 'CAVALRY', 1, 1));
    s = act(s, place(1, 'KING', 1, 6)); // non-centre king → base (1,6)
    s = act(s, lock(0));
    s = act(s, lock(1));
    s = sys(s, REVEAL_DONE);
    expect(battle(s).bases[1]).toEqual({ x: 1, y: 6 });
    // seat 1 walks its king away from the base on its first turn
    s = ownTurn(s, 1, (n) => [
      {
        type: 'BASIC_MOVE',
        seat: 1,
        unitId: unitId(n, 1, 'KING', 1, 6),
        destination: { x: 2, y: 5 },
      },
    ]);
    expect(battle(s).bases[1]).toEqual({ x: 1, y: 6 }); // unchanged
    for (let y = 1; y <= 5 && battle(s).result === null; y += 1) {
      s = ownTurn(s, 0, (n) => [
        {
          type: 'BASIC_MOVE',
          seat: 0,
          unitId: unitId(n, 0, 'CAVALRY', 1, y),
          destination: { x: 1, y: y + 1 },
        },
      ]);
    }
    expect(battle(s).result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
    expectReplays(s);
  });
});

describe('Scenario E — hidden information end to end', () => {
  it('own view identical for two enemy formations; reveal opens both; draws stay private', () => {
    const mk = (enemy: unknown[]) => {
      let s = start(5005);
      s = act(s, place(0, 'KING', 3, 0));
      for (const a of enemy) s = act(s, a);
      s = act(s, place(0, 'INFANTRY', 3, 1));
      return s;
    };
    const a = mk([{ type: 'APPLY_FORMATION_PRESET', seat: 1, presetId: 'DEFENSIVE' }]);
    const b = mk([
      place(1, 'ARCHER', 0, 5),
      { type: 'CLEAR_DEPLOYMENT', seat: 1 },
      place(1, 'CAVALRY', 6, 5),
    ]);
    expect(snapshot(projectPlayerState(b.state, RULES, 0))).toBe(
      snapshot(projectPlayerState(a.state, RULES, 0)),
    );
    expect(JSON.stringify(projectEventsForPlayer(b.events, 0))).toBe(
      JSON.stringify(projectEventsForPlayer(a.events, 0)),
    );
    let s = sys(act(a, lock(0)), TIMEOUT);
    const rv = projectPlayerState(s.state, RULES, 0);
    if (rv.phase !== 'REVEAL') throw new Error('expected REVEAL');
    expect(rv.units.filter((u) => u.owner === 1)).toHaveLength(7); // now public
    s = sys(s, REVEAL_DONE);
    const opp = battle(s).firstSeat === 0 ? 1 : 0;
    const view = projectEventsForPlayer(s.events, opp);
    expect(
      view.filter((e) => e.type === 'CARDS_DRAWN').every((e) => 'seat' in e && e.seat === opp),
    ).toBe(true);
    const full: MatchState = s.state;
    const pv = projectPlayerState(full, RULES, opp) as unknown as Record<string, unknown>;
    expect(Object.keys(pv)).not.toContain('battle');
    expect(Object.keys(pv)).not.toContain('seed');
    expectReplays(s);
  });
});

describe('Scenario F — stale system commands', () => {
  it('duplicate / old deployment, reveal and turn timeouts never change the state', () => {
    let s = start(6006);
    s = sys(s, TIMEOUT);
    const expectStale = (cmd: unknown, code: string) => {
      const r = applyMatchSystemCommand(s.state, RULES, cmd);
      expect(r.ok ? 'OK' : r.error.code).toBe(code);
      expect(r.state).toBe(s.state);
    };
    expectStale(TIMEOUT, 'STALE_COMMAND');
    s = sys(s, REVEAL_DONE);
    expectStale(REVEAL_DONE, 'STALE_COMMAND');
    expectStale(TIMEOUT, 'STALE_COMMAND');
    const first = battle(s).turn;
    const oldTimeout = {
      type: 'TIMEOUT',
      matchId: MID,
      turnNumber: first.turnNumber,
      seat: first.activeSeat,
    };
    s = pass(s);
    expectStale(oldTimeout, 'STALE_TIMEOUT');
    expectStale({ ...oldTimeout, matchId: 'other' }, 'STALE_COMMAND');
    // players cannot forge any of them
    for (const cmd of [TIMEOUT, REVEAL_DONE, oldTimeout]) {
      const r = applyMatchAction(s.state, RULES, cmd);
      expect(r.ok ? 'OK' : r.error.code).toBe('MALFORMED_ACTION');
    }
    expectReplays(s);
  });
});

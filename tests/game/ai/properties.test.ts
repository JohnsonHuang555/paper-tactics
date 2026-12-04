/**
 * Phase 1C.1 property tests (fixed seeds, deterministic). These exercise
 * engine contracts over many generated states; they are NOT a balance proof.
 */
import { describe, expect, it } from 'vitest';
import {
  applyMatchAction,
  applyMatchSystemCommand,
  createAgentContext,
  getMatchStateVersion,
  replayGame,
  validateMatchState,
  type MatchState,
} from '../../../src/game';
import { RULES, snapshot } from '../helpers';
import {
  DEPLOYMENT_TIMEOUT,
  REVEAL_COMPLETE,
  agentContext,
  newMatch,
} from '../match/match-helpers';
import { recordStep, startReplay, type ReplaySession } from '../../../src/game';

const lcg = (seed: number) => {
  let x = seed >>> 0;
  return (n: number) => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return (x >>> 8) % n;
  };
};

interface Visit {
  readonly state: MatchState;
  readonly step: number;
}

/**
 * A deterministic random match driven ONLY by agent contexts (+ trusted
 * timeouts / reveal). Records a replay alongside.
 */
function playRandomMatch(seed: number, maxSteps = 160) {
  const next = lcg(seed);
  const started = startReplay(RULES, { matchId: `prop-${seed}`, seed });
  if (!started.ok) throw new Error('start failed');
  let session: ReplaySession = started.session;
  const visits: Visit[] = [];
  const apply = (kind: 'ACTION' | 'SYSTEM', input: unknown) => {
    const r = recordStep(RULES, session, kind, input);
    if (!r.ok) throw new Error(`${JSON.stringify(input)} → ${r.error.code}`);
    session = r.session;
  };
  for (let step = 0; step < maxSteps; step += 1) {
    const s = session.state;
    visits.push({ state: s, step });
    if (s.kind === 'FINISHED') break;
    if (s.kind === 'REVEAL') {
      apply('SYSTEM', { type: 'REVEAL_COMPLETE', matchId: s.matchId, phase: 'REVEAL' });
      continue;
    }
    if (s.kind === 'DEPLOYMENT' && step >= 12) {
      apply('SYSTEM', { type: 'DEPLOYMENT_TIMEOUT', matchId: s.matchId, phase: 'DEPLOYMENT' });
      continue;
    }
    const seat = (s.kind === 'BATTLE' ? s.battle.turn.activeSeat : next(2)) as 0 | 1;
    const legal = agentContext(s, seat).legalActions.filter(
      (a) => a.type !== 'SURRENDER' || next(40) === 0,
    );
    if (legal.length === 0) {
      apply('SYSTEM', DEPLOYMENT_TIMEOUT(s.matchId));
      continue;
    }
    apply('ACTION', legal[next(legal.length)]);
  }
  return { visits, session };
}

const SEEDS = [101, 202, 303];
const matches = SEEDS.map((s) => playRandomMatch(s));

describe('Phase 1C.1 properties (fixed seeds)', () => {
  it('every action in an AgentContext is accepted; successes yield valid states, version + 1', () => {
    for (const { visits } of matches) {
      for (const { state } of visits.filter((_, i) => i % 7 === 0)) {
        for (const seat of [0, 1] as const) {
          for (const a of agentContext(state, seat).legalActions) {
            const r = applyMatchAction(state, RULES, a);
            expect(r.ok).toBe(true);
            if (!r.ok) continue;
            expect(validateMatchState(r.state, RULES)).toEqual([]);
            expect(getMatchStateVersion(r.state)).toBe(getMatchStateVersion(state) + 1);
          }
        }
      }
    }
  }, 60_000);

  it('failed operations have no side effects', () => {
    const junk: unknown[] = [
      null,
      { type: 'END_TURN', seat: 2 },
      { type: 'PLACE_UNIT', seat: 0, unitType: 'KING', position: { x: 9, y: 9 } },
      { type: 'BASIC_MOVE', seat: 0, unitId: 'nope', destination: { x: 0, y: 0 } },
      { type: 'DEPLOYMENT_TIMEOUT', matchId: 'x', phase: 'DEPLOYMENT' },
    ];
    for (const { visits } of matches) {
      for (const { state } of visits.filter((_, i) => i % 11 === 0)) {
        const before = snapshot(state);
        for (const j of junk) {
          for (const r of [
            applyMatchAction(state, RULES, j),
            applyMatchSystemCommand(state, RULES, j),
          ]) {
            if (r.ok) continue; // e.g. nothing in this list should succeed, but never assume
            expect(r.state).toBe(state);
            expect(r.events).toEqual([]);
          }
        }
        expect(snapshot(state)).toBe(before);
      }
    }
  }, 60_000);

  it('queries never advance RNG, never consume unit ids, never mutate', () => {
    for (const { visits } of matches) {
      for (const { state } of visits) {
        const before = snapshot(state);
        createAgentContext(state, RULES, 0);
        createAgentContext(state, RULES, 1);
        expect(snapshot(state)).toBe(before);
      }
    }
  }, 60_000);

  it('reveal has only legal owners; ids unique; bases constant; versions monotonic', () => {
    for (const { visits } of matches) {
      let bases: string | null = null;
      let prev = -1;
      for (const { state } of visits) {
        const v = getMatchStateVersion(state);
        expect(v).toBe(prev + 1 === 0 ? v : prev + 1);
        prev = v;
        if (state.kind === 'REVEAL') {
          const owners: unknown[] = state.units.map((u) => u.owner);
          expect(owners.every((o) => o === 0 || o === 1)).toBe(true);
          bases = JSON.stringify(state.bases);
        }
        const units =
          state.kind === 'DEPLOYMENT'
            ? state.deployments.flatMap((d) => d.units)
            : state.kind === 'REVEAL'
              ? state.units
              : state.battle.units;
        expect(new Set(units.map((u) => u.id)).size).toBe(units.length);
        if (state.kind === 'BATTLE' || state.kind === 'FINISHED') {
          expect(JSON.stringify(state.battle.bases)).toBe(bases);
        }
      }
      expect(bases).not.toBeNull();
    }
  }, 60_000);

  it('observations carry no opponent secrets', () => {
    for (const { visits } of matches) {
      for (const { state } of visits) {
        for (const seat of [0, 1] as const) {
          const json = JSON.stringify(agentContext(state, seat));
          expect(json).not.toContain('rngState');
          expect(json).not.toContain('unitIdCounter');
          expect(json).not.toContain(`"seed"`);
          if (state.kind === 'DEPLOYMENT') {
            const opp = state.deployments[seat === 0 ? 1 : 0];
            for (const u of opp.units) expect(json).not.toContain(u.id);
          }
          if (state.kind === 'BATTLE' || state.kind === 'FINISHED') {
            const opp = state.battle.players[seat === 0 ? 1 : 0];
            for (const c of [...opp.hand, ...opp.deck]) expect(json).not.toContain(c.id);
          }
        }
      }
    }
  }, 60_000);

  it('opponent hidden zones never change own legal actions', () => {
    for (const { visits } of matches) {
      for (const { state } of visits.filter((v) => v.state.kind === 'BATTLE')) {
        if (state.kind !== 'BATTLE') continue;
        for (const seat of [0, 1] as const) {
          const o = seat === 0 ? 1 : 0;
          const p = state.battle.players[o];
          const pool = [...p.hand, ...p.deck].reverse();
          const players = [...state.battle.players] as [typeof p, typeof p];
          players[o] = {
            ...p,
            hand: pool.slice(0, p.hand.length),
            deck: pool.slice(p.hand.length),
          };
          const alt = { ...state, battle: { ...state.battle, players } };
          expect(validateMatchState(alt, RULES)).toEqual([]);
          expect(agentContext(alt, seat)).toEqual(agentContext(state, seat));
        }
      }
    }
  }, 60_000);

  it('malformed structures never throw (random field deletions / nulls)', () => {
    const next = lcg(777);
    const mutate = (v: unknown, depth: number): unknown => {
      if (v === null || typeof v !== 'object') return v;
      let c = JSON.parse(JSON.stringify(v)) as Record<string, unknown>;
      const keys = Object.keys(c);
      if (keys.length === 0) return c;
      const k = keys[next(keys.length)] as string;
      const roll = next(4);
      if (depth > 0 && roll === 0) c[k] = mutate(c[k], depth - 1);
      else if (roll === 1) c = Object.fromEntries(Object.entries(c).filter(([key]) => key !== k));
      else if (roll === 2) c[k] = null;
      else c[k] = 'x';
      return c;
    };
    for (const { visits } of matches) {
      for (const { state } of visits.filter((_, i) => i % 5 === 0)) {
        for (let n = 0; n < 6; n += 1) {
          const bad = mutate(state, 4);
          expect(() => validateMatchState(bad, RULES)).not.toThrow();
          expect(() =>
            applyMatchAction(bad as MatchState, RULES, { type: 'END_TURN', seat: 0 }),
          ).not.toThrow();
          expect(() =>
            applyMatchSystemCommand(bad as MatchState, RULES, REVEAL_COMPLETE()),
          ).not.toThrow();
          expect(() => createAgentContext(bad as MatchState, RULES, 0)).not.toThrow();
        }
      }
    }
  }, 60_000);

  it('recorded random matches replay exactly and respect replay limits', () => {
    for (const { session } of matches) {
      const n = session.record.entries.length;
      const r = replayGame(session.record, RULES);
      expect(r.ok && snapshot(r.state)).toBe(snapshot(session.state));
      const lim = replayGame(session.record, RULES, { maxEntries: n - 1, maxSerializedBytes: 1e7 });
      expect(lim.ok ? 'OK' : lim.error.code).toBe('REPLAY_LIMIT_EXCEEDED');
    }
  }, 60_000);

  it('determinism: the same seed produces the same match and record', () => {
    const again = playRandomMatch(SEEDS[0] ?? 101);
    expect(snapshot(again.session.record)).toBe(snapshot(matches[0]?.session.record));
  }, 60_000);

  it('the generated matches reach BATTLE (the properties cover all phases)', () => {
    for (const { visits } of matches) {
      const kinds = new Set(visits.map((v) => v.state.kind));
      expect(kinds.has('DEPLOYMENT') && kinds.has('REVEAL') && kinds.has('BATTLE')).toBe(true);
    }
    expect(newMatch().state.kind).toBe('DEPLOYMENT');
  });
});

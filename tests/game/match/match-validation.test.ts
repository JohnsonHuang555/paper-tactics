/**
 * Phase 1C — MatchState validation per phase, and the 1B.1 P2 counter invariants.
 */
import { describe, expect, it } from 'vitest';
import {
  validateGameState,
  validateMatchState,
  type GameState,
  type MatchState,
} from '../../../src/game';
import { RULES, battle } from '../helpers';
import {
  DEPLOYMENT_TIMEOUT,
  REVEAL_COMPLETE,
  act,
  lock,
  newMatch,
  place,
  preset,
  sys,
} from './match-helpers';

const issues = (s: MatchState) => validateMatchState(s, RULES).join(' | ');

describe('DEPLOYMENT invariants', () => {
  const s = act(act(newMatch().state, place(0, 'KING', 3, 0)).state, preset(1, 'BALANCED')).state;
  if (s.kind !== 'DEPLOYMENT') throw new Error('expected DEPLOYMENT');
  const d0 = s.deployments[0];
  const withSeat0 = (patch: object): MatchState => ({
    ...s,
    deployments: [{ ...d0, ...patch }, s.deployments[1]],
  });

  it('a valid deployment state', () => {
    expect(issues(s)).toBe('');
  });
  it.each<[string, MatchState, RegExp]>([
    [
      'locked without a complete formation',
      withSeat0({ units: [], locked: true }),
      /exactly 1 king/,
    ],
    [
      'both locked but still DEPLOYMENT',
      {
        ...s,
        deployments: [
          { ...d0, locked: true },
          { ...s.deployments[1], locked: true },
        ],
      },
      /REVEAL/,
    ],
    [
      'unit outside the rows',
      withSeat0({ units: [{ ...d0.units[0], position: { x: 3, y: 3 } }] }),
      /outside/,
    ],
    ['forged unit id', withSeat0({ units: [{ ...d0.units[0], id: 'K0' }] }), /engine-issued/],
    [
      'id never issued by the stream',
      withSeat0({ units: [{ ...d0.units[0], id: 'u0-00000000' }] }),
      /never issued/,
    ],
    ['more units than issued ids', withSeat0({ unitIdCounter: 0 }), /more units than ids/],
    ['negative revision', withSeat0({ revision: -1 }), /revision/],
    ['damaged unit', withSeat0({ units: [{ ...d0.units[0], hp: 1 }] }), /full HP/],
    ['unknown seed', { ...s, seed: -5 }, /seed/],
    ['ruleset mismatch', { ...s, rulesetVersion: 'v9' }, /rulesetVersion/],
    ['random version mismatch', { ...s, engineRandomVersion: 1 }, /engineRandomVersion/],
    ['missing seat', { ...s, deployments: [d0] as unknown as typeof s.deployments }, /two seats/],
    [
      'unknown kind',
      { ...s, kind: 'LOBBY' } as unknown as MatchState,
      /kind must be DEPLOYMENT, REVEAL, BATTLE or FINISHED/,
    ],
  ])('%s is invalid', (_n, state, pattern) => {
    expect(issues(state)).toMatch(pattern);
  });
});

describe('REVEAL / BATTLE invariants (built)', () => {
  const revealed = sys(
    act(act(newMatch().state, preset(0, 'BALANCED')).state, lock(0)).state,
    DEPLOYMENT_TIMEOUT(),
  ).state;
  if (revealed.kind !== 'REVEAL') throw new Error('expected REVEAL');
  const b = sys(revealed, REVEAL_COMPLETE()).state;
  if (b.kind !== 'BATTLE') throw new Error('expected BATTLE');

  it('valid states', () => {
    expect(issues(revealed)).toBe('');
    expect(issues(b)).toBe('');
  });
  it.each<[string, MatchState, RegExp]>([
    [
      'base not at the king',
      { ...revealed, bases: [{ x: 0, y: 0 }, revealed.bases[1]] },
      /king's revealed cell/,
    ],
    [
      'wrong first seat',
      { ...revealed, firstSeat: revealed.firstSeat === 0 ? 1 : 0 },
      /seed-derived first seat/,
    ],
    [
      'an action inside REVEAL',
      { ...revealed, stateVersion: revealed.stateVersion + 1 },
      /reveal version/,
    ],
    [
      'king missing at reveal',
      { ...revealed, units: revealed.units.filter((u) => !(u.owner === 1 && u.type === 'KING')) },
      /exactly 1 king/,
    ],
    ['kind / battle phase mismatch', { ...b, kind: 'FINISHED' }, /kind must equal/],
    ['battle of another match', { ...b, battle: { ...b.battle, matchId: 'x' } }, /matchId differs/],
    [
      'battle first seat not from the seed',
      { ...b, battle: { ...b.battle, firstSeat: b.battle.firstSeat === 0 ? 1 : 0 } },
      /first seat|parity/,
    ],
    [
      'battle started before the reveal',
      { ...b, revealVersion: b.battle.stateVersion },
      /revealVersion/,
    ],
  ])('%s is invalid', (_n, state, pattern) => {
    expect(issues(state)).toMatch(pattern);
  });
});

describe('Phase 1B.1 P2: result counter invariants', () => {
  const fin = (s: GameState, result: NonNullable<GameState['result']>): GameState => ({
    ...s,
    phase: 'FINISHED',
    result,
  });
  const withAfk = (s: GameState, a0: number, a1: number): GameState => ({
    ...s,
    players: [
      { ...s.players[0], consecutiveAfkTimeouts: a0 },
      { ...s.players[1], consecutiveAfkTimeouts: a1 },
    ],
  });
  const v = (s: GameState) => validateGameState(s, RULES).join(' | ');

  it('AFK cannot follow a player action, and needs AP 0', () => {
    const base = battle([], { turnNumber: 6, activeSeat: 0, actionPoints: 0, validate: false });
    expect(v(fin(withAfk(base, 3, 0), { kind: 'WIN', winner: 1, reason: 'AFK' }))).toBe('');
    const acted = { ...base, turn: { ...base.turn, hadPlayerActionThisTurn: true } };
    expect(v(fin(withAfk(acted, 3, 0), { kind: 'WIN', winner: 1, reason: 'AFK' }))).toMatch(
      /player action/,
    );
    const withAp = { ...base, turn: { ...base.turn, actionPoints: 2 } };
    expect(v(fin(withAfk(withAp, 3, 0), { kind: 'WIN', winner: 1, reason: 'AFK' }))).toMatch(
      /actionPoints = 0/,
    );
  });

  it('DRAW results need AP 0 (decided at TURN_END)', () => {
    const s = battle([], { turnNumber: 60, activeSeat: 0, validate: false });
    expect(v(fin(s, { kind: 'DRAW', reason: 'DRAW_TURN_LIMIT' }))).toMatch(/actionPoints = 0/);
  });

  it('an AFK streak never exceeds completed own turns (first / second seat differ)', () => {
    // turn 5, seat 0 active, first seat 0: completed turns 4 → seat 0: 2, seat 1: 2
    const s = battle([], { turnNumber: 5, activeSeat: 0, validate: false });
    expect(v(withAfk(s, 2, 2))).toBe('');
    expect(v(withAfk(s, 2, 3))).toMatch(/seat 1 consecutiveAfkTimeouts/);
    // turn 4, seat 0 active, first seat 1: completed 3 → seat 1: 2, seat 0: 1
    const t = battle([], { turnNumber: 4, activeSeat: 0, validate: false });
    expect(v(withAfk(t, 1, 2))).toBe('');
    expect(v(withAfk(t, 2, 2))).toMatch(/seat 0 consecutiveAfkTimeouts 2 exceeds its 1/);
  });

  it('immediate wins on turn 60 remain legal (AP may be left)', () => {
    const s = battle([], { turnNumber: 60, activeSeat: 0, validate: false });
    const noKing1 = { ...s, units: s.units.filter((u) => u.id !== 'K1') };
    expect(v(fin(noKing1, { kind: 'WIN', winner: 0, reason: 'KING_KILLED' }))).toBe('');
    expect(v(fin(s, { kind: 'WIN', winner: 1, reason: 'SURRENDER' }))).toBe('');
  });
});

/**
 * Phase 1D.3b.1 F01 / F04: lone-king TERMINAL states (a finished game keeps
 * its exempt / deadline history) and countdown deadline bounds. Minimal
 * reproduction first: before the fix, a lone king killed during its
 * countdown produced a FINISHED state that validateGameState rejected
 * ("counts down but is not a lone king").
 */
import { describe, expect, it } from 'vitest';
import type { Ruleset } from '../../../src/game/config/ruleset';
import { deepFreeze } from '../../../src/game/config/ruleset';
import type { GameState, LoneKingState } from '../../../src/game/domain/game-state';
import type { BattleMatchState } from '../../../src/game/domain/match';
import { applyAction } from '../../../src/game/engine/apply-action';
import { validateGameState } from '../../../src/game/engine/state-validation';
import { validateMatchState } from '../../../src/game/match/match-validation';
import { deriveFirstSeat } from '../../../src/game/random/prng';
import { resolveRuleset } from '../../../src/game/simulator/rulesets';
import { createBattleState, type UnitSpec } from '../../../src/game/testing/fixtures';
import { projectPlayerState } from '../../../src/game/view/player-view';
import { P } from '../helpers';

const ruleset = (id: string, patches: unknown[]): Ruleset => {
  const r = resolveRuleset({ id, patches } as never);
  if (!r.ok) throw new Error(r.issues.join('; '));
  return r.ruleset.rules;
};
const A1 = ruleset('exp-lk-army', [{ kind: 'LONE_KING', mode: 'ARMY_ELIMINATED' }]);
const A2 = ruleset('exp-lk-3', [{ kind: 'LONE_KING', mode: 'COUNTDOWN', ownTurns: 3 }]);
const A3 = ruleset('exp-lk-5', [{ kind: 'LONE_KING', mode: 'COUNTDOWN', ownTurns: 5 }]);

const K0: UnitSpec = { id: 'K0', owner: 0, type: 'KING', x: 0, y: 0 };
const K1: UnitSpec = { id: 'K1', owner: 1, type: 'KING', x: 6, y: 6 };
const lk = (
  deadline: [number | null, number | null],
  exempt: [boolean, boolean] = [false, false],
): LoneKingState => ({
  exempt,
  deadline,
});
const st = (
  rules: Ruleset,
  units: UnitSpec[],
  extra: Partial<Parameters<typeof createBattleState>[0]> = {},
) =>
  createBattleState({
    rules,
    units,
    bases: [P(0, 0), P(6, 6)],
    activeSeat: 0,
    turnNumber: 7,
    ...extra,
  });
const apply = (s: GameState, rules: Ruleset, action: unknown) => {
  const r = applyAction(s, rules, action);
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
};
const wrap = (g: GameState): BattleMatchState => {
  let seed = 1000;
  while (deriveFirstSeat(seed) !== g.firstSeat) seed += 1;
  const m: BattleMatchState = {
    kind: g.phase === 'FINISHED' ? 'FINISHED' : 'BATTLE',
    matchId: 'm-1',
    rulesetVersion: g.rulesetVersion,
    engineRandomVersion: g.engineRandomVersion,
    seed,
    revealVersion: 3,
    battle: { ...g, matchId: 'm-1', stateVersion: 12 },
  };
  return deepFreeze(m);
};
/** seat 1 is a lone king at 1 HP next to seat 0's infantry. */
const loneKingKilled = (rules: Ruleset, loneKing: LoneKingState) =>
  apply(
    st(
      rules,
      [K0, { ...K1, x: 3, y: 4, hp: 1 }, { id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 3 }],
      {
        loneKing,
      },
    ),
    rules,
    { type: 'BASIC_ATTACK', seat: 0, unitId: 'I0', targetId: 'K1' },
  );

describe('1D.3b.1 F01 terminal lone-king states', () => {
  it('1. A2: a lone king killed during its countdown → valid KING_KILLED, deadline history kept', () => {
    const f = loneKingKilled(A2, lk([null, 8]));
    expect(f.result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
    expect(f.loneKing?.deadline).toEqual([null, 8]);
    expect(validateGameState(f, A2)).toEqual([]);
  });

  it('2. A3: the same with a 5-turn countdown', () => {
    const f = loneKingKilled(A3, lk([null, 12]));
    expect(f.result?.reason).toBe('KING_KILLED');
    expect(validateGameState(f, A3)).toEqual([]);
  });

  it('3. A1: an initial King-only seat (exempt) killed → valid', () => {
    const f = loneKingKilled(A1, lk([null, null], [false, true]));
    expect(f.result?.reason).toBe('KING_KILLED');
    expect(f.loneKing?.exempt).toEqual([false, true]);
    expect(validateGameState(f, A1)).toEqual([]);
  });

  it('4. A3: an initial King-only seat (exempt) killed → valid', () => {
    const f = loneKingKilled(A3, lk([null, null], [false, true]));
    expect(validateGameState(f, A3)).toEqual([]);
  });

  it('5. a counting-down lone king captures the enemy base → valid BASE_CAPTURED', () => {
    const s = st(
      A3,
      [
        { ...K0, x: 5, y: 6 },
        { ...K1, x: 3, y: 5 },
        { id: 'I1', owner: 1, type: 'INFANTRY', x: 1, y: 3 },
      ],
      {
        bases: [P(0, 0), P(6, 6)],
        loneKing: lk([15, null]),
      },
    );
    const f = apply(s, A3, { type: 'BASIC_MOVE', seat: 0, unitId: 'K0', destination: P(6, 6) });
    expect(f.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
    expect(validateGameState(f, A3)).toEqual([]);
  });

  it('6. a counting-down lone king kills the enemy king → valid KING_KILLED', () => {
    const s = st(
      A2,
      [
        { ...K0, x: 3, y: 3 },
        { ...K1, x: 3, y: 4, hp: 1 },
        { id: 'I1', owner: 1, type: 'INFANTRY', x: 6, y: 3 },
      ],
      {
        loneKing: lk([11, null]),
      },
    );
    const f = apply(s, A2, { type: 'BASIC_ATTACK', seat: 0, unitId: 'K0', targetId: 'K1' });
    expect(f.result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
    expect(validateGameState(f, A2)).toEqual([]);
  });

  it('7. double lone king: both counting down, one king kills the other → valid; A1 double-lone state valid', () => {
    const s = st(
      A3,
      [
        { ...K0, x: 3, y: 3 },
        { ...K1, x: 3, y: 4, hp: 1 },
      ],
      { loneKing: lk([15, 12]) },
    );
    expect(validateGameState(s, A3)).toEqual([]);
    const f = apply(s, A3, { type: 'BASIC_ATTACK', seat: 0, unitId: 'K0', targetId: 'K1' });
    expect(f.result?.reason).toBe('KING_KILLED');
    expect(validateGameState(f, A3)).toEqual([]);
    const a1 = st(
      A1,
      [
        { ...K0, x: 3, y: 3 },
        { ...K1, x: 3, y: 4, hp: 1 },
      ],
      { loneKing: lk([null, null]) },
    );
    expect(validateGameState(a1, A1)).toEqual([]);
    expect(
      validateGameState(
        apply(a1, A1, { type: 'BASIC_ATTACK', seat: 0, unitId: 'K0', targetId: 'K1' }),
        A1,
      ),
    ).toEqual([]);
  });

  it('8. a multi-effect card ends with KING_KILLED on its first step (second step discarded) → valid', () => {
    const s = st(
      A2,
      [
        K0,
        { ...K1, x: 2, y: 4, hp: 1 },
        { id: 'R0', owner: 0, type: 'ARCHER', x: 2, y: 2 },
        { id: 'R1', owner: 0, type: 'ARCHER', x: 4, y: 3 },
      ],
      { bases: [P(0, 0), P(6, 6)], hands: [['ARROW_VOLLEY'], []], loneKing: lk([null, 8]) },
    );
    const r = applyAction(s, A2, {
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: s.players[0].hand[0]?.id ?? '',
      mode: 'EXCLUSIVE',
      params: {
        attacks: [
          { attackerId: 'R0', targetId: 'K1' },
          { attackerId: 'R1', targetId: 'K1' },
        ],
      },
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.result?.reason).toBe('KING_KILLED');
    expect(r.events.filter((e) => e.type === 'UNIT_ATTACKED')).toHaveLength(1);
    expect(validateGameState(r.state, A2)).toEqual([]);
  });

  it('9. the FINISHED match state validates', () => {
    const f = loneKingKilled(A2, lk([null, 8]));
    expect(validateMatchState(wrap(f), A2)).toEqual([]);
  });

  it('10. PlayerView of the finished game keeps the public lone-king history and the result', () => {
    const f = loneKingKilled(A2, lk([null, 8]));
    for (const viewer of [0, 1, 'SPECTATOR'] as const) {
      const v = projectPlayerState(wrap(f), A2, viewer);
      expect(v.phase).toBe('FINISHED');
      if (v.phase !== 'FINISHED') continue;
      expect(v.loneKing).toEqual({ exempt: [false, false], deadline: [null, 8] });
      expect(v.result?.reason).toBe('KING_KILLED');
    }
  });
});

describe('1D.3b.1 F04 countdown deadline bounds', () => {
  const lone1 = (
    rules: Ruleset,
    deadline: number,
    extra: Partial<Parameters<typeof createBattleState>[0]> = {},
  ) =>
    createBattleState({
      rules,
      units: [K0, K1, { id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 3 }],
      bases: [P(0, 0), P(6, 6)],
      activeSeat: 0,
      turnNumber: 7,
      loneKing: lk([null, deadline]),
      validate: false,
      ...extra,
    });
  const issues = (s: GameState, rules: Ruleset) => validateGameState(s, rules).join('\n');

  it('accepts every reachable deadline: seat 1 inactive at turn 7 → 8 … 8 + 2·(N − 1)', () => {
    for (const d of [8, 10, 12]) expect(issues(lone1(A2, d), A2)).toBe('');
    for (const d of [8, 10, 12, 14, 16]) expect(issues(lone1(A3, d), A3)).toBe('');
    // the active seat: next own turn is t + 2, the current turn itself may be the deadline
    for (const d of [7, 9, 11, 13]) expect(issues(lone1(A2, d, { activeSeat: 1 }), A2)).toBe('');
  });

  it('rejects more remaining own turns than the ruleset allows, and far-future deadlines', () => {
    expect(issues(lone1(A2, 14), A2)).toMatch(/more than 3 own turns \(latest 12\)/);
    expect(issues(lone1(A3, 18), A3)).toMatch(/more than 5 own turns \(latest 16\)/);
    expect(issues(lone1(A2, 600), A2)).toMatch(/more than 3 own turns/);
    expect(issues(lone1(A2, 15, { activeSeat: 1 }), A2)).toMatch(/latest 13/);
  });

  it('rejects a past deadline and a deadline on the other seat turn', () => {
    expect(issues(lone1(A2, 6), A2)).toMatch(/already passed/);
    expect(issues(lone1(A2, 9), A2)).toMatch(/not a turn of seat 1/);
  });

  it('legal finished history is not rejected: timeout at the deadline, king killed before it', () => {
    const atDeadline = createBattleState({
      rules: A2,
      units: [K0, K1, { id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 3 }],
      bases: [P(0, 0), P(6, 6)],
      activeSeat: 1,
      turnNumber: 12,
      actionPoints: 0,
      loneKing: lk([null, 12]),
      validate: false,
    });
    const timeout = {
      ...atDeadline,
      phase: 'FINISHED' as const,
      result: { kind: 'WIN' as const, winner: 0 as const, reason: 'LONE_KING_TIMEOUT' as const },
    };
    expect(issues(timeout, A2)).toBe('');
    const killed = loneKingKilled(A2, lk([null, 12]));
    expect(killed.turn.turnNumber).toBe(7);
    expect(issues(killed, A2)).toBe('');
  });
});

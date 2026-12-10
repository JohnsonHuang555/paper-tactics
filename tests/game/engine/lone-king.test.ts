/**
 * Phase 1D.3b experimental lone-king endgame (BALANCE_EXPERIMENT_PLAN.md §3.1):
 * ARMY_ELIMINATED and LONE_KING_COUNTDOWN — triggering, initial King-only
 * exemption, double lone king, multi-effect cards, turn-end priorities,
 * state validation, PlayerView, AI immediate win / evaluation, and that the
 * formal v1.2-baseline is untouched.
 */
import { describe, expect, it } from 'vitest';
import { applyAction } from '../../../src/game/engine/apply-action';
import { settleVictory } from '../../../src/game/engine/atomic';
import { isLoneKing, settleLoneKing } from '../../../src/game/engine/lone-king';
import { validateGameState } from '../../../src/game/engine/state-validation';
import type { GameState } from '../../../src/game/domain/game-state';
import { resolveRuleset } from '../../../src/game/simulator/rulesets';
import { createBattleState, type UnitSpec } from '../../../src/game/testing/fixtures';
import { completeTurn, previewPlayerTurnEnd } from '../../../src/game/turn/turn-manager';
import { evaluate, TERMINAL_LOSS } from '../../../src/game/ai/evaluation/board-evaluation';
import { DEFAULT_WEIGHTS } from '../../../src/game/ai/ai-config';
import { RULES, P, types } from '../helpers';

const ruleset = (id: string, patches: unknown[]) => {
  const r = resolveRuleset({ id, patches } as never);
  if (!r.ok) throw new Error(r.issues.join('; '));
  return r.ruleset.rules;
};
const ARMY = ruleset('exp-lk-army', [{ kind: 'LONE_KING', mode: 'ARMY_ELIMINATED' }]);
const CD3 = ruleset('exp-lk-3', [{ kind: 'LONE_KING', mode: 'COUNTDOWN', ownTurns: 3 }]);

const K0: UnitSpec = { id: 'K0', owner: 0, type: 'KING', x: 0, y: 0 };
const K1: UnitSpec = { id: 'K1', owner: 1, type: 'KING', x: 6, y: 6 };
/** seat 0 infantry next to seat 1's last unit (an archer with 1 HP). */
const lastUnitScene: UnitSpec[] = [
  K0,
  K1,
  { id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 3 },
  { id: 'A1', owner: 1, type: 'ARCHER', x: 3, y: 4, hp: 1 },
];
const scene = (rules: typeof RULES, extra: Partial<Parameters<typeof createBattleState>[0]> = {}) =>
  createBattleState({
    rules,
    units: lastUnitScene,
    bases: [P(0, 0), P(6, 6)],
    activeSeat: 0,
    turnNumber: 5,
    ...extra,
  });
const kill = (s: GameState, rules: typeof RULES) =>
  applyAction(s, rules, { type: 'BASIC_ATTACK', seat: 0, unitId: 'I0', targetId: 'A1' });

describe('1D.3b lone king: formal baseline untouched', () => {
  it('v1.2-baseline has no experimental block, no loneKing state, and killing the last unit does not end the game', () => {
    expect(RULES.experimental).toBeUndefined();
    const s = scene(RULES);
    expect('loneKing' in s).toBe(false);
    const r = kill(s, RULES);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.result).toBeNull();
    expect(isLoneKing(r.state.units, 1)).toBe(true);
    expect('loneKing' in r.state).toBe(false);
    expect(previewPlayerTurnEnd(r.state, RULES).result).toBeNull();
  });
});

describe('1D.3b ARMY_ELIMINATED', () => {
  it('killing the last non-king unit wins at once (event order ends with GAME_FINISHED); the state is valid', () => {
    const r = kill(scene(ARMY), ARMY);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'ARMY_ELIMINATED' });
    expect(r.state.phase).toBe('FINISHED');
    expect(types(r.events).at(-1)).toBe('GAME_FINISHED');
    expect(validateGameState(r.state, ARMY)).toEqual([]);
  });

  it('king / base victories take priority over ARMY_ELIMINATED in the same check', () => {
    // seat 0's infantry stands on seat 1's base while seat 1 is a lone king
    const s = createBattleState({
      rules: ARMY,
      units: [K0, { ...K1, x: 5, y: 6 }, { id: 'I0', owner: 0, type: 'INFANTRY', x: 6, y: 6 }],
      bases: [P(0, 0), P(6, 6)],
      activeSeat: 0,
      turnNumber: 5,
      loneKing: { exempt: [false, false], deadline: [null, null] },
      validate: false,
    });
    expect(settleVictory(s, 0, ARMY).result).toEqual({
      kind: 'WIN',
      winner: 0,
      reason: 'BASE_CAPTURED',
    });
  });

  it('a multi-effect card stops at the step that eliminates the army (remaining attacks discarded)', () => {
    const s = createBattleState({
      rules: ARMY,
      units: [
        K0,
        { ...K1, x: 4, y: 6 },
        { id: 'R0', owner: 0, type: 'ARCHER', x: 2, y: 2 },
        { id: 'R1', owner: 0, type: 'ARCHER', x: 4, y: 3 },
        { id: 'C1', owner: 1, type: 'CAVALRY', x: 2, y: 4, hp: 1 },
      ],
      bases: [P(0, 0), P(4, 6)],
      activeSeat: 0,
      turnNumber: 5,
      hands: [['ARROW_VOLLEY'], []],
    });
    const card = s.players[0].hand[0]?.id ?? '';
    const r = applyAction(s, ARMY, {
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: card,
      mode: 'EXCLUSIVE',
      params: {
        attacks: [
          { attackerId: 'R0', targetId: 'C1' },
          { attackerId: 'R1', targetId: 'K1' },
        ],
      },
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.result?.reason).toBe('ARMY_ELIMINATED');
    expect(r.events.filter((e) => e.type === 'UNIT_ATTACKED')).toHaveLength(1);
    expect(r.state.units.find((u) => u.id === 'K1')?.hp).toBe(4); // second attack never happened
  });

  it('double lone king: if both seats are lone at the same check, the rule applies to neither', () => {
    const s = createBattleState({
      rules: ARMY,
      units: [K0, K1],
      bases: [P(0, 0), P(6, 6)],
      activeSeat: 0,
      turnNumber: 5,
      loneKing: { exempt: [false, false], deadline: [null, null] },
      validate: false,
    });
    expect(settleLoneKing(s, ARMY, 0).result).toBeNull();
    expect(settleLoneKing(s, ARMY, 1).result).toBeNull();
  });

  it('initial King-only armies are exempt: never lose by the rule; their opponent still can', () => {
    const s = createBattleState({
      rules: ARMY,
      units: [K0, K1, { id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 3 }],
      bases: [P(0, 0), P(6, 6)],
      activeSeat: 0,
      turnNumber: 5,
    });
    expect(s.loneKing).toEqual({ exempt: [false, true], deadline: [null, null] });
    expect(settleLoneKing(s, ARMY, 0).result).toBeNull(); // seat 1 is lone but exempt
    // seat 0's last unit dies (crafted) → seat 1 (exempt, not lone-checked) wins
    const lost = { ...s, units: s.units.filter((u) => u.id !== 'I0') };
    expect(settleLoneKing(lost, ARMY, 1).result).toEqual({
      kind: 'WIN',
      winner: 1,
      reason: 'ARMY_ELIMINATED',
    });
  });
});

describe('1D.3b LONE_KING_TIMEOUT (COUNTDOWN 3)', () => {
  it('last unit killed on the opponent turn t → deadline t + 1 + 2·(3 − 1); the lone side loses at that TURN_END', () => {
    const r = kill(scene(CD3), CD3);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.result).toBeNull();
    expect(r.state.loneKing?.deadline).toEqual([null, 10]); // turn 5 → own turns 6, 8, 10
    expect(validateGameState(r.state, CD3)).toEqual([]);
    let st = r.state;
    const ends: (string | null)[] = [];
    for (let i = 0; i < 8 && st.result === null; i += 1) {
      st = completeTurn(st, CD3, 'PLAYER').state;
      ends.push(st.result?.reason ?? null);
    }
    // TURN_ENDs of turns 5..9 continue; the end of turn 10 (seat 1's 3rd own turn) decides
    expect(ends).toEqual([null, null, null, null, null, 'LONE_KING_TIMEOUT']);
    expect(st.turn.turnNumber).toBe(10);
    expect(st.result).toEqual({ kind: 'WIN', winner: 0, reason: 'LONE_KING_TIMEOUT' });
    // completeTurn skips the hand-limit discard step, so only hand sizes may be off here
    expect(validateGameState(st, CD3).filter((m) => !/holds \d+ cards/.test(m))).toEqual([]);
  });

  it('becoming lone during the own turn: that turn does not count (deadline t + 2·3)', () => {
    const s = createBattleState({
      rules: CD3,
      units: [K0, K1, { id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 3 }],
      bases: [P(0, 0), P(6, 6)],
      activeSeat: 0,
      turnNumber: 5,
      loneKing: { exempt: [false, true], deadline: [null, null] },
    });
    const lost = { ...s, units: s.units.filter((u) => u.id !== 'I0') };
    expect(settleLoneKing(lost, CD3, 0).loneKing?.deadline).toEqual([11, null]); // 7, 9, 11
  });

  it('the countdown does not stop normal play: the lone king may still win (e.g. capture)', () => {
    const s = createBattleState({
      rules: CD3,
      units: [
        { ...K0, x: 5, y: 5 },
        { ...K1, x: 3, y: 6 },
        { id: 'I0', owner: 0, type: 'INFANTRY', x: 1, y: 1 },
      ],
      bases: [P(0, 0), P(6, 6)],
      activeSeat: 1,
      turnNumber: 6,
      loneKing: { exempt: [false, false], deadline: [null, 8] },
    });
    const r = applyAction(s, CD3, {
      type: 'BASIC_MOVE',
      seat: 1,
      unitId: 'K1',
      destination: P(2, 6),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.result).toBeNull();
    // seat 0's king walks onto seat 1's base → BASE_CAPTURED, countdown irrelevant
    const s2 = createBattleState({
      rules: CD3,
      units: [
        { ...K0, x: 5, y: 5 },
        { ...K1, x: 3, y: 6 },
        { id: 'I0', owner: 0, type: 'INFANTRY', x: 1, y: 1 },
      ],
      bases: [P(0, 0), P(6, 6)],
      activeSeat: 0,
      turnNumber: 7,
      loneKing: { exempt: [false, false], deadline: [null, 8] },
    });
    const c = applyAction(s2, CD3, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'K0',
      destination: P(6, 6),
    });
    if (!c.ok) throw new Error(c.error.message);
    expect(c.state.result?.reason).toBe('BASE_CAPTURED');
  });

  it('priority at TURN_END: AFK > LONE_KING_TIMEOUT > draw; the turn limit draw comes first when the deadline is later', () => {
    const atDeadline = (extra: Partial<Parameters<typeof createBattleState>[0]>) =>
      createBattleState({
        rules: CD3,
        units: [K0, K1, { id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 3 }],
        bases: [P(0, 0), P(6, 6)],
        activeSeat: 1,
        turnNumber: 40,
        loneKing: { exempt: [false, false], deadline: [null, 40] },
        ...extra,
      });
    // no-progress limit reached on the same TURN_END → the timeout wins
    const np = completeTurn(atDeadline({ noProgressTurnCount: 19 }), CD3, 'PLAYER').state;
    expect(np.result?.reason).toBe('LONE_KING_TIMEOUT');
    expect(previewPlayerTurnEnd(atDeadline({ noProgressTurnCount: 19 }), CD3).result?.reason).toBe(
      'LONE_KING_TIMEOUT',
    );
    // third AFK timeout on the deadline → AFK
    const afk = completeTurn(
      atDeadline({ afk: [0, 2], hadPlayerActionThisTurn: false }),
      CD3,
      'TIMEOUT',
    ).state;
    expect(afk.result?.reason).toBe('AFK');
    // deadline after the turn limit → DRAW_TURN_LIMIT at turn 60
    const late = createBattleState({
      rules: CD3,
      units: [K0, K1, { id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 3 }],
      bases: [P(0, 0), P(6, 6)],
      activeSeat: 1,
      turnNumber: 60,
      loneKing: { exempt: [false, false], deadline: [null, 62] },
    });
    expect(completeTurn(late, CD3, 'PLAYER').state.result?.reason).toBe('DRAW_TURN_LIMIT');
  });

  it('AI evaluation: ending the turn at the own deadline is a certain loss; never for the baseline', () => {
    const s = createBattleState({
      rules: CD3,
      units: [K0, K1, { id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 3 }],
      bases: [P(0, 0), P(6, 6)],
      activeSeat: 1,
      turnNumber: 10,
      loneKing: { exempt: [false, false], deadline: [null, 10] },
    });
    const ev = (st: GameState, rules: typeof RULES) =>
      evaluate({
        state: st,
        rules,
        seat: 1,
        weights: DEFAULT_WEIGHTS.TURN_END_1D1A.BALANCED,
        cardPreference: {},
        enemyBelief: { unseen: [], handCount: 0 },
        apSpent: 0,
      });
    expect(ev(s, CD3).breakdown.total).toBe(TERMINAL_LOSS);
    const before = {
      ...s,
      loneKing: { exempt: [false, false] as const, deadline: [null, 12] as const },
    };
    expect(ev(before as GameState, CD3).breakdown.total).toBeGreaterThan(TERMINAL_LOSS);
  });
});

describe('1D.3b lone-king state validation', () => {
  const base = () => scene(CD3);
  const issues = (patch: Partial<GameState>) =>
    validateGameState({ ...base(), ...patch }, CD3).join('\\n');
  it('rejects a missing / spurious state and inconsistent values', () => {
    const without: Record<string, unknown> = { ...base() };
    delete without['loneKing'];
    expect(validateGameState(without as unknown as GameState, CD3).join(' ')).toMatch(
      /loneKing state missing/,
    );
    expect(
      validateGameState(
        { ...scene(RULES), loneKing: { exempt: [false, false], deadline: [null, null] } },
        RULES,
      ).join(' '),
    ).toMatch(/without a lone-king rule/);
    expect(issues({ loneKing: { exempt: [true, false], deadline: [null, null] } })).toMatch(
      /exempt but has non-king units/,
    );
    expect(issues({ loneKing: { exempt: [false, false], deadline: [null, 9] } })).toMatch(
      /still has non-king units|not a turn of seat 1/,
    );
    expect(issues({ loneKing: { exempt: [false, false], deadline: [7, null] } })).toMatch(
      /still has non-king units/,
    );
    expect(
      validateGameState(
        { ...scene(ARMY), loneKing: { exempt: [false, false], deadline: [null, 8] } },
        ARMY,
      ).join(' '),
    ).toMatch(/requires COUNTDOWN/);
  });

  it('a non-exempt lone king of a running COUNTDOWN game must be counting down', () => {
    const r = kill(scene(CD3), CD3);
    if (!r.ok) throw new Error(r.error.message);
    const forged = {
      ...r.state,
      loneKing: { exempt: [false, false] as const, deadline: [null, null] as const },
    };
    expect(validateGameState(forged as GameState, CD3).join(' ')).toMatch(/must be counting down/);
  });

  it('results: ARMY_ELIMINATED / LONE_KING_TIMEOUT need their rule and a lone loser', () => {
    const r = kill(scene(ARMY), ARMY);
    if (!r.ok) throw new Error(r.error.message);
    // the same final state judged under the baseline ruleset is invalid
    const asBaseline = { ...r.state, rulesetVersion: RULES.version };
    expect(validateGameState(asBaseline, RULES).join(' ')).toMatch(
      /requires the ARMY_ELIMINATED lone-king rule|without a lone-king rule/,
    );
    const wrongWinner = {
      ...r.state,
      result: { kind: 'WIN' as const, winner: 1 as const, reason: 'ARMY_ELIMINATED' as const },
    };
    expect(validateGameState(wrongWinner, ARMY).join(' ')).toMatch(/loser must be a lone king/);
  });
});

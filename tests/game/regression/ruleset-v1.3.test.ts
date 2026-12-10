/**
 * Phase 1E: formal ruleset v1.3 = v1.2-baseline + the lone-king countdown (A3).
 * - v1.3 plays exactly the A3 rules (`exp-lk-5`): equal effective game rules;
 * - every other value is unchanged; v1.2-baseline and its content hash are untouched;
 * - formal ids resolve without patches; new matches default to v1.3;
 * - engine, state validation, PlayerView and the AI use the formal field.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULESET,
  FORMAL_RULESETS,
  getFormalRuleset,
  V1_2_BASELINE,
  V1_3,
} from '../../../src/game/config';
import type { Ruleset } from '../../../src/game/config/ruleset';
import { DEFAULT_WEIGHTS } from '../../../src/game/ai/ai-config';
import { evaluate, TERMINAL_LOSS } from '../../../src/game/ai/evaluation/board-evaluation';
import { applyAction } from '../../../src/game/engine/apply-action';
import { loneKingRule } from '../../../src/game/engine/lone-king';
import { validateGameState } from '../../../src/game/engine/state-validation';
import {
  effectiveGameRules,
  resolveRuleset,
  rulesetContentHash,
  rulesetDiff,
  rulesetIssues,
} from '../../../src/game/simulator/rulesets';
import { createBattleState, type UnitSpec } from '../../../src/game/testing/fixtures';
import { completeTurn } from '../../../src/game/turn/turn-manager';
import { P } from '../helpers';

const EXP_LK_5 = (() => {
  const r = resolveRuleset({
    id: 'exp-lk-5',
    patches: [{ kind: 'LONE_KING', mode: 'COUNTDOWN', ownTurns: 5 }],
  });
  if (!r.ok) throw new Error(r.issues.join('; '));
  return r.ruleset.rules;
})();
/** v1.2-baseline content hash pinned since Phase 1D.2 (manifests embed it). */
const V1_2_HASH = '99f6272568eee7162af068612ca9e3bd937c1a849693abaa714a44f907e21e6f';

describe('Phase 1E ruleset v1.3', () => {
  it('id, lone-king rule and its formal (non-experimental) place', () => {
    expect(V1_3.version).toBe('v1.3');
    expect(V1_3.loneKing).toEqual({ mode: 'COUNTDOWN', ownTurns: 5 });
    expect(V1_3.experimental).toBeUndefined();
    expect(loneKingRule(V1_3)).toEqual({ mode: 'COUNTDOWN', ownTurns: 5 });
    expect(Object.isFrozen(V1_3)).toBe(true);
    expect(rulesetIssues(V1_3)).toEqual([]);
  });

  it('plays exactly the A3 rules: effective game rules of v1.3 and exp-lk-5 are equal', () => {
    expect(effectiveGameRules(V1_3)).toEqual(effectiveGameRules(EXP_LK_5));
    // the only stored difference is WHERE the same rule lives (and the version label)
    expect(rulesetDiff(EXP_LK_5, V1_3).map((c) => c.path)).toEqual([
      'experimental.loneKing.mode',
      'experimental.loneKing.ownTurns',
      'loneKing.mode',
      'loneKing.ownTurns',
    ]);
    expect(effectiveGameRules(V1_3)).not.toEqual(effectiveGameRules(V1_2_BASELINE));
  });

  it('every other formal value is unchanged from v1.2-baseline', () => {
    expect(rulesetDiff(V1_2_BASELINE, V1_3)).toEqual([
      { path: 'loneKing.mode', before: undefined, after: 'COUNTDOWN' },
      { path: 'loneKing.ownTurns', before: undefined, after: 5 },
    ]);
    const r = V1_3;
    expect(r.board).toEqual({ width: 7, height: 7 });
    expect(r.army).toMatchObject({ budget: 20, maxUnits: 7 });
    expect([r.units.KING.hp, r.units.INFANTRY.hp, r.units.ARCHER.hp, r.units.CAVALRY.hp]).toEqual([
      4, 4, 2, 3,
    ]);
    expect([r.units.INFANTRY.cost, r.units.ARCHER.cost, r.units.CAVALRY.cost]).toEqual([3, 3, 4]);
    expect([r.turn.actionPoints, r.turn.firstTurnActionPoints]).toEqual([2, 1]);
    expect([r.cards.ARROW_VOLLEY.actionPoints, r.cards.CAVALRY_CHARGE.actionPoints]).toEqual([
      1, 1,
    ]);
    expect([r.draw.noProgressTurnLimit, r.draw.totalTurnLimit]).toEqual([20, 60]);
  });

  it('v1.2-baseline is untouched: same content hash, no lone-king rule', () => {
    expect(rulesetContentHash(V1_2_BASELINE)).toBe(V1_2_HASH);
    expect(V1_2_BASELINE.loneKing).toBeUndefined();
    expect(loneKingRule(V1_2_BASELINE)).toBeNull();
    expect(rulesetContentHash(V1_3)).not.toBe(V1_2_HASH);
  });

  it('formal registry: exact ids only, no fallback; new matches default to v1.3', () => {
    expect(Object.keys(FORMAL_RULESETS).sort()).toEqual(['v1.2-baseline', 'v1.3']);
    expect(getFormalRuleset('v1.3')).toBe(V1_3);
    expect(getFormalRuleset('v1.2-baseline')).toBe(V1_2_BASELINE);
    expect(getFormalRuleset('v1.3 ')).toBeNull();
    expect(getFormalRuleset('toString')).toBeNull();
    expect(DEFAULT_RULESET).toBe(V1_3);
  });

  it('simulator: v1.3 resolves as a formal id (no patches); the baseline still resolves to v1.2', () => {
    const v13 = resolveRuleset({ id: 'v1.3', patches: [] });
    expect(v13.ok && v13.ruleset.rules).toBe(V1_3);
    expect(v13.ok && v13.ruleset.hash).toBe(rulesetContentHash(V1_3));
    const patched = resolveRuleset({ id: 'v1.3', patches: [{ kind: 'KING_HP', value: 3 }] });
    expect(patched.ok).toBe(false);
    const v12 = resolveRuleset({ id: 'v1.2-baseline', patches: [] });
    expect(v12.ok && v12.ruleset.hash).toBe(V1_2_HASH);
  });

  it('a ruleset setting the rule both formally and experimentally is reported', () => {
    const both = {
      ...V1_3,
      version: 'x',
      experimental: { loneKing: { mode: 'ARMY_ELIMINATED' } },
    } as Ruleset;
    expect(rulesetIssues(both)[0]).toMatch(/both formally and experimentally/);
    expect(loneKingRule(both)).toEqual(V1_3.loneKing); // the formal field wins
  });
});

describe('Phase 1E engine / AI under v1.3 (formal field)', () => {
  const K0: UnitSpec = { id: 'K0', owner: 0, type: 'KING', x: 0, y: 0 };
  const K1: UnitSpec = { id: 'K1', owner: 1, type: 'KING', x: 6, y: 6 };
  const scene = (rules: Ruleset) =>
    createBattleState({
      rules,
      units: [
        K0,
        K1,
        { id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 3 },
        { id: 'A1', owner: 1, type: 'ARCHER', x: 3, y: 4, hp: 1 },
      ],
      bases: [P(0, 0), P(6, 6)],
      activeSeat: 0,
      turnNumber: 5,
    });

  it('the countdown starts exactly as under exp-lk-5 (5 own turns) and ends with LONE_KING_TIMEOUT', () => {
    for (const rules of [V1_3, EXP_LK_5]) {
      const s = scene(rules);
      expect(s.loneKing).toEqual({ exempt: [false, false], deadline: [null, null] });
      const r = applyAction(s, rules, {
        type: 'BASIC_ATTACK',
        seat: 0,
        unitId: 'I0',
        targetId: 'A1',
      });
      if (!r.ok) throw new Error(r.error.message);
      expect(r.state.loneKing?.deadline).toEqual([null, 14]); // own turns 6, 8, 10, 12, 14
      expect(validateGameState(r.state, rules)).toEqual([]);
      let st = r.state;
      while (st.result === null) st = completeTurn(st, rules, 'PLAYER').state;
      expect(st.turn.turnNumber).toBe(14);
      expect(st.result).toEqual({ kind: 'WIN', winner: 0, reason: 'LONE_KING_TIMEOUT' });
    }
  });

  it('v1.2-baseline state: no lone-king state, no countdown (v1.3 never applied silently)', () => {
    const s = scene(V1_2_BASELINE);
    expect('loneKing' in s).toBe(false);
    const r = applyAction(s, V1_2_BASELINE, {
      type: 'BASIC_ATTACK',
      seat: 0,
      unitId: 'I0',
      targetId: 'A1',
    });
    if (!r.ok) throw new Error(r.error.message);
    expect('loneKing' in r.state).toBe(false);
    // a v1.3 state is not a valid v1.2 state and vice versa
    const v13 = scene(V1_3);
    expect(
      validateGameState({ ...v13, rulesetVersion: V1_2_BASELINE.version }, V1_2_BASELINE).join(' '),
    ).toMatch(/without a lone-king rule/);
    expect(validateGameState({ ...s, rulesetVersion: V1_3.version }, V1_3).join(' ')).toMatch(
      /loneKing state missing/,
    );
  });

  it('the AI recognises LONE_KING_TIMEOUT: ending the turn at its deadline is a certain loss', () => {
    const s = createBattleState({
      rules: V1_3,
      units: [K0, K1, { id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 3 }],
      bases: [P(0, 0), P(6, 6)],
      activeSeat: 1,
      turnNumber: 14,
      loneKing: { exempt: [false, false], deadline: [null, 14] },
    });
    const e = evaluate({
      state: s,
      rules: V1_3,
      seat: 1,
      weights: DEFAULT_WEIGHTS.TURN_END_1D1A.BALANCED,
      cardPreference: {},
      enemyBelief: { unseen: [], handCount: 0 },
      apSpent: 0,
    });
    expect(e.breakdown.total).toBe(TERMINAL_LOSS);
  });
});

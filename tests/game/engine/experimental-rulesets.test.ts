/**
 * Phase 1D.3b experimental rulesets (BALANCE_EXPERIMENT_PLAN.md §3): King HP,
 * cavalry ZoC (GALLOP_EXEMPT / OFF), card AP, no-progress threshold, and the
 * lone-king integration surfaces (PlayerView, AI immediate win, search
 * sandbox). The formal v1.2-baseline behaviour is checked to be unchanged.
 */
import { describe, expect, it } from 'vitest';
import { createAgentContext, type MatchState } from '../../../src/game';
import { chooseAgentAction } from '../../../src/game/ai/strategy';
import { createAgentRandomState } from '../../../src/game/ai/agent-random';
import { defaultStrategyConfig } from '../../../src/game/ai/ai-config';
import { couldWinImmediately } from '../../../src/game/ai/search/immediate-win';
import { buildSyntheticBattle } from '../../../src/game/ai/search/search-sandbox';
import { deepFreeze, type Ruleset } from '../../../src/game/config/ruleset';
import type { GameState } from '../../../src/game/domain/game-state';
import type { BattleMatchState } from '../../../src/game/domain/match';
import { applyAction } from '../../../src/game/engine/apply-action';
import { validateGameState } from '../../../src/game/engine/state-validation';
import { validateMatchState } from '../../../src/game/match/match-validation';
import { getMovementPath } from '../../../src/game/movement/legal-moves';
import { deriveFirstSeat } from '../../../src/game/random/prng';
import { resolveRuleset } from '../../../src/game/simulator/rulesets';
import { createBattleState, type UnitSpec } from '../../../src/game/testing/fixtures';
import { completeTurn } from '../../../src/game/turn/turn-manager';
import { projectPlayerState } from '../../../src/game/view/player-view';
import { RULES, P } from '../helpers';

const ruleset = (id: string, patches: unknown[]): Ruleset => {
  const r = resolveRuleset({ id, patches } as never);
  if (!r.ok) throw new Error(r.issues.join('; '));
  return r.ruleset.rules;
};
const K0: UnitSpec = { id: 'K0', owner: 0, type: 'KING', x: 0, y: 0 };
const K1: UnitSpec = { id: 'K1', owner: 1, type: 'KING', x: 6, y: 6 };

describe('1D.3b King HP variant (B1)', () => {
  it('kings start with 3 HP under exp-king-hp-3; nothing else changes', () => {
    const b1 = ruleset('exp-king-hp-3', [{ kind: 'KING_HP', value: 3 }]);
    expect(b1.units.KING.hp).toBe(3);
    expect(RULES.units.KING.hp).toBe(4);
    const s = createBattleState({ rules: b1, units: [K0, K1], bases: [P(0, 0), P(6, 6)] });
    expect(s.units.every((u) => u.hp === 3)).toBe(true);
    expect({ ...b1.units, KING: null }).toEqual({ ...RULES.units, KING: null });
  });
});

describe('1D.3b cavalry ZoC variants (C1 / C2)', () => {
  const C1 = ruleset('exp-zoc-gallop', [{ kind: 'ZONE_OF_CONTROL', mode: 'GALLOP_EXEMPT' }]);
  const C2 = ruleset('exp-zoc-off', [{ kind: 'ZONE_OF_CONTROL', mode: 'OFF' }]);
  // seat 0 cavalry at (1,1); enemy infantry at (2,3) controls (1,3); straight line (1,1)→(1,5)
  const units: UnitSpec[] = [
    K0,
    K1,
    { id: 'C0', owner: 0, type: 'CAVALRY', x: 1, y: 1 },
    { id: 'I1', owner: 1, type: 'INFANTRY', x: 2, y: 3 },
  ];
  const s = (rules: Ruleset) =>
    createBattleState({ rules, units, bases: [P(0, 0), P(6, 6)], activeSeat: 0, turnNumber: 3 });
  const path = (rules: Ruleset, mode: 'BASIC' | 'NORMAL' | 'GALLOP', to = P(1, 4)) =>
    getMovementPath(s(rules), rules, 'C0', to, mode);

  it('baseline: every cavalry profile stops at the first ZoC cell', () => {
    expect(path(RULES, 'GALLOP').ok).toBe(false);
    expect(path(RULES, 'NORMAL').ok).toBe(false);
    const stop = path(RULES, 'GALLOP', P(1, 3));
    expect(stop.ok && stop.stoppedByZoneOfControl).toBe(true);
  });

  it('C1: only GALLOP passes through ZoC; NORMAL (incl. CAVALRY_CHARGE) is still stopped', () => {
    expect(path(C1, 'GALLOP').ok).toBe(true);
    expect(path(C1, 'NORMAL').ok).toBe(false);
    expect(C1.units.CAVALRY.movement.basic.zoneOfControlApplies).toBe(true);
    expect(C1.units.CAVALRY.movement.normal.zoneOfControlApplies).toBe(true);
  });

  it('C2: no cavalry profile is stopped; other units and the baseline object are unchanged', () => {
    expect(path(C2, 'GALLOP').ok).toBe(true);
    expect(path(C2, 'NORMAL').ok).toBe(true);
    expect(RULES.units.CAVALRY.movement.gallop?.zoneOfControlApplies).toBe(true);
    expect(C2.units.INFANTRY).toEqual(RULES.units.INFANTRY);
  });
});

describe('1D.3b card AP and draw-threshold variants (D / E)', () => {
  it('ARROW_VOLLEY at 2 AP cannot be played with 1 AP left; at 1 AP (baseline) it can', () => {
    const D1 = ruleset('exp-volley-2ap', [{ kind: 'CARD_AP', card: 'ARROW_VOLLEY', value: 2 }]);
    const spec = (rules: Ruleset) =>
      createBattleState({
        rules,
        units: [
          K0,
          { ...K1, x: 4, y: 6 },
          { id: 'R0', owner: 0, type: 'ARCHER', x: 2, y: 2 },
          { id: 'C1', owner: 1, type: 'CAVALRY', x: 2, y: 4 },
        ],
        bases: [P(0, 0), P(4, 6)],
        activeSeat: 0,
        turnNumber: 5,
        actionPoints: 1,
        hands: [['ARROW_VOLLEY'], []],
      });
    const play = (rules: Ruleset) => {
      const st = spec(rules);
      return applyAction(st, rules, {
        type: 'PLAY_CARD',
        seat: 0,
        cardInstanceId: st.players[0].hand[0]?.id ?? '',
        mode: 'EXCLUSIVE',
        params: { attacks: [{ attackerId: 'R0', targetId: 'C1' }] },
      });
    };
    expect(play(RULES).ok).toBe(true);
    const r = play(D1);
    expect(r.ok).toBe(false);
    expect(D1.cards.CAVALRY_CHARGE.actionPoints).toBe(1);
  });

  it('no-progress limit 15 ends at the 15th turn without progress; baseline still at 20', () => {
    const E1 = ruleset('exp-np-15', [{ kind: 'NO_PROGRESS_LIMIT', value: 15 }]);
    const at = (rules: Ruleset) =>
      createBattleState({
        rules,
        units: [K0, K1],
        bases: [P(0, 0), P(6, 6)],
        activeSeat: 1,
        turnNumber: 30,
        noProgressTurnCount: 14,
      });
    expect(completeTurn(at(E1), E1, 'PLAYER').state.result?.reason).toBe('DRAW_NO_PROGRESS');
    expect(completeTurn(at(RULES), RULES, 'PLAYER').state.result).toBeNull();
  });
});

/** Wrap a battle state into a MatchState valid under `rules` (lone-king rulesets included). */
function wrap(g: GameState, rules: Ruleset): BattleMatchState {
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
  const issues = validateMatchState(m, rules);
  if (issues.length > 0) throw new Error(issues.join('; '));
  return deepFreeze(m);
}

describe('1D.3b lone king: PlayerView, search sandbox and AI immediate win', () => {
  const ARMY = ruleset('exp-lk-army', [{ kind: 'LONE_KING', mode: 'ARMY_ELIMINATED' }]);
  const CD3 = ruleset('exp-lk-3', [{ kind: 'LONE_KING', mode: 'COUNTDOWN', ownTurns: 3 }]);
  // seat 0 can kill seat 1's last unit (archer, 1 HP) with a basic attack; the enemy king is far
  const units: UnitSpec[] = [
    { ...K0, x: 3, y: 0 },
    { ...K1, x: 3, y: 6 },
    { id: 'I0', owner: 0, type: 'INFANTRY', x: 0, y: 3 },
    { id: 'A1', owner: 1, type: 'ARCHER', x: 0, y: 4, hp: 1 },
  ];
  const match = (rules: Ruleset) =>
    wrap(
      createBattleState({
        rules,
        units,
        bases: [P(3, 0), P(3, 6)],
        activeSeat: 0,
        turnNumber: 5,
        hands: [[], []],
      }),
      rules,
    );

  it('PlayerView exposes the public lone-king state; the baseline view has none', () => {
    const v = projectPlayerState(match(CD3), CD3, 1);
    expect(v.phase === 'BATTLE' && v.loneKing).toEqual({
      exempt: [false, false],
      deadline: [null, null],
    });
    const b = projectPlayerState(match(RULES), RULES, 1);
    expect('loneKing' in b).toBe(false);
  });

  it('the observation sandbox rebuilds a valid state including the lone-king state', () => {
    const v = projectPlayerState(match(CD3), CD3, 0);
    if (v.phase !== 'BATTLE') throw new Error('phase');
    const sb = buildSyntheticBattle(v, CD3, 0);
    expect(sb?.state.loneKing).toEqual({ exempt: [false, false], deadline: [null, null] });
    expect(validateGameState(sb?.state as GameState, CD3)).toEqual([]);
  });

  it('immediate-win pre-filter: the last enemy unit is a winning target only under ARMY_ELIMINATED', () => {
    const atk = { type: 'BASIC_ATTACK', seat: 0, unitId: 'I0', targetId: 'A1' } as const;
    expect(couldWinImmediately(atk, 'K1', P(3, 6))).toBe(false); // baseline filter
    expect(couldWinImmediately(atk, 'K1', P(3, 6), new Set(['A1']))).toBe(true);
  });

  const decide = (m: MatchState, rules: Ruleset) => {
    const c = createAgentContext(m, rules, 0);
    if (!c.ok) throw new Error(c.error.code);
    const r = chooseAgentAction({
      context: c.context,
      rules,
      randomState: createAgentRandomState(1, 0),
      config: { ...defaultStrategyConfig('BALANCED'), diagnostics: 'SUMMARY' },
    });
    if (!r.ok) throw new Error('decision');
    return r;
  };

  it('the AI takes the army-eliminating attack as a guaranteed immediate win under ARMY_ELIMINATED', () => {
    const r = decide(match(ARMY), ARMY);
    expect(r.action).toMatchObject({ type: 'BASIC_ATTACK', unitId: 'I0', targetId: 'A1' });
    expect(r.diagnostics?.reason).toMatch(/IMMEDIATE_WIN/);
    const base = decide(match(RULES), RULES);
    expect(base.diagnostics?.reason ?? '').not.toMatch(/IMMEDIATE_WIN/);
  });
});

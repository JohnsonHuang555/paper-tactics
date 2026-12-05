/** Phase 1D.1 §40 C: AI deployment (all modes, finite, hidden-information safe). */
import { describe, expect, it } from 'vitest';
import {
  applyMatchAction,
  createAgentContext,
  createMatch,
  validateMatchState,
  type MatchState,
} from '../../../src/game';
import { createAgentRandomState, type AgentRandomState } from '../../../src/game/ai/agent-random';
import type { StrategyConfig } from '../../../src/game/ai/ai-config';
import { chooseAgentAction } from '../../../src/game/ai/strategy';
import type { Ruleset } from '../../../src/game/config/ruleset';
import { compositionOf, validateCompleteDeployment } from '../../../src/game/deployment/army';
import { presetPlacements } from '../../../src/game/deployment/presets';
import { RULES } from '../helpers';
import { preset, run } from '../match/match-helpers';
import { config, STRATEGIES } from './ai-helpers';
import { CAVALRY_COST_5 } from './experimental-rules';

/** Let one seat deploy alone until it locks; returns the state and the actions used. */
function deploySeat(
  start: MatchState,
  seat: 0 | 1,
  cfg: StrategyConfig,
  rules: Ruleset = RULES,
  seed = 9,
): { state: MatchState; actions: string[] } {
  let s = start;
  let rs: AgentRandomState = createAgentRandomState(seed, seat);
  const actions: string[] = [];
  for (let i = 0; i < 20; i += 1) {
    if (s.kind !== 'DEPLOYMENT' || s.deployments[seat].locked) return { state: s, actions };
    const c = createAgentContext(s, rules, seat);
    if (!c.ok) throw new Error(c.error.code);
    const d = chooseAgentAction({ context: c.context, rules, randomState: rs, config: cfg });
    if (!d.ok) throw new Error(d.reason);
    rs = d.nextRandomState;
    actions.push(d.action.type);
    const r = applyMatchAction(s, rules, d.action);
    if (!r.ok) throw new Error(r.error.code);
    s = r.state;
  }
  throw new Error('deployment did not finish in 20 steps');
}

const fresh = (rules: Ruleset = RULES, seed = 5) => {
  const r = createMatch(rules, { matchId: 'dep', seed });
  if (!r.ok) throw new Error('create');
  return r.state;
};

describe('AI deployment', { timeout: 120_000 }, () => {
  it('every strategy (both seats) completes a legal army within budget and locks in ≤ 3 steps', () => {
    for (const id of STRATEGIES) {
      for (const seat of [0, 1] as const) {
        const { state, actions } = deploySeat(fresh(), seat, config(id));
        if (state.kind !== 'DEPLOYMENT') throw new Error('phase');
        const units = state.deployments[seat].units;
        expect(validateCompleteDeployment(units, RULES, seat)).toEqual([]);
        expect(units.reduce((s, u) => s + RULES.units[u.type].cost, 0)).toBeLessThanOrEqual(20);
        expect(units.length).toBeLessThanOrEqual(7);
        expect(actions.at(-1)).toBe('LOCK_DEPLOYMENT');
        expect(actions.length).toBeLessThanOrEqual(3);
      }
    }
  });

  it('style defaults: DEFENSIVE → 鐵壁陣, CAVALRY_RUSH → 突擊陣, BALANCED → 均衡陣', () => {
    const want = {
      DEFENSIVE: 'DEFENSIVE',
      CAVALRY_RUSH: 'CAVALRY_RUSH',
      BALANCED: 'BALANCED',
    } as const;
    for (const [id, presetId] of Object.entries(want) as [
      keyof typeof want,
      (typeof want)[keyof typeof want],
    ][]) {
      const { state } = deploySeat(fresh(), 0, config(id));
      if (state.kind !== 'DEPLOYMENT') throw new Error('phase');
      expect(compositionOf(state.deployments[0].units)).toEqual(
        compositionOf(
          presetPlacements(RULES, 0, presetId).map((p, i) => ({
            ...p,
            id: `x${i}`,
            owner: 0,
            hp: 1,
            maxHp: 1,
            shield: 0,
          })),
        ),
      );
    }
  });

  it('host-specified FIXED_PRESET / FIXED_COMPOSITION always win over the strategy style', () => {
    const extremes = [
      { INFANTRY: 0, ARCHER: 0, CAVALRY: 0 }, // king only
      { INFANTRY: 4, ARCHER: 2, CAVALRY: 0 }, // no cavalry
      { INFANTRY: 2, ARCHER: 0, CAVALRY: 3 }, // no archer
      { INFANTRY: 0, ARCHER: 2, CAVALRY: 3 }, // no infantry
      { INFANTRY: 0, ARCHER: 4, CAVALRY: 2 }, // archer-heavy
      { INFANTRY: 0, ARCHER: 1, CAVALRY: 4 }, // cavalry-heavy
    ];
    for (const id of STRATEGIES) {
      for (const composition of extremes) {
        const { state, actions } = deploySeat(
          fresh(),
          1,
          config(id, { deployment: { mode: 'FIXED_COMPOSITION', composition } }),
        );
        if (state.kind !== 'DEPLOYMENT') throw new Error('phase');
        expect(compositionOf(state.deployments[1].units)).toEqual(composition);
        expect(actions.length).toBeLessThanOrEqual(1 + 1 + 6 + 1);
      }
      const { state } = deploySeat(
        fresh(),
        0,
        config(id, { deployment: { mode: 'FIXED_PRESET', presetId: 'ARCHER_PRESSURE' } }),
      );
      if (state.kind !== 'DEPLOYMENT') throw new Error('phase');
      expect(compositionOf(state.deployments[0].units)).toEqual({
        INFANTRY: 2,
        ARCHER: 4,
        CAVALRY: 0,
      });
    }
  });

  it('FIXED_COMPOSITION over an existing different board clears once, never loops', () => {
    const start = run(fresh(), [preset(0, 'CAVALRY_RUSH')]).state;
    const { actions } = deploySeat(
      start,
      0,
      config('BALANCED', {
        deployment: {
          mode: 'FIXED_COMPOSITION',
          composition: { INFANTRY: 2, ARCHER: 2, CAVALRY: 0 },
        },
      }),
    );
    expect(actions.filter((a) => a === 'CLEAR_DEPLOYMENT')).toHaveLength(1);
    expect(actions[0]).toBe('CLEAR_DEPLOYMENT');
  });

  it('illegal host formation → INVALID_CONFIG (no silent change)', () => {
    const c = createAgentContext(fresh(), RULES, 0);
    if (!c.ok) throw new Error('ctx');
    const d = chooseAgentAction({
      context: c.context,
      rules: RULES,
      randomState: createAgentRandomState(1, 0),
      config: config('BALANCED', {
        deployment: {
          mode: 'FIXED_COMPOSITION',
          composition: { INFANTRY: 4, ARCHER: 4, CAVALRY: 0 },
        },
      }),
    });
    expect(d).toMatchObject({ ok: false, reason: 'INVALID_CONFIG' });
    const exp = createAgentContext(fresh(CAVALRY_COST_5), CAVALRY_COST_5, 0);
    if (!exp.ok) throw new Error('ctx');
    const d2 = chooseAgentAction({
      context: exp.context,
      rules: CAVALRY_COST_5,
      randomState: createAgentRandomState(1, 0),
      config: config('BALANCED', { deployment: { mode: 'FIXED_PRESET', presetId: 'BALANCED' } }),
    });
    expect(d2).toMatchObject({ ok: false, reason: 'INVALID_CONFIG' });
  });

  it('experimental ruleset (cavalry cost 5): style presets that became illegal fall back to auto-complete', () => {
    for (const id of STRATEGIES) {
      const { state, actions } = deploySeat(fresh(CAVALRY_COST_5), 0, config(id), CAVALRY_COST_5);
      if (state.kind !== 'DEPLOYMENT') throw new Error('phase');
      expect(validateCompleteDeployment(state.deployments[0].units, CAVALRY_COST_5, 0)).toEqual([]);
      expect(validateMatchState(state, CAVALRY_COST_5)).toEqual([]);
      if (id === 'BALANCED' || id === 'CAVALRY_RUSH')
        expect(actions[0]).toBe('AUTO_COMPLETE_DEPLOYMENT');
    }
  });

  it('deployment never reads the enemy: different secret enemy formations → identical decisions', () => {
    for (const id of STRATEGIES) {
      const results = (['BALANCED', 'DEFENSIVE', 'CAVALRY_RUSH'] as const).map((enemy) => {
        const s = run(fresh(), [preset(1, enemy)]).state;
        return JSON.stringify(deploySeat(s, 0, config(id)).actions);
      });
      expect(new Set(results).size).toBe(1);
    }
  });
});

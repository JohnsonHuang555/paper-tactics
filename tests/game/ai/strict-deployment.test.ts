/** Phase 1D.1a F02 / §16: strict FIXED_* deployment and host formation verification. */
import { describe, expect, it } from 'vitest';
import {
  applyMatchAction,
  createAgentContext,
  createMatch,
  type MatchState,
} from '../../../src/game';
import { createAgentRandomState } from '../../../src/game/ai/agent-random';
import type { DeploymentPolicy } from '../../../src/game/ai/ai-config';
import { decideDeployment } from '../../../src/game/ai/deployment/deployment-strategy';
import { chooseAgentAction } from '../../../src/game/ai/strategy';
import type { Ruleset } from '../../../src/game/config/ruleset';
import type { MatchAction } from '../../../src/game/domain/action';
import {
  expectedFormation,
  verifyFormation,
} from '../../../src/game/experiment/formation-verification';
import { RULES } from '../helpers';
import { config } from './ai-helpers';

const fresh = (rules: Ruleset = RULES): MatchState => {
  const r = createMatch(rules, { matchId: 'strict', seed: 3 });
  if (!r.ok) throw new Error('create');
  return r.state;
};
const ctx = (s: MatchState, seat: 0 | 1 = 0, rules: Ruleset = RULES) => {
  const c = createAgentContext(s, rules, seat);
  if (!c.ok || c.context.observation.phase !== 'DEPLOYMENT') throw new Error('ctx');
  return { view: c.context.observation, legal: c.context.legalActions };
};
const step = (s: MatchState, a: MatchAction, rules: Ruleset = RULES) => {
  const r = applyMatchAction(s, rules, a);
  if (!r.ok) throw new Error(r.error.code);
  return r.state;
};
const COMP: DeploymentPolicy = {
  mode: 'FIXED_COMPOSITION',
  composition: { INFANTRY: 2, ARCHER: 1, CAVALRY: 1 },
};
const PRESET: DeploymentPolicy = { mode: 'FIXED_PRESET', presetId: 'DEFENSIVE' };
const rs = createAgentRandomState(1, 0);

/** Drive seat 0 to lock with `policy`; returns the actions taken (never > 20). */
function drive(policy: DeploymentPolicy, start = fresh()) {
  let s = start;
  const types: string[] = [];
  for (let i = 0; i < 20; i += 1) {
    if (s.kind !== 'DEPLOYMENT' || s.deployments[0].locked) return { s, types };
    const { view, legal } = ctx(s);
    const d = decideDeployment(view, legal, RULES, config('BALANCED', { deployment: policy }), rs);
    if (!d.ok) throw new Error(d.reason);
    types.push(d.action.type);
    s = step(s, d.action);
  }
  throw new Error('no lock');
}

describe('F02 strict FIXED_* deployment', () => {
  it('FIXED_COMPOSITION builds exactly the composition, never AUTO_COMPLETE, locks only when complete', () => {
    const { s, types } = drive(COMP);
    expect(types).not.toContain('AUTO_COMPLETE_DEPLOYMENT');
    expect(types.at(-1)).toBe('LOCK_DEPLOYMENT');
    expect(types.indexOf('LOCK_DEPLOYMENT')).toBe(types.length - 1);
    if (s.kind !== 'DEPLOYMENT') throw new Error('phase');
    expect(verifyFormation(RULES, 0, COMP, s.deployments[0].units).verified).toBe(true);
  });

  it('FIXED_PRESET applies the preset then locks, and only that preset', () => {
    const { s, types } = drive(PRESET);
    expect(types).toEqual(['APPLY_FORMATION_PRESET', 'LOCK_DEPLOYMENT']);
    if (s.kind !== 'DEPLOYMENT') throw new Error('phase');
    expect(verifyFormation(RULES, 0, PRESET, s.deployments[0].units).verified).toBe(true);
  });

  it('a foreign board is cleared once, then rebuilt (no early lock on a partial / wrong board)', () => {
    const start = step(fresh(), {
      type: 'APPLY_FORMATION_PRESET',
      seat: 0,
      presetId: 'CAVALRY_RUSH',
    });
    const { types } = drive(COMP, start);
    expect(types[0]).toBe('CLEAR_DEPLOYMENT');
    expect(types.filter((t) => t === 'CLEAR_DEPLOYMENT')).toHaveLength(1);
    expect(types.at(-1)).toBe('LOCK_DEPLOYMENT');
  });

  it('a required step missing from the legal set → DEPLOYMENT_TARGET_UNREACHABLE (no fallback)', () => {
    const { view, legal } = ctx(fresh());
    const noPlace = legal.filter((a) => a.type !== 'PLACE_UNIT');
    const d = decideDeployment(view, noPlace, RULES, config('BALANCED', { deployment: COMP }), rs);
    expect(d).toMatchObject({ ok: false, reason: 'DEPLOYMENT_TARGET_UNREACHABLE' });
    const noPreset = legal.filter((a) => a.type !== 'APPLY_FORMATION_PRESET');
    const p = decideDeployment(
      view,
      noPreset,
      RULES,
      config('BALANCED', { deployment: PRESET }),
      rs,
    );
    expect(p).toMatchObject({ ok: false, reason: 'DEPLOYMENT_TARGET_UNREACHABLE' });
  });

  it('partially reachable target: after some placements the next one is unreachable → failure, not lock', () => {
    let s = fresh();
    const { view: v0, legal: l0 } = ctx(s);
    const first = decideDeployment(v0, l0, RULES, config('BALANCED', { deployment: COMP }), rs);
    if (!first.ok) throw new Error('first');
    s = step(s, first.action);
    const { view, legal } = ctx(s);
    const only = legal.filter(
      (a) => a.type === 'LOCK_DEPLOYMENT' || a.type === 'AUTO_COMPLETE_DEPLOYMENT',
    );
    const d = decideDeployment(view, only, RULES, config('BALANCED', { deployment: COMP }), rs);
    expect(d).toMatchObject({ ok: false, reason: 'DEPLOYMENT_TARGET_UNREACHABLE' });
  });

  it('a composition beyond the unit capacity / budget is an explicit INVALID_CONFIG, never another army', () => {
    const big: DeploymentPolicy = {
      mode: 'FIXED_COMPOSITION',
      composition: { INFANTRY: 9, ARCHER: 0, CAVALRY: 0 },
    };
    const { view, legal } = ctx(fresh());
    expect(
      decideDeployment(view, legal, RULES, config('BALANCED', { deployment: big }), rs),
    ).toMatchObject({ ok: false, reason: 'INVALID_CONFIG' });
    expect(expectedFormation(RULES, 0, big)).toBeNull();
    const c = createAgentContext(fresh(), RULES, 0);
    if (!c.ok) throw new Error('ctx');
    const r = chooseAgentAction({
      context: c.context,
      rules: RULES,
      randomState: rs,
      config: config('BALANCED', { deployment: big }),
    });
    expect(r.ok).toBe(false);
  });

  it('STRATEGY_DEFAULT still falls back (only mode allowed to)', () => {
    const { view, legal } = ctx(fresh());
    const onlyAuto = legal.filter((a) => a.type === 'AUTO_COMPLETE_DEPLOYMENT');
    const d = decideDeployment(view, onlyAuto, RULES, config('BALANCED'), rs);
    expect(d.ok && d.action.type).toBe('AUTO_COMPLETE_DEPLOYMENT');
  });
});

describe('host formation verification', () => {
  const built = () => {
    const { s } = drive(COMP);
    if (s.kind !== 'DEPLOYMENT') throw new Error('phase');
    return s.deployments[0].units;
  };
  it('detects composition, placement and cost mismatches', () => {
    const units = built();
    const moved = units.map((u, i) =>
      i === units.length - 1 ? { ...u, position: { x: 6, y: 1 } } : u,
    );
    const r1 = verifyFormation(RULES, 0, COMP, moved);
    expect(r1.verified).toBe(false);
    expect(r1.issues).toContain('placement differs');
    const dropped = units.filter((u) => u.type !== 'ARCHER');
    const r2 = verifyFormation(RULES, 0, COMP, dropped);
    expect(r2.issues).toEqual(expect.arrayContaining(['composition differs', 'army cost differs']));
    const preset = verifyFormation(RULES, 0, PRESET, units);
    expect(preset.verified).toBe(false);
  });
  it('STRATEGY_DEFAULT has no expectation; only own units are compared', () => {
    expect(verifyFormation(RULES, 0, { mode: 'STRATEGY_DEFAULT' }, built()).verified).toBe(true);
    const other = built().map((u) => ({ ...u, owner: 1 as const }));
    expect(verifyFormation(RULES, 0, COMP, [...built(), ...other]).verified).toBe(true);
  });
});

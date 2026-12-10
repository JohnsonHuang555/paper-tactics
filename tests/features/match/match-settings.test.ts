/** Phase 3A: Match Settings — explicit, validated, frozen; turn time is host policy. */
import { describe, expect, it } from 'vitest';
import { V1_3, V1_4_PLAYTEST } from '../../../src/game/config';
import {
  DEFAULT_MATCH_SETTINGS,
  DEFAULT_TURN_TIME,
  parseMatchSettings,
  publicSettings,
  rulesetOf,
  strategyConfigOf,
  TURN_TIME_OPTIONS,
  turnSecondsOf,
} from '../../../src/features/match/runtime/match-settings';
import { getStrategyConfig } from '../../../src/game/ai/strategy';

const ok = (input: unknown) => {
  const r = parseMatchSettings(input);
  if (!r.ok) throw new Error(r.issues.join('; '));
  return r.settings;
};
const issues = (input: unknown) => {
  const r = parseMatchSettings(input);
  return r.ok ? [] : r.issues;
};

describe('match settings', () => {
  it('defaults: PLAYER_VS_AI, v1.4-playtest, 45 s, deployment 60 s, BASELINE_1D1B on seat 1', () => {
    const s = ok({});
    expect(s).toEqual(DEFAULT_MATCH_SETTINGS);
    expect(s.rulesetId).toBe('v1.4-playtest');
    expect(s.turnTime).toEqual({ kind: 'SECONDS', seconds: 45 });
    expect(DEFAULT_TURN_TIME).toEqual({ kind: 'SECONDS', seconds: 45 });
    expect(s.deploymentSeconds).toBe(60);
    expect(s.ai).toEqual({ seat: 1, profileId: 'BASELINE_1D1B' });
    expect(Object.isFrozen(s)).toBe(true);
  });

  it('turn time options are 不限時 / 30 / 45 / 60 / 90; unlimited is an explicit kind, never 0', () => {
    expect(TURN_TIME_OPTIONS.map(turnSecondsOf)).toEqual([null, 30, 45, 60, 90]);
    for (const seconds of [30, 45, 60, 90])
      expect(ok({ turnTime: { kind: 'SECONDS', seconds } }).turnTime).toEqual({
        kind: 'SECONDS',
        seconds,
      });
    expect(ok({ turnTime: { kind: 'UNLIMITED' } }).turnTime).toEqual({ kind: 'UNLIMITED' });
    for (const bad of [
      { kind: 'SECONDS', seconds: 0 },
      { kind: 'SECONDS', seconds: 40 },
      { kind: 'SECONDS', seconds: -1 },
      { kind: 'UNLIMITED', seconds: 0 },
      0,
      null,
      45,
    ])
      expect(issues({ turnTime: bad }).length, JSON.stringify(bad)).toBeGreaterThan(0);
  });

  it('rulesets: v1.4-playtest and v1.3 only, resolved to the shipped objects', () => {
    expect(rulesetOf(ok({ rulesetId: 'v1.3' }).rulesetId)).toBe(V1_3);
    expect(rulesetOf(ok({}).rulesetId)).toBe(V1_4_PLAYTEST);
    for (const id of ['v1.2-baseline', 'v1.4', 'exp-lk-5', 'toString'])
      expect(issues({ rulesetId: id }).length, id).toBeGreaterThan(0);
  });

  it('modes: hot-seat has no AI; PLAYER_VS_AI needs a valid AI; deployment time is fixed', () => {
    expect(ok({ mode: 'HOT_SEAT' }).ai).toBeNull();
    expect(issues({ mode: 'HOT_SEAT', ai: { seat: 1, profileId: 'BASELINE_1D1B' } })).toEqual([
      'ai must be absent in HOT_SEAT',
    ]);
    expect(ok({ ai: { seat: 0 } }).ai).toEqual({ seat: 0, profileId: 'BASELINE_1D1B' });
    expect(issues({ ai: { seat: 2 } }).length).toBeGreaterThan(0);
    expect(issues({ ai: { profileId: 'CANDIDATE_A' } }).length).toBeGreaterThan(0);
    expect(issues({ mode: 'ONLINE' }).length).toBeGreaterThan(0);
    expect(issues({ deploymentSeconds: 90 })).toEqual(['deploymentSeconds is fixed at 60']);
    expect(issues({ extra: 1 })).toEqual(['unknown settings keys: extra']);
    expect(issues(null)).toEqual(['settings must be an object']);
  });

  it('seeds are optional uint32 and never part of the public settings', () => {
    const s = ok({ seeds: { match: 1, ai: 0xffffffff } });
    expect(s.seeds).toEqual({ match: 1, ai: 0xffffffff });
    expect(publicSettings(s)).not.toHaveProperty('seeds');
    for (const bad of [
      { match: -1, ai: 0 },
      { match: 1.5, ai: 0 },
      { match: 1 },
      { match: 1, ai: 2, x: 3 },
    ])
      expect(issues({ seeds: bad }).length, JSON.stringify(bad)).toBeGreaterThan(0);
  });

  it('BASELINE_1D1B is the unchanged BALANCED strategy config', () => {
    expect(strategyConfigOf('BASELINE_1D1B')).toEqual(getStrategyConfig('BALANCED'));
  });
});

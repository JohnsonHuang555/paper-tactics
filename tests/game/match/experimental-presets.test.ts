/**
 * Phase 1D.1 P2-01: formation presets and auto-completion under experimental
 * rulesets. The formal v1.2-baseline behaviour is unchanged.
 */
import { describe, expect, it } from 'vitest';
import {
  applyMatchAction,
  applyMatchSystemCommand,
  createAgentContext,
  createMatch,
  validateMatchState,
  type MatchState,
} from '../../../src/game';
import type { Ruleset } from '../../../src/game/config/ruleset';
import { V1_2_BASELINE } from '../../../src/game/config/v1.2-baseline';
import { compositionOf, validateCompleteDeployment } from '../../../src/game/deployment/army';
import { placementsForComposition } from '../../../src/game/deployment/auto-complete';
import { FORMATION_PRESET_IDS, presetIssues } from '../../../src/game/deployment/presets';
import { ARCHER_MAX_2, CAVALRY_COST_5 } from '../ai/experimental-rules';
import { legacyLegalActions } from '../ai/legacy-oracle';
import { snapshot } from '../helpers';

const start = (rules: Ruleset, seed = 77): MatchState => {
  const r = createMatch(rules, { matchId: 'exp', seed });
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
};
const ctx = (s: MatchState, rules: Ruleset, seat: 0 | 1) => {
  const r = createAgentContext(s, rules, seat);
  if (!r.ok) throw new Error(r.error.code);
  return r.context.legalActions;
};
const presetsIn = (l: readonly { type: string; presetId?: string }[]) =>
  l.filter((a) => a.type === 'APPLY_FORMATION_PRESET').map((a) => a.presetId);

describe('P2-01 presets are validated against the current ruleset', { timeout: 120_000 }, () => {
  it('baseline: all four presets legal, unchanged', () => {
    for (const id of FORMATION_PRESET_IDS) {
      for (const seat of [0, 1] as const) expect(presetIssues(V1_2_BASELINE, seat, id)).toEqual([]);
    }
    expect(presetsIn(ctx(start(V1_2_BASELINE), V1_2_BASELINE, 0))).toEqual([
      ...FORMATION_PRESET_IDS,
    ]);
  });

  it('cavalry cost 5: BALANCED (22) and CAVALRY_RUSH (23) disappear from the query and are rejected', () => {
    const s = start(CAVALRY_COST_5);
    for (const seat of [0, 1] as const) {
      expect(presetsIn(ctx(s, CAVALRY_COST_5, seat))).toEqual(['DEFENSIVE', 'ARCHER_PRESSURE']);
      for (const presetId of ['BALANCED', 'CAVALRY_RUSH'] as const) {
        const before = snapshot(s);
        const r = applyMatchAction(s, CAVALRY_COST_5, {
          type: 'APPLY_FORMATION_PRESET',
          seat,
          presetId,
        });
        expect(r.ok ? 'OK' : r.error.code).toBe('INVALID_DEPLOYMENT');
        expect(r.state).toBe(s);
        expect(snapshot(s)).toBe(before); // no unit id consumed
      }
    }
  });

  it('archer max 2: ARCHER_PRESSURE disappears', () => {
    expect(presetsIn(ctx(start(ARCHER_MAX_2), ARCHER_MAX_2, 1))).toEqual([
      'BALANCED',
      'DEFENSIVE',
      'CAVALRY_RUSH',
    ]);
  });

  it('optimized query = legacy oracle under experimental rulesets (empty, partial, preset applied)', () => {
    for (const rules of [CAVALRY_COST_5, ARCHER_MAX_2]) {
      const s0 = start(rules);
      const steps: unknown[] = [
        { type: 'PLACE_UNIT', seat: 0, unitType: 'KING', position: { x: 3, y: 0 } },
        { type: 'PLACE_UNIT', seat: 0, unitType: 'CAVALRY', position: { x: 0, y: 1 } },
        { type: 'APPLY_FORMATION_PRESET', seat: 1, presetId: 'DEFENSIVE' },
      ];
      let s = s0;
      for (const a of [null, ...steps]) {
        if (a !== null) {
          const r = applyMatchAction(s, rules, a);
          expect(r.ok).toBe(true);
          s = r.state;
        }
        for (const seat of [0, 1] as const) {
          expect(ctx(s, rules, seat)).toEqual(legacyLegalActions(s, rules, seat));
        }
      }
    }
  });
});

describe(
  'P2-01 auto-completion of an empty deployment under experimental rulesets',
  { timeout: 120_000 },
  () => {
    it('baseline still uses the fixed 均衡陣 (usedPreset = true)', () => {
      const r = applyMatchAction(start(V1_2_BASELINE), V1_2_BASELINE, {
        type: 'AUTO_COMPLETE_DEPLOYMENT',
        seat: 0,
      });
      const ev = r.events.find((e) => e.type === 'DEPLOYMENT_AUTO_COMPLETED');
      expect(ev !== undefined && 'usedPreset' in ev && ev.usedPreset).toBe(true);
    });

    it('cavalry cost 5: the adaptation policy builds a legal army (usedPreset = false)', () => {
      const s = start(CAVALRY_COST_5);
      expect(ctx(s, CAVALRY_COST_5, 0).some((a) => a.type === 'AUTO_COMPLETE_DEPLOYMENT')).toBe(
        true,
      );
      const r = applyMatchAction(s, CAVALRY_COST_5, { type: 'AUTO_COMPLETE_DEPLOYMENT', seat: 0 });
      expect(r.ok).toBe(true);
      if (!r.ok || r.state.kind !== 'DEPLOYMENT') return;
      const units = r.state.deployments[0].units;
      expect(validateCompleteDeployment(units, CAVALRY_COST_5, 0)).toEqual([]);
      const ev = r.events.find((e) => e.type === 'DEPLOYMENT_AUTO_COMPLETED');
      expect(ev !== undefined && 'usedPreset' in ev && ev.usedPreset).toBe(false);
    });

    it('cavalry cost 5: an empty-deployment timeout still reaches a valid REVEAL', () => {
      const s = start(CAVALRY_COST_5);
      const r = applyMatchSystemCommand(s, CAVALRY_COST_5, {
        type: 'DEPLOYMENT_TIMEOUT',
        matchId: 'exp',
        phase: 'DEPLOYMENT',
      });
      expect(r.ok).toBe(true);
      expect(r.state.kind).toBe('REVEAL');
      expect(validateMatchState(r.state, CAVALRY_COST_5)).toEqual([]);
    });
  },
);

describe('FIXED_COMPOSITION placement (shared with AI deployment)', { timeout: 120_000 }, () => {
  it('every legal baseline composition places a legal complete army for both seats', () => {
    for (const i of [0, 1, 2, 3, 4]) {
      for (const a of [0, 1, 2, 3, 4]) {
        for (const c of [0, 1, 2, 3, 4]) {
          const comp = { INFANTRY: i, ARCHER: a, CAVALRY: c };
          for (const seat of [0, 1] as const) {
            const r = placementsForComposition(V1_2_BASELINE, seat, comp);
            if (!r.ok) continue;
            const units = r.added.map((p, k) => ({
              id: `u${seat}-candidate-${k}`,
              owner: seat,
              type: p.type,
              position: p.position,
              hp: V1_2_BASELINE.units[p.type].hp,
              maxHp: V1_2_BASELINE.units[p.type].hp,
              shield: 0,
            }));
            expect(validateCompleteDeployment(units, V1_2_BASELINE, seat)).toEqual([]);
            expect(compositionOf(units)).toEqual(comp);
          }
        }
      }
    }
    expect(
      placementsForComposition(V1_2_BASELINE, 0, { INFANTRY: 4, ARCHER: 4, CAVALRY: 0 }).ok,
    ).toBe(false);
  });
});

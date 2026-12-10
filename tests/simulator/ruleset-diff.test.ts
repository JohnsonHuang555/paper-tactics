/** Phase 1D.3b Task 1: ruleset diff whitelist (declared comparisons) and experimental-ruleset isolation. */
import { describe, expect, it } from 'vitest';
import { V1_2_BASELINE } from '../../src/game/config/v1.2-baseline';
import { parseExperimentConfig } from '../../src/game/simulator/experiment-config';
import {
  resolveRuleset,
  rulesetContentHash,
  rulesetContractIssues,
  rulesetDiff,
  validateRulesetComparison,
} from '../../src/game/simulator/rulesets';
import { quickConfig } from './helpers';

const rules = (id: string, patches: unknown[]) => {
  const r = resolveRuleset({ id, patches } as never);
  if (!r.ok) throw new Error(r.issues.join('; '));
  return r.ruleset.rules;
};
const kingHp3 = rules('exp-king-hp-3', [{ kind: 'KING_HP', value: 3 }]);

describe('1D.3b ruleset diff', () => {
  it('lists exactly the changed leaf paths (version label excluded)', () => {
    expect(rulesetDiff(V1_2_BASELINE, V1_2_BASELINE)).toEqual([]);
    expect(rulesetDiff(V1_2_BASELINE, kingHp3)).toEqual([
      { path: 'units.KING.hp', before: 4, after: 3 },
    ]);
    const two = rules('exp-two', [
      { kind: 'NO_PROGRESS_LIMIT', value: 15 },
      { kind: 'CARD_AP', card: 'ARROW_VOLLEY', value: 2 },
    ]);
    expect(rulesetDiff(V1_2_BASELINE, two).map((c) => c.path)).toEqual([
      'cards.ARROW_VOLLEY.actionPoints',
      'draw.noProgressTurnLimit',
    ]);
  });

  it('a comparison passes only when the actual diff equals the declared whitelist', () => {
    const spec = (changes: { path: string; before: unknown; after: unknown }[]) => ({
      baseline: 'v1.2-baseline',
      candidate: 'exp-king-hp-3',
      changes,
    });
    expect(
      validateRulesetComparison(
        spec([{ path: 'units.KING.hp', before: 4, after: 3 }]),
        V1_2_BASELINE,
        kingHp3,
      ),
    ).toEqual([]);
    // wrong expected values
    expect(
      validateRulesetComparison(
        spec([{ path: 'units.KING.hp', before: 4, after: 2 }]),
        V1_2_BASELINE,
        kingHp3,
      )[0],
    ).toMatch(/declared 4 → 2/);
    // an undeclared extra difference
    const both = rules('exp-both', [
      { kind: 'KING_HP', value: 3 },
      { kind: 'NO_PROGRESS_LIMIT', value: 15 },
    ]);
    expect(
      validateRulesetComparison(
        spec([{ path: 'units.KING.hp', before: 4, after: 3 }]),
        V1_2_BASELINE,
        both,
      ),
    ).toEqual([
      expect.stringMatching(/undeclared ruleset difference at draw\.noProgressTurnLimit/),
    ]);
    // a declared change that does not happen
    expect(
      validateRulesetComparison(
        spec([
          { path: 'units.KING.hp', before: 4, after: 3 },
          { path: 'turn.actionPoints', before: 2, after: 3 },
        ]),
        V1_2_BASELINE,
        kingHp3,
      ),
    ).toEqual([expect.stringMatching(/declared change turn\.actionPoints does not occur/)]);
    expect(validateRulesetComparison(spec([]), V1_2_BASELINE, kingHp3)).toContainEqual(
      expect.stringMatching(/≥ 1 change/),
    );
  });

  const cfg = (comparisons: unknown) =>
    quickConfig({
      rulesets: [
        { id: 'v1.2-baseline' },
        { id: 'exp-king-hp-3', patches: [{ kind: 'KING_HP', value: 3 }] },
      ],
      rulesetComparisons: comparisons,
    });

  it('an experiment config with an undeclared or mis-declared difference is rejected (never run)', () => {
    const okCfg = parseExperimentConfig(
      cfg([
        {
          baseline: 'v1.2-baseline',
          candidate: 'exp-king-hp-3',
          changes: [{ path: 'units.KING.hp', before: 4, after: 3 }],
        },
      ]),
    );
    expect(okCfg.ok).toBe(true);
    const bad = parseExperimentConfig(
      cfg([
        {
          baseline: 'v1.2-baseline',
          candidate: 'exp-king-hp-3',
          changes: [{ path: 'units.CAVALRY.hp', before: 3, after: 2 }],
        },
      ]),
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.issues.join('\n')).toMatch(/undeclared ruleset difference at units\.KING\.hp/);
      expect(bad.issues.join('\n')).toMatch(/declared change units\.CAVALRY\.hp does not occur/);
    }
    const unknown = parseExperimentConfig(
      cfg([{ baseline: 'v1.2-baseline', candidate: 'exp-x', changes: [{ path: 'a', after: 1 }] }]),
    );
    expect(unknown.ok).toBe(false);
  });

  it('configs without comparisons keep their identity hash (backward compatible)', () => {
    const a = parseExperimentConfig(quickConfig());
    if (!a.ok) throw new Error('config');
    expect('rulesetComparisons' in a.experiment.config).toBe(false);
  });

  it('experimental rulesets never modify the formal baseline object or its hash', () => {
    const before = JSON.stringify(V1_2_BASELINE);
    const hash = rulesetContentHash(V1_2_BASELINE);
    rules('exp-iso', [{ kind: 'KING_HP', value: 2 }]);
    expect(JSON.stringify(V1_2_BASELINE)).toBe(before);
    expect(rulesetContentHash(V1_2_BASELINE)).toBe(hash);
    expect(Object.isFrozen(kingHp3)).toBe(true);
    expect(V1_2_BASELINE.units.KING.hp).toBe(4);
  });
});

describe('1D.3b.1 F03 rulesetContractIssues', () => {
  const resolved = (id: string, patches: unknown[]) => {
    const r = resolveRuleset({ id, patches } as never);
    if (!r.ok) throw new Error(r.issues.join('; '));
    return r.ruleset;
  };
  const base = resolved('v1.2-baseline', []);
  const cand = resolved('exp-king-hp-3', [{ kind: 'KING_HP', value: 3 }]);
  const spec = (over: Record<string, unknown> = {}) => ({
    baseline: 'v1.2-baseline',
    candidate: 'exp-king-hp-3',
    changes: [{ path: 'units.KING.hp', before: 4, after: 3 }],
    ...over,
  });
  it('valid contract → no issue', () => {
    expect(rulesetContractIssues([spec()], base, cand)).toEqual([]);
  });
  it('missing, duplicated, wrong-baseline or wrong-value contracts are reported', () => {
    expect(rulesetContractIssues(undefined, base, cand)[0]).toMatch(/no rulesetComparisons entry/);
    expect(rulesetContractIssues([], base, cand)[0]).toMatch(/no rulesetComparisons entry/);
    expect(rulesetContractIssues([spec(), spec()], base, cand)[0]).toMatch(/more than one/);
    expect(rulesetContractIssues([spec({ baseline: 'exp-other' })], base, cand)[0]).toMatch(
      /declared against exp-other/,
    );
    expect(
      rulesetContractIssues(
        [spec({ changes: [{ path: 'units.KING.hp', before: 4, after: 2 }] })],
        base,
        cand,
      )[0],
    ).toMatch(/declared 4 → 2/);
  });
});

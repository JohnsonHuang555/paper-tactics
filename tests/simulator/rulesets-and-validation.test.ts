/** Phase 1D.2: every experimental patch, manifest integrity checks and batch guards. */
import { describe, expect, it } from 'vitest';
import { V1_2_BASELINE } from '../../src/game/config/v1.2-baseline';
import { batchContext, matchConfigForCase, runManifestCase } from '../../src/game/simulator/batch';
import {
  validateManifest,
  type ExperimentManifest,
} from '../../src/game/simulator/experiment-manifest';
import { REFERENCE_FORMATIONS, formationIssues } from '../../src/game/simulator/formations';
import { hashJson } from '../../src/game/simulator/hash';
import {
  parseRulesetPatch,
  resolveRuleset,
  rulesetContentHash,
  type RulesetPatch,
} from '../../src/game/simulator/rulesets';
import { manifestOf, quickConfig } from './helpers';

const resolve = (patches: RulesetPatch[]) => {
  const r = resolveRuleset({ id: 'exp-t', patches });
  if (!r.ok) throw new Error(r.issues.join('; '));
  return r.ruleset;
};

describe('experimental ruleset patches', () => {
  it('each patch changes exactly its field on a COPY; the formal baseline is never modified', () => {
    const before = JSON.stringify(V1_2_BASELINE);
    expect(resolve([{ kind: 'KING_HP', value: 3 }]).rules.units.KING.hp).toBe(3);
    expect(resolve([{ kind: 'UNIT_HP', unit: 'ARCHER', value: 3 }]).rules.units.ARCHER.hp).toBe(3);
    expect(
      resolve([{ kind: 'UNIT_COST', unit: 'INFANTRY', value: 2 }]).rules.units.INFANTRY.cost,
    ).toBe(2);
    expect(resolve([{ kind: 'ARMY_BUDGET', value: 22 }]).rules.army.budget).toBe(22);
    expect(
      resolve([{ kind: 'CARD_AP', card: 'PINCER', value: 2 }]).rules.cards.PINCER.actionPoints,
    ).toBe(2);
    const counts = resolve([{ kind: 'CARD_COUNTS', counts: { REPOSITION: 2, MOBILIZE: 4 } }]).rules
      .cards;
    expect([counts.REPOSITION.count, counts.MOBILIZE.count]).toEqual([2, 4]);
    expect(resolve([{ kind: 'NO_PROGRESS_LIMIT', value: 12 }]).rules.draw.noProgressTurnLimit).toBe(
      12,
    );
    expect(resolve([{ kind: 'TOTAL_TURN_LIMIT', value: 40 }]).rules.draw.totalTurnLimit).toBe(40);
    const tc = resolve([{ kind: 'TACTICAL_CONVERSION', enabled: false, perTurn: 2 }]).rules
      .tacticalConversion;
    expect([tc.enabled, tc.perTurn]).toEqual([false, 2]);
    const r = resolve([{ kind: 'KING_HP', value: 3 }]);
    expect(r.rules.version).toBe('exp-t');
    expect(Object.isFrozen(r.rules.units.KING)).toBe(true);
    expect(JSON.stringify(V1_2_BASELINE)).toBe(before);
  });

  it('content hash ignores the id; the baseline hash is stable; duplicate patches are rejected', () => {
    const a = resolveRuleset({ id: 'exp-a', patches: [{ kind: 'KING_HP', value: 3 }] });
    const b = resolveRuleset({ id: 'exp-b', patches: [{ kind: 'KING_HP', value: 3 }] });
    expect(a.ok && b.ok && a.ruleset.hash === b.ruleset.hash).toBe(true);
    expect(rulesetContentHash(V1_2_BASELINE)).toBe(hashJson({ ...V1_2_BASELINE, version: '' }));
    const dup = resolveRuleset({
      id: 'exp-a',
      patches: [
        { kind: 'KING_HP', value: 3 },
        { kind: 'KING_HP', value: 2 },
      ],
    });
    expect(dup.ok).toBe(false);
  });

  it.each([
    [{ kind: 'UNIT_HP', unit: 'KING', value: 3 }, /unit/],
    [{ kind: 'UNIT_COST', unit: 'CAVALRY', value: 0 }, /\[1, 20\]/],
    [{ kind: 'ARMY_BUDGET', value: 1.5 }, /integer/],
    [{ kind: 'CARD_COUNTS', counts: {} }, /non-empty/],
    [{ kind: 'CARD_COUNTS', counts: { ASSAULT: -1 } }, /\[0, 30\]/],
    [{ kind: 'CARD_COUNTS', counts: { NOPE: 1 } }, /unknown card NOPE/],
    [{ kind: 'NO_PROGRESS_LIMIT', value: 1 }, /\[2, 200\]/],
    [{ kind: 'TOTAL_TURN_LIMIT', value: 'x' }, /\[2, 1000\]/],
    [{ kind: 'TACTICAL_CONVERSION', enabled: 'yes', perTurn: 1 }, /boolean/],
    ['KING_HP', /must be an object/],
  ])('patch %j is rejected', (p, re) => {
    const issues: string[] = [];
    expect(parseRulesetPatch(p, 'p', issues)).toBeNull();
    expect(issues.join('\n')).toMatch(re);
  });

  it('formation legality is checked per ruleset (budget and per-type limits)', () => {
    const f04 = REFERENCE_FORMATIONS.find((f) => f.id === 'F04');
    if (f04 === undefined) throw new Error('F04');
    const capped = resolveRuleset({
      id: 'exp-archer-max-2',
      patches: [{ kind: 'ARMY_BUDGET', value: 15 }],
    });
    if (!capped.ok) throw new Error('ruleset');
    expect(formationIssues(capped.ruleset.rules, f04).join()).toMatch(/not a legal army/);
  });
});

describe('manifest integrity checks', { timeout: 120_000 }, () => {
  const { exp, manifest } = manifestOf(quickConfig());
  const rehash = (m: ExperimentManifest): ExperimentManifest => {
    const body: Record<string, unknown> = { ...m };
    delete body['manifestHash'];
    return { ...m, manifestHash: hashJson(body) };
  };
  const first = manifest.cases[0];
  if (first === undefined) throw new Error('case');
  it.each([
    ['engine version', { engineVersion: 'phase-0' }, /engineVersion/],
    ['random version', { engineRandomVersion: 1 }, /engineRandomVersion/],
    ['AI policy version', { aiPolicyVersion: '1D.0' }, /aiPolicyVersion/],
    ['config hash', { configHash: 'x' }, /configHash/],
    [
      'ruleset hash',
      { rulesets: [{ id: 'exp-turns-6', hash: 'h' }] },
      /hash differs from the config/,
    ],
    [
      'strategy configs',
      {
        strategyConfigs: {
          ...manifest.strategyConfigs,
          'R@F01': manifest.strategyConfigs['R@F03'],
        },
      },
      /strategyConfigs differ/,
    ],
  ] as const)('a manifest with a different %s is rejected', (_n, patch, re) => {
    expect(
      validateManifest(rehash({ ...manifest, ...patch } as ExperimentManifest), exp).join('\n'),
    ).toMatch(re);
  });

  it.each([
    ['position / index', { index: 99 }, /index 99/],
    ['duplicate case id', { caseId: manifest.cases[1]?.caseId ?? '' }, /duplicate case id/],
    ['long match id', { matchId: 'm'.repeat(300) }, /longer than 256/],
    ['non-uint32 seed', { matchSeed: -5 }, /not a uint32/],
    ['unknown ruleset', { rulesetId: 'exp-nope' }, /unknown ruleset/],
    [
      'unknown config',
      { seats: [{ ...first.seats[0], configKey: 'X@F01' }, first.seats[1]] },
      /unknown strategy config/,
    ],
    [
      'bad agent seed',
      { seats: [{ ...first.seats[0], agentSeed: 2 ** 33 }, first.seats[1]] },
      /agent seed/,
    ],
  ] as const)('a case with a bad %s is rejected', (_n, patch, re) => {
    const cases = [{ ...first, ...patch }, ...manifest.cases.slice(1)];
    expect(validateManifest(rehash({ ...manifest, cases }), exp).join('\n')).toMatch(re);
  });

  it('explicit matrices: fixed seats and first seat, no balance requirement', () => {
    const m = manifestOf(
      quickConfig({
        matrix: {
          kind: 'EXPLICIT',
          cases: [
            {
              id: 'one',
              seat0: { formation: 'F01', strategyProfile: 'R' },
              seat1: { formation: 'F03', strategyProfile: 'R' },
              firstSeat: 1,
              replicates: 3,
            },
            {
              id: 'mirror',
              seat0: { formation: 'F04', strategyProfile: 'R' },
              seat1: { formation: 'F04', strategyProfile: 'R' },
              firstSeat: 0,
              replicates: 1,
            },
          ],
        },
        replication: { matchesPerCell: 1 },
      }),
    ).manifest;
    expect(m.cases).toHaveLength(4);
    expect(
      m.cases.slice(0, 3).every((c) => c.expectedFirstSeat === 1 && c.seats[0].formation === 'F01'),
    ).toBe(true);
    expect(m.cases[3]?.mirror).toBe(true);
  });

  it('batch guards: unknown ruleset / non-FIXED config / out-of-range index throw before running', () => {
    const ctx = batchContext(exp, manifest);
    expect(() => matchConfigForCase(ctx, { ...first, rulesetId: 'exp-nope' }, false)).toThrow(
      /unknown ruleset/,
    );
    const bad = batchContext(exp, {
      ...manifest,
      strategyConfigs: {
        ...manifest.strategyConfigs,
        'R@F01': {
          ...manifest.strategyConfigs['R@F01'],
          deployment: { mode: 'STRATEGY_DEFAULT' },
        } as never,
      },
    });
    expect(() => matchConfigForCase(bad, first, false)).toThrow(/FIXED_COMPOSITION/);
    expect(() => runManifestCase(ctx, 10_000)).toThrow(/out of range/);
  });
});

/** Phase 1D.2 §39 A: strict experiment config validation (everything rejected before any match runs). */
import { describe, expect, it } from 'vitest';
import { V1_2_BASELINE } from '../../src/game/config/v1.2-baseline';
import { parseExperimentConfig } from '../../src/game/simulator/experiment-config';
import { REFERENCE_FORMATIONS, formationIssues } from '../../src/game/simulator/formations';
import { resolveRuleset } from '../../src/game/simulator/rulesets';
import { compositionCost } from '../../src/game/deployment/army';
import { issuesOf, parsed, quickConfig } from './helpers';

const withExec = (e: Record<string, unknown>) => quickConfig({ execution: e });
const expectIssue = (cfg: unknown, re: RegExp) => {
  const i = issuesOf(cfg);
  expect(i.length, JSON.stringify(cfg).slice(0, 120)).toBeGreaterThan(0);
  expect(i.join('\n')).toMatch(re);
};

describe('§39 A legal configs', () => {
  it('a legal config parses; defaults are explicit in the resolved config', () => {
    const e = parsed(quickConfig());
    expect(e.config.execution.diagnostics).toBe('SUMMARY');
    expect(e.config.execution.allowSurrender).toBe(false);
    expect(e.config.execution.safetyLimits.maxTotalDecisions).toBe(2000);
    expect(Object.keys(e.strategyConfigs).sort()).toEqual(['R@F01', 'R@F03', 'R@F04']);
    expect(e.strategyConfigs['R@F03']?.deployment).toEqual({
      mode: 'FIXED_COMPOSITION',
      composition: { INFANTRY: 0, ARCHER: 1, CAVALRY: 4 },
    });
  });

  it('the eight reference formations match GDD §6.1 and their cost is computed from the ruleset', () => {
    expect(
      REFERENCE_FORMATIONS.map((f) => [
        f.id,
        f.composition.INFANTRY,
        f.composition.ARCHER,
        f.composition.CAVALRY,
        compositionCost(V1_2_BASELINE, f.composition),
      ]),
    ).toEqual([
      ['F01', 2, 2, 2, 20],
      ['F02', 4, 1, 1, 19],
      ['F03', 0, 1, 4, 19],
      ['F04', 2, 4, 0, 18],
      ['F05', 4, 2, 0, 18],
      ['F06', 0, 4, 2, 20],
      ['F07', 4, 0, 2, 20],
      ['F08', 1, 1, 3, 18],
    ]);
    for (const f of REFERENCE_FORMATIONS) expect(formationIssues(V1_2_BASELINE, f)).toEqual([]);
    const cav5 = resolveRuleset({
      id: 'exp-cav-cost-5',
      patches: [{ kind: 'UNIT_COST', unit: 'CAVALRY', value: 5 }],
    });
    if (!cav5.ok) throw new Error('ruleset');
    expect(
      compositionCost(
        cav5.ruleset.rules,
        (REFERENCE_FORMATIONS[0] as (typeof REFERENCE_FORMATIONS)[number]).composition,
      ),
    ).toBe(22);
  });

  it('configHash ignores execution-only fields and changes with anything that affects matches', () => {
    const h = (c: unknown) => parsed(c).configHash;
    const base = h(quickConfig());
    expect(
      h(
        withExec({
          workers: 8,
          diagnostics: 'DETAILED',
          replayPolicy: { mode: 'ALL' },
          maxMatches: 3,
        }),
      ),
    ).toBe(base);
    expect(h(quickConfig({ description: 'other words', reporting: { title: 'x' } }))).toBe(base);
    expect(h(quickConfig({ masterSeed: 8 }))).not.toBe(base);
    expect(h(withExec({ workers: 1, safetyLimits: { maxTotalDecisions: 100 } }))).not.toBe(base);
    expect(h(quickConfig({ searchBudget: { maxDepth: 2 } }))).not.toBe(base);
  });

  it('does not mutate its input', () => {
    const c = quickConfig();
    const before = JSON.stringify(c);
    parseExperimentConfig(c);
    expect(JSON.stringify(c)).toBe(before);
  });
});

describe('§39 A rejected configs', () => {
  it.each([
    ['unknown top-level field', quickConfig({ extra: 1 }), /unknown key extra/],
    ['unknown nested field (execution)', withExec({ worker: 2 }), /unknown key worker/],
    [
      'unknown nested field (replication)',
      quickConfig({ replication: { matchesPerCell: 4, seeds: 2 } }),
      /unknown key seeds/,
    ],
    [
      'unknown nested field (patch)',
      quickConfig({
        rulesets: [{ id: 'exp-a', patches: [{ kind: 'KING_HP', value: 3, unit: 'KING' }] }],
      }),
      /unknown key unit/,
    ],
    ['null instead of omission', quickConfig({ description: null }), /must not be null/],
    ['wrong schema version', quickConfig({ schemaVersion: 2 }), /schemaVersion/],
    ['bad experiment id', quickConfig({ experimentId: 'has space' }), /experimentId/],
  ])('%s', (_n, cfg, re) => {
    expectIssue(cfg, re);
  });

  it.each([
    [
      'unknown reference formation',
      quickConfig({ formations: ['F09'] }),
      /unknown reference formation F09/,
    ],
    [
      'custom formation over budget',
      quickConfig({
        formations: [{ id: 'BIG', composition: { INFANTRY: 4, ARCHER: 4, CAVALRY: 0 } }],
      }),
      /not a legal army/,
    ],
    [
      'custom formation with reserved id',
      quickConfig({
        formations: [{ id: 'F01', composition: { INFANTRY: 1, ARCHER: 1, CAVALRY: 1 } }],
      }),
      /reserved/,
    ],
    [
      'composition key missing',
      quickConfig({ formations: [{ id: 'X', composition: { INFANTRY: 1, ARCHER: 1 } }] }),
      /missing CAVALRY/,
    ],
    [
      'reference formation illegal under an experimental ruleset',
      quickConfig({
        rulesets: [
          { id: 'exp-cav-6', patches: [{ kind: 'UNIT_COST', unit: 'CAVALRY', value: 6 }] },
        ],
      }),
      /F03 .* not a legal army under exp-cav-6/,
    ],
    ['duplicate formation', quickConfig({ formations: ['F01', 'F01'] }), /duplicate id F01/],
  ])('formation: %s', (_n, cfg, re) => {
    expectIssue(cfg, re);
  });

  it.each([
    [
      'unknown patch kind',
      [{ id: 'exp-a', patches: [{ kind: 'KING_SPEED', value: 1 }] }],
      /unknown patch kind/,
    ],
    [
      'patching the formal baseline',
      [{ id: 'v1.2-baseline', patches: [{ kind: 'KING_HP', value: 3 }] }],
      /formal ruleset cannot be patched/,
    ],
    [
      'experimental id without exp- prefix',
      [{ id: 'kinghp3', patches: [{ kind: 'KING_HP', value: 3 }] }],
      /must match/,
    ],
    ['experimental ruleset without patches', [{ id: 'exp-a' }], /needs ≥ 1 patch/],
    [
      'deck size changed',
      [{ id: 'exp-a', patches: [{ kind: 'CARD_COUNTS', counts: { ASSAULT: 7 } }] }],
      /deck size/,
    ],
    [
      'card AP above the turn AP',
      [{ id: 'exp-a', patches: [{ kind: 'CARD_AP', card: 'PINCER', value: 3 }] }],
      /\[1, 2\]/,
    ],
    [
      'unknown card',
      [{ id: 'exp-a', patches: [{ kind: 'CARD_AP', card: 'FIREBALL', value: 2 }] }],
      /unknown card FIREBALL/,
    ],
    [
      'two ids, same content',
      [
        { id: 'exp-a', patches: [{ kind: 'KING_HP', value: 3 }] },
        { id: 'exp-b', patches: [{ kind: 'KING_HP', value: 3 }] },
      ],
      /same content/,
    ],
    [
      'same id twice',
      [
        { id: 'exp-a', patches: [{ kind: 'KING_HP', value: 3 }] },
        { id: 'exp-a', patches: [{ kind: 'KING_HP', value: 2 }] },
      ],
      /duplicate id exp-a/,
    ],
    [
      'NaN patch value',
      [{ id: 'exp-a', patches: [{ kind: 'KING_HP', value: Number.NaN }] }],
      /finite|integer/,
    ],
  ])('ruleset: %s', (_n, rulesets, re) => {
    expectIssue(quickConfig({ rulesets }), re);
  });

  it.each([
    [
      'unknown strategy',
      [{ id: 'X', strategyId: 'ARCHER_PRESSURE' }],
      /unknown strategy ARCHER_PRESSURE/,
    ],
    [
      'misspelled card preference',
      [{ id: 'X', strategyId: 'BALANCED', overrides: { cardPreference: { ASSUALT: 1 } } }],
      /ASSUALT/,
    ],
    [
      'NaN weight',
      [{ id: 'X', strategyId: 'BALANCED', overrides: { weights: { material: Number.NaN } } }],
      /material/,
    ],
    [
      'search budget above the caps',
      [{ id: 'X', strategyId: 'TACTICAL', overrides: { search: { maxGeneratedCandidates: 1e9 } } }],
      /maxGeneratedCandidates/,
    ],
    [
      'non-object search override',
      [{ id: 'X', strategyId: 'TACTICAL', overrides: { search: 5 } }],
      /search: must be an object/,
    ],
    [
      'deployment override (simulator-controlled)',
      [
        {
          id: 'X',
          strategyId: 'BALANCED',
          overrides: { deployment: { mode: 'STRATEGY_DEFAULT' } },
        },
      ],
      /controlled by the simulator/,
    ],
    [
      'surrender without the experiment allowing it',
      [{ id: 'X', strategyId: 'BALANCED', overrides: { allowSurrender: true } }],
      /allowSurrender/,
    ],
  ])('AI config: %s', (_n, profiles, re) => {
    expectIssue(
      quickConfig({
        strategyProfiles: profiles,
        matrix: { kind: 'FORMATION', strategyProfile: 'X' },
      }),
      re,
    );
  });

  it('global search budget is validated through the AI config parser', () => {
    expectIssue(quickConfig({ searchBudget: { beamWidth: 0 } }), /beamWidth/);
    expectIssue(quickConfig({ searchBudget: { maxDepht: 2 } }), /maxDepht/);
  });

  it.each([[0], [65], [1.5], ['4'], [Number.POSITIVE_INFINITY], [-1]])(
    'worker count %s is rejected',
    (w) => {
      expectIssue(withExec({ workers: w }), /workers/);
    },
  );

  it.each([[-1], [2 ** 32], [Number.NaN], [1.5], [Number.POSITIVE_INFINITY], ['7'], [2 ** 53]])(
    'master seed %s is rejected',
    (seed) => {
      expectIssue(quickConfig({ masterSeed: seed }), /masterSeed/);
    },
  );

  it.each([[0], [3], [2.5], [-4]])(
    'replication %s is rejected for a matrix (needs a positive multiple of 4)',
    (n) => {
      expectIssue(quickConfig({ replication: { matchesPerCell: n } }), /matchesPerCell/);
    },
  );

  it('replay policy: sampleRate only with SAMPLE_RATE, in (0, 1]', () => {
    expectIssue(withExec({ replayPolicy: { mode: 'SAMPLE_RATE' } }), /sampleRate/);
    expectIssue(withExec({ replayPolicy: { mode: 'SAMPLE_RATE', sampleRate: 0 } }), /sampleRate/);
    expectIssue(
      withExec({ replayPolicy: { mode: 'ALL', sampleRate: 0.5 } }),
      /only for SAMPLE_RATE/,
    );
    expect(issuesOf(withExec({ replayPolicy: { mode: 'SAMPLE_RATE', sampleRate: 0.25 } }))).toEqual(
      [],
    );
  });

  it('matrix references must exist; explicit cases are validated', () => {
    expectIssue(
      quickConfig({ matrix: { kind: 'FORMATION', strategyProfile: 'NOPE' } }),
      /unknown strategy profile NOPE/,
    );
    expectIssue(
      quickConfig({ matrix: { kind: 'STRATEGY', formation: 'F07' } }),
      /unknown formation F07/,
    );
    expectIssue(
      quickConfig({
        matrix: {
          kind: 'EXPLICIT',
          cases: [
            {
              id: 'a',
              seat0: { formation: 'F01', strategyProfile: 'R' },
              seat1: { formation: 'F01', strategyProfile: 'R' },
              firstSeat: 2,
              replicates: 1,
            },
          ],
        },
      }),
      /firstSeat/,
    );
    expectIssue(quickConfig({ matrix: { kind: 'GRID' } }), /FORMATION \| STRATEGY \| EXPLICIT/);
  });

  it('every problem is reported at once (fail fast before any match)', () => {
    const i = issuesOf(
      quickConfig({ masterSeed: -1, formations: ['F09'], execution: { workers: 0 } }),
    );
    expect(i.length).toBeGreaterThanOrEqual(3);
  });
});

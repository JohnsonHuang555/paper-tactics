/**
 * Phase 1D.3b balance experiment configs, generated from BALANCE_EXPERIMENT_PLAN.md
 * §3–§4 (committed before any experiment is run; tested equal to the committed
 * JSON). Every config declares, for each experimental ruleset, the complete
 * whitelist of changed paths with expected before / after values
 * (`rulesetComparisons`); an undeclared difference rejects the config.
 *
 *   npx tsx scripts/simulator/balance-configs.ts                      # pre-registered configs
 *   npx tsx scripts/simulator/balance-configs.ts --confirm exp-a,exp-b   # after screening (§6.1)
 *   npx tsx scripts/simulator/balance-configs.ts --combo exp-x+exp-y     # only if §6.4 holds
 */
import { join } from 'node:path';
import { writeJson } from './io';

export const BALANCE_DIR = 'experiments/configs/balance';
export const BALANCE_SEEDS = {
  screening: 4101,
  confirmation: 4102,
  crossPolicy: 4103,
  combo: 4104,
  kingOnly: 4105,
  volleyAp: 4106,
  chargeCav: 4107,
} as const;

type Change = { path: string; before?: unknown; after: unknown };
interface Variant {
  readonly code: string;
  readonly id: string;
  readonly patches: readonly Record<string, unknown>[];
  readonly changes: readonly Change[];
}

const cav = (p: string) => `units.CAVALRY.movement.${p}.zoneOfControlApplies`;
/** BALANCE_EXPERIMENT_PLAN.md §3 (A0 = the baseline itself). */
export const VARIANTS: readonly Variant[] = [
  {
    code: 'A1',
    id: 'exp-lk-army',
    patches: [{ kind: 'LONE_KING', mode: 'ARMY_ELIMINATED' }],
    changes: [{ path: 'experimental.loneKing.mode', after: 'ARMY_ELIMINATED' }],
  },
  {
    code: 'A2',
    id: 'exp-lk-3',
    patches: [{ kind: 'LONE_KING', mode: 'COUNTDOWN', ownTurns: 3 }],
    changes: [
      { path: 'experimental.loneKing.mode', after: 'COUNTDOWN' },
      { path: 'experimental.loneKing.ownTurns', after: 3 },
    ],
  },
  {
    code: 'A3',
    id: 'exp-lk-5',
    patches: [{ kind: 'LONE_KING', mode: 'COUNTDOWN', ownTurns: 5 }],
    changes: [
      { path: 'experimental.loneKing.mode', after: 'COUNTDOWN' },
      { path: 'experimental.loneKing.ownTurns', after: 5 },
    ],
  },
  {
    code: 'B1',
    id: 'exp-king-hp-3',
    patches: [{ kind: 'KING_HP', value: 3 }],
    changes: [{ path: 'units.KING.hp', before: 4, after: 3 }],
  },
  {
    code: 'C1',
    id: 'exp-zoc-gallop',
    patches: [{ kind: 'ZONE_OF_CONTROL', mode: 'GALLOP_EXEMPT' }],
    changes: [{ path: cav('gallop'), before: true, after: false }],
  },
  {
    code: 'C2',
    id: 'exp-zoc-off',
    patches: [{ kind: 'ZONE_OF_CONTROL', mode: 'OFF' }],
    changes: ['basic', 'gallop', 'normal'].map((p) => ({
      path: cav(p),
      before: true,
      after: false,
    })),
  },
  {
    code: 'D1',
    id: 'exp-volley-2ap',
    patches: [{ kind: 'CARD_AP', card: 'ARROW_VOLLEY', value: 2 }],
    changes: [{ path: 'cards.ARROW_VOLLEY.actionPoints', before: 1, after: 2 }],
  },
  {
    code: 'D2',
    id: 'exp-charge-2ap',
    patches: [{ kind: 'CARD_AP', card: 'CAVALRY_CHARGE', value: 2 }],
    changes: [{ path: 'cards.CAVALRY_CHARGE.actionPoints', before: 1, after: 2 }],
  },
  {
    code: 'E1',
    id: 'exp-np-15',
    patches: [{ kind: 'NO_PROGRESS_LIMIT', value: 15 }],
    changes: [{ path: 'draw.noProgressTurnLimit', before: 20, after: 15 }],
  },
  {
    code: 'E2',
    id: 'exp-np-25',
    patches: [{ kind: 'NO_PROGRESS_LIMIT', value: 25 }],
    changes: [{ path: 'draw.noProgressTurnLimit', before: 20, after: 25 }],
  },
];
export const ELIGIBLE = ['A1', 'A2', 'A3', 'B1', 'C1'] as const;
export const variantById = (id: string): Variant => {
  const v = VARIANTS.find((x) => x.id === id);
  if (v === undefined) throw new Error(`unknown variant ${id}`);
  return v;
};

const BASELINE = 'v1.2-baseline';
const FORMATIONS = ['F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08'];
const execution = {
  workers: 'auto',
  replayPolicy: { mode: 'FAILURES_ONLY' },
  engagementDiagnostics: true,
  endgameDiagnostics: true,
};

/** §4: the 12 screening matchups (mirrors F01, F02, F04 + 9 cross pairs; all 8 formations). */
export const SCREENING_MATCHUPS: readonly (readonly [string, string])[] = [
  ['F01', 'F01'],
  ['F02', 'F02'],
  ['F04', 'F04'],
  ['F01', 'F02'],
  ['F01', 'F03'],
  ['F01', 'F04'],
  ['F02', 'F03'],
  ['F02', 'F04'],
  ['F03', 'F04'],
  ['F05', 'F06'],
  ['F07', 'F08'],
  ['F03', 'F06'],
];

type Side = { formation: string; strategyProfile: string };
/** 8 cases per matchup: non-mirror = A seat × first seat × 2; mirror = first seat 0 / 1 × 4. */
function block(id: string, a: Side, b: Side) {
  if (a.formation === b.formation && a.strategyProfile === b.strategyProfile)
    return [
      { id: `${id}-f0`, seat0: a, seat1: b, firstSeat: 0 as const, replicates: 4 },
      { id: `${id}-f1`, seat0: a, seat1: b, firstSeat: 1 as const, replicates: 4 },
    ];
  return [
    { id: `${id}-a0f`, seat0: a, seat1: b, firstSeat: 0 as const, replicates: 2 },
    { id: `${id}-a0s`, seat0: a, seat1: b, firstSeat: 1 as const, replicates: 2 },
    { id: `${id}-a1f`, seat0: b, seat1: a, firstSeat: 1 as const, replicates: 2 },
    { id: `${id}-a1s`, seat0: b, seat1: a, firstSeat: 0 as const, replicates: 2 },
  ];
}
const explicit = (
  matchups: readonly (readonly [string, string])[],
  profile: string,
  formations?: readonly [string, string][],
) => ({
  kind: 'EXPLICIT',
  cases: (formations ?? matchups).flatMap(([a, b]) =>
    block(
      `${a.toLowerCase()}-${b.toLowerCase()}`,
      { formation: a, strategyProfile: profile },
      { formation: b, strategyProfile: profile },
    ),
  ),
});
const rulesetsOf = (vs: readonly Variant[]) => [
  { id: BASELINE },
  ...vs.map((v) => ({ id: v.id, patches: v.patches })),
];
const comparisonsOf = (vs: readonly Variant[]) =>
  vs.map((v) => ({ baseline: BASELINE, candidate: v.id, changes: v.changes }));

const base = (experimentId: string, masterSeed: number, description: string) => ({
  schemaVersion: 1,
  experimentId,
  description,
  masterSeed,
});

export function screeningConfig() {
  return {
    ...base(
      'bal-screen-1d3b',
      BALANCE_SEEDS.screening,
      'Phase 1D.3b SCREENING (BALANCE_EXPERIMENT_PLAN.md §4): baseline + 10 experimental rulesets, 12 matchups × 8, CRN-paired across rulesets (one baseline run).',
    ),
    rulesets: rulesetsOf(VARIANTS),
    rulesetComparisons: comparisonsOf(VARIANTS),
    formations: FORMATIONS,
    strategyProfiles: [{ id: 'BAL', strategyId: 'BALANCED' }],
    matrix: explicit(SCREENING_MATCHUPS, 'BAL'),
    replication: { matchesPerCell: 1 },
    execution,
    reporting: { title: '1D.3b screening (exploratory except the pre-registered Holm family)' },
  };
}

export function kingOnlyConfig() {
  const lk = VARIANTS.filter((v) => v.code.startsWith('A'));
  return {
    ...base(
      'bal-kingonly-1d3b',
      BALANCE_SEEDS.kingOnly,
      'Phase 1D.3b initial King-only boundary (§3.3): K0 vs F01 / F02 / F03 × 8 under A0–A3.',
    ),
    rulesets: rulesetsOf(lk),
    rulesetComparisons: comparisonsOf(lk),
    formations: [
      'F01',
      'F02',
      'F03',
      { id: 'K0', name: 'King only', composition: { INFANTRY: 0, ARCHER: 0, CAVALRY: 0 } },
    ],
    strategyProfiles: [{ id: 'BAL', strategyId: 'BALANCED' }],
    matrix: explicit([], 'BAL', [
      ['K0', 'F01'],
      ['K0', 'F02'],
      ['K0', 'F03'],
    ]),
    replication: { matchesPerCell: 1 },
    execution,
    reporting: { title: '1D.3b King-only boundary (exploratory)' },
  };
}

function cardConfig(kind: 'volley' | 'charge') {
  const v = variantById(kind === 'volley' ? 'exp-volley-2ap' : 'exp-charge-2ap');
  const pid = kind === 'volley' ? 'AP' : 'CAV';
  const pairs: [string, string][] =
    kind === 'volley'
      ? [
          ['F04', 'F04'],
          ['F04', 'F01'],
          ['F06', 'F03'],
          ['F04', 'F05'],
        ]
      : [
          ['F03', 'F03'],
          ['F03', 'F01'],
          ['F08', 'F02'],
          ['F03', 'F07'],
        ];
  return {
    ...base(
      kind === 'volley' ? 'bal-volley-ap-1d3b' : 'bal-charge-cav-1d3b',
      kind === 'volley' ? BALANCE_SEEDS.volleyAp : BALANCE_SEEDS.chargeCav,
      `Phase 1D.3b card AP cross-check (§4): baseline vs ${v.id}, both seats ${kind === 'volley' ? 'ARCHER_PRESSURE' : 'CAVALRY_RUSH'}, 4 matchups × 8.`,
    ),
    rulesets: rulesetsOf([v]),
    rulesetComparisons: comparisonsOf([v]),
    formations: FORMATIONS,
    strategyProfiles: [
      kind === 'volley' ? archerPressure() : { id: pid, strategyId: 'CAVALRY_RUSH' },
    ],
    matrix: explicit([], pid, pairs),
    replication: { matchesPerCell: 1 },
    execution,
    reporting: { title: `1D.3b ${kind} AP cross-check (exploratory)` },
  };
}
export const volleyConfig = () => cardConfig('volley');
export const chargeConfig = () => cardConfig('charge');

/** The ARCHER_PRESSURE calibration profile as an experiment profile (calibration-profiles.ts). */
function archerPressure() {
  return {
    id: 'AP',
    strategyId: 'BALANCED',
    overrides: {
      evaluationModel: 'TURN_END_1D3A',
      weights: { archerPressure: 1, offenseEmphasis: 0.5 },
      cardPreference: { ARROW_VOLLEY: 1.6, REPOSITION: 1.4 },
    },
  };
}

/** §4 / §6.1: independent confirmation (8 formations, 36 matchups × 8) of the selected variants. */
export function confirmationConfig(ids: readonly string[]) {
  const vs = ids.map(variantById);
  return {
    ...base(
      'bal-confirm-1d3b',
      BALANCE_SEEDS.confirmation,
      `Phase 1D.3b INDEPENDENT CONFIRMATION (§6.2): baseline + ${ids.join(', ')}; 36 matchups × 8; seed never used in screening.`,
    ),
    rulesets: rulesetsOf(vs),
    rulesetComparisons: comparisonsOf(vs),
    formations: FORMATIONS,
    strategyProfiles: [{ id: 'BAL', strategyId: 'BALANCED' }],
    matrix: { kind: 'FORMATION', strategyProfile: 'BAL' },
    replication: { matchesPerCell: 8 },
    execution,
    reporting: { title: '1D.3b independent confirmation' },
  };
}

/** §6.3: cross-policy check with CANDIDATE_A (screening matchups, own seed). */
export function crossPolicyConfig(ids: readonly string[]) {
  const vs = ids.map(variantById);
  return {
    ...base(
      'bal-xpolicy-1d3b',
      BALANCE_SEEDS.crossPolicy,
      `Phase 1D.3b cross-policy check (§6.3): CANDIDATE_A both seats, baseline + ${ids.join(', ')}, 12 matchups × 8.`,
    ),
    rulesets: rulesetsOf(vs),
    rulesetComparisons: comparisonsOf(vs),
    formations: FORMATIONS,
    strategyProfiles: [
      {
        id: 'CA',
        strategyId: 'BALANCED',
        overrides: {
          evaluationModel: 'TURN_END_1D3A',
          weights: { engagement: 1.5, offenseEmphasis: 1, enemyBasePressure: 1 },
        },
      },
    ],
    matrix: explicit(SCREENING_MATCHUPS, 'CA'),
    replication: { matchesPerCell: 1 },
    execution,
    reporting: { title: '1D.3b cross-policy (CANDIDATE_A, exploratory)' },
  };
}

/** §6.4: one combined ruleset (only if two families pass confirmation). */
export function comboConfig(ids: readonly [string, string]) {
  const [a, b] = ids.map(variantById) as [Variant, Variant];
  const combo: Variant = {
    code: 'COMBO',
    id: 'exp-combo-1',
    patches: [...a.patches, ...b.patches],
    changes: [...a.changes, ...b.changes],
  };
  return {
    ...base(
      'bal-combo-1d3b',
      BALANCE_SEEDS.combo,
      `Phase 1D.3b combined ruleset (§6.4): ${a.id} + ${b.id}; 36 matchups × 8; new seed.`,
    ),
    rulesets: rulesetsOf([combo]),
    rulesetComparisons: comparisonsOf([combo]),
    formations: FORMATIONS,
    strategyProfiles: [{ id: 'BAL', strategyId: 'BALANCED' }],
    matrix: { kind: 'FORMATION', strategyProfile: 'BAL' },
    replication: { matchesPerCell: 8 },
    execution,
    reporting: { title: '1D.3b combined ruleset' },
  };
}

function main(): void {
  const arg = (flag: string) => {
    const i = process.argv.indexOf(flag);
    return i < 0 ? null : (process.argv[i + 1] ?? null);
  };
  const confirm = arg('--confirm');
  const combo = arg('--combo');
  if (confirm !== null) {
    const ids = confirm.split(',').filter((x) => x.length > 0);
    writeJson(join(BALANCE_DIR, 'bal-confirm-1d3b.json'), confirmationConfig(ids));
    writeJson(join(BALANCE_DIR, 'bal-xpolicy-1d3b.json'), crossPolicyConfig(ids));
    return;
  }
  if (combo !== null) {
    const ids = combo.split('+') as [string, string];
    writeJson(join(BALANCE_DIR, 'bal-combo-1d3b.json'), comboConfig(ids));
    return;
  }
  writeJson(join(BALANCE_DIR, 'bal-screen-1d3b.json'), screeningConfig());
  writeJson(join(BALANCE_DIR, 'bal-kingonly-1d3b.json'), kingOnlyConfig());
  writeJson(join(BALANCE_DIR, 'bal-volley-ap-1d3b.json'), volleyConfig());
  writeJson(join(BALANCE_DIR, 'bal-charge-cav-1d3b.json'), chargeConfig());
}

if (process.argv[1]?.endsWith('balance-configs.ts') === true) main();

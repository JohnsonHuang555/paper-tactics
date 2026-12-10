/**
 * Phase 1D.3a experiment configs, generated from CALIBRATION_PROFILES so the
 * weights exist in ONE place (tested). Pairing across policies (common random
 * numbers): every policy variant of a stage uses the SAME experimentId, master
 * seed, matrix and profile id "P" — case seeds depend only on those, never on
 * the profile's content — so case k of every variant is the same game setup.
 * Each variant runs into its own output root. Tuning, validation,
 * cross-validation and archer stages use different experiment ids AND master
 * seeds: their seeds never overlap (tested).
 *
 *   npx tsx scripts/simulator/calibration-configs.ts [--selected CANDIDATE_X]
 */
import { join } from 'node:path';
import {
  CALIBRATION_PROFILES,
  type CalibrationProfileId,
} from '../../src/game/ai/calibration-profiles';
import { writeJson } from './io';

export const CALIBRATION_DIR = 'experiments/configs/calibration';
export const SEEDS = { tuning: 3131, validation: 3132, cross: 3133, archer: 3134 } as const;

const execution = {
  workers: 'auto',
  replayPolicy: { mode: 'FAILURES_ONLY' },
  engagementDiagnostics: true,
};

type Side = { formation: string; strategyProfile: string };
interface ExplicitCase {
  id: string;
  seat0: Side;
  seat1: Side;
  firstSeat: 0 | 1;
  replicates: number;
}

/** 4 cases of one matchup: A in seat 0 / 1 × first / second (mirror: first 0 ×2, first 1 ×2). */
function balanced(id: string, a: Side, b: Side, perCondition = 1): ExplicitCase[] {
  const mirror = a.formation === b.formation && a.strategyProfile === b.strategyProfile;
  if (mirror)
    return [0, 1].map((f) => ({
      id: `${id}-f${f}`,
      seat0: a,
      seat1: b,
      firstSeat: f as 0 | 1,
      replicates: 2 * perCondition,
    }));
  return [
    { id: `${id}-a0f0`, seat0: a, seat1: b, firstSeat: 0, replicates: perCondition },
    { id: `${id}-a0f1`, seat0: a, seat1: b, firstSeat: 1, replicates: perCondition },
    { id: `${id}-a1f0`, seat0: b, seat1: a, firstSeat: 0, replicates: perCondition },
    { id: `${id}-a1f1`, seat0: b, seat1: a, firstSeat: 1, replicates: perCondition },
  ];
}

const FORMATIONS = ['F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08'];

/**
 * Tuning matrix — FIXED before any candidate was run (AI_CALIBRATION_PLAN.md §3):
 * 12 matchups × 4 = 48 cases per policy.
 */
export const TUNING_MATCHUPS: readonly (readonly [string, string, string])[] = [
  ['m-balanced', 'F01', 'F01'],
  ['m-defensive', 'F02', 'F02'],
  ['m-cavalry', 'F03', 'F03'],
  ['m-archer', 'F04', 'F04'],
  ['cav-v-inf', 'F03', 'F02'],
  ['arc-v-inf', 'F04', 'F02'],
  ['cav-v-arc', 'F03', 'F04'],
  ['bal-v-def', 'F01', 'F02'],
  ['bal-v-rush', 'F01', 'F03'],
  ['bal-v-arc', 'F01', 'F04'],
  ['hist-f07-mirror', 'F07', 'F07'],
  ['hist-f08-mirror', 'F08', 'F08'],
];

const profile = (id: string, p: CalibrationProfileId) => {
  const { strategyId, ...overrides } = CALIBRATION_PROFILES[p];
  return Object.keys(overrides).length === 0 ? { id, strategyId } : { id, strategyId, overrides };
};

export function tuningConfig(p: CalibrationProfileId) {
  const P = (f: string): Side => ({ formation: f, strategyProfile: 'P' });
  return {
    schemaVersion: 1,
    experimentId: 'tune-1d3a',
    description: `Phase 1D.3a TUNING (not balance evidence) — policy ${p}. 12 pre-fixed matchups × 4 (seat × first seat balanced), CRN-paired with the other policy variants (same experiment id, master seed and profile id).`,
    masterSeed: SEEDS.tuning,
    rulesets: [{ id: 'v1.2-baseline' }],
    formations: FORMATIONS,
    strategyProfiles: [profile('P', p)],
    matrix: {
      kind: 'EXPLICIT',
      cases: TUNING_MATCHUPS.flatMap(([id, a, b]) => balanced(id, P(a), P(b))),
    },
    replication: { matchesPerCell: 1 },
    execution,
    reporting: { title: `1D.3a tuning — ${p} (Engineering Tuning — Not Balance Evidence)` },
  };
}

export function validationConfig(p: CalibrationProfileId) {
  return {
    schemaVersion: 1,
    experimentId: 'val-1d3a',
    description: `Phase 1D.3a INDEPENDENT VALIDATION — policy ${p}. 8 formations, 36 matchups × 4, seeds never used in tuning; CRN-paired with the other validation variant.`,
    masterSeed: SEEDS.validation,
    rulesets: [{ id: 'v1.2-baseline' }],
    formations: FORMATIONS,
    strategyProfiles: [profile('P', p)],
    matrix: { kind: 'FORMATION', strategyProfile: 'P' },
    replication: { matchesPerCell: 4 },
    execution,
    reporting: { title: `1D.3a validation — ${p} (Not Formal Balance Evidence)` },
  };
}

/** Selected profile vs six opponents on F01 vs F01: 8 cases each (seat × first seat × 2). */
export function crossConfig(selected: CalibrationProfileId) {
  const opponents: [string, Record<string, unknown>][] = [
    ['BASE', profile('BASE', 'BASELINE_1D1B')],
    ['AGG', { id: 'AGG', strategyId: 'AGGRESSIVE' }],
    ['DEF', { id: 'DEF', strategyId: 'DEFENSIVE' }],
    ['CAV', { id: 'CAV', strategyId: 'CAVALRY_RUSH' }],
    ['TAC', { id: 'TAC', strategyId: 'TACTICAL' }],
    ['RND', { id: 'RND', strategyId: 'RANDOM' }],
  ];
  const S: Side = { formation: 'F01', strategyProfile: 'SEL' };
  return {
    schemaVersion: 1,
    experimentId: 'xval-1d3a',
    description: `Phase 1D.3a strategy cross-validation — ${selected} (SEL) vs six AIs, F01 vs F01, 8 cases each (seat × first seat balanced, 2 replicates). TACTICAL keeps its default search budget.`,
    masterSeed: SEEDS.cross,
    rulesets: [{ id: 'v1.2-baseline' }],
    formations: ['F01'],
    strategyProfiles: [profile('SEL', selected), ...opponents.map(([, o]) => o)],
    matrix: {
      kind: 'EXPLICIT',
      cases: opponents.flatMap(([id]) =>
        balanced(`sel-v-${id.toLowerCase()}`, S, { formation: 'F01', strategyProfile: id }, 2),
      ),
    },
    replication: { matchesPerCell: 1 },
    execution,
    reporting: { title: `1D.3a cross-validation — ${selected}` },
  };
}

/** ARCHER_PRESSURE (AP) on archer-rich, balanced and archer-less formations: 7 cells × 8 = 56. */
export function archerConfig() {
  const cells: [string, string, string, string][] = [
    ['ap-f04-v-bal-f01', 'F04', 'BAL', 'F01'],
    ['ap-f04-v-def-f02', 'F04', 'DEF', 'F02'],
    ['ap-f04-v-cav-f03', 'F04', 'CAV', 'F03'],
    ['ap-f01-v-agg-f01', 'F01', 'AGG', 'F01'],
    ['ap-f07-v-bal-f07', 'F07', 'BAL', 'F07'],
    ['ap-f04-v-bal-f05', 'F04', 'BAL', 'F05'],
    ['ap-f06-v-cav-f03', 'F06', 'CAV', 'F03'],
  ];
  return {
    schemaVersion: 1,
    experimentId: 'archer-1d3a',
    description:
      'Phase 1D.3a ARCHER_PRESSURE validation — 4 / 2 / 0 archers (F04, F06, F01, F07), archer vs infantry advantage (F05) and vs cavalry (F03); 8 cases per cell, seat × first seat balanced. Host-fixed formations: the profile never re-deploys.',
    masterSeed: SEEDS.archer,
    rulesets: [{ id: 'v1.2-baseline' }],
    formations: FORMATIONS,
    strategyProfiles: [
      profile('AP', 'ARCHER_PRESSURE'),
      profile('BAL', 'BASELINE_1D1B'),
      { id: 'DEF', strategyId: 'DEFENSIVE' },
      { id: 'CAV', strategyId: 'CAVALRY_RUSH' },
      { id: 'AGG', strategyId: 'AGGRESSIVE' },
    ],
    matrix: {
      kind: 'EXPLICIT',
      cases: cells.flatMap(([id, fa, opp, fo]) =>
        balanced(
          id,
          { formation: fa, strategyProfile: 'AP' },
          { formation: fo, strategyProfile: opp },
          2,
        ),
      ),
    },
    replication: { matchesPerCell: 1 },
    execution,
    reporting: { title: '1D.3a ARCHER_PRESSURE validation' },
  };
}

export const TUNED: readonly CalibrationProfileId[] = [
  'BASELINE_1D1B',
  'CANDIDATE_A',
  'CANDIDATE_B',
  'CANDIDATE_C',
];
export const fileOf = (stage: string, p: string) =>
  join(CALIBRATION_DIR, `${stage}-1d3a-${p.toLowerCase().replace(/_/g, '-')}.json`);

function main(): void {
  const i = process.argv.indexOf('--selected');
  const selected = i < 0 ? null : (process.argv[i + 1] as CalibrationProfileId);
  for (const p of TUNED) writeJson(fileOf('tune', p), tuningConfig(p));
  writeJson(join(CALIBRATION_DIR, 'archer-1d3a.json'), archerConfig());
  if (selected !== null) {
    if (!(selected in CALIBRATION_PROFILES)) throw new Error(`unknown profile ${selected}`);
    for (const p of ['BASELINE_1D1B', selected] as const)
      writeJson(fileOf('val', p), validationConfig(p));
    writeJson(join(CALIBRATION_DIR, 'xval-1d3a.json'), crossConfig(selected));
  }
}

if (process.argv[1]?.endsWith('calibration-configs.ts') === true) main();

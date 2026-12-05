import type { CardId } from '../config/ruleset';
import { isPlainRecord } from '../domain/input';
import { FORMATION_PRESET_IDS, type FormationPresetId } from '../deployment/presets';

/**
 * AI strategy configuration (Phase 1D.1, AI_STRATEGY_SPEC.md §3, AI_EVALUATION_SPEC.md §8).
 *
 * Every number here is a PROVISIONAL AI TECHNICAL PARAMETER — not a game
 * value, never part of the Ruleset, never derived from balance experiments.
 * All strategy weights live in this one file (no magic numbers elsewhere);
 * experiments override them through `StrategyConfig`.
 */
export const STRATEGY_IDS = [
  'RANDOM',
  'AGGRESSIVE',
  'DEFENSIVE',
  'CAVALRY_RUSH',
  'BALANCED',
  'TACTICAL',
] as const;
export type StrategyId = (typeof STRATEGY_IDS)[number];

export function isStrategyId(v: unknown): v is StrategyId {
  return typeof v === 'string' && (STRATEGY_IDS as readonly string[]).includes(v);
}

/** Weights of the evaluation features (AI_EVALUATION_SPEC.md §2). All ≥ 0, ≤ 100. */
export interface EvaluationWeights {
  /** Army cost of living non-king units (own − enemy). */
  readonly material: number;
  /** HP of living non-king units, valued per HP by cost / maxHp (own − enemy). */
  readonly damage: number;
  /** Shield points (own − enemy). */
  readonly shield: number;
  /** Own king: HP, guards, escape cells, classified threats. */
  readonly kingSafety: number;
  /** Enemy king: the same features, from our side. */
  readonly enemyKingPressure: number;
  /** Own FIXED base: occupation, capture threats, enemy approach. */
  readonly ownBaseSafety: number;
  /** Enemy FIXED base: our capture chances and approach. */
  readonly enemyBasePressure: number;
  /** Geometric mobility (basic-move destinations, own − enemy). */
  readonly mobility: number;
  /** Expected real HP loss we can inflict next turn minus what we can suffer (non-king). */
  readonly attackPressure: number;
  /** Board-dependent utility of the own hand. */
  readonly cardUtility: number;
  /** Penalty per AP spent: an action must gain more than this to beat END_TURN. */
  readonly apEfficiency: number;
}

export const WEIGHT_KEYS: readonly (keyof EvaluationWeights)[] = [
  'material',
  'damage',
  'shield',
  'kingSafety',
  'enemyKingPressure',
  'ownBaseSafety',
  'enemyBasePressure',
  'mobility',
  'attackPressure',
  'cardUtility',
  'apEfficiency',
];

/** Per-card multipliers on card utility (discard / conversion / hand value). Missing = 1. */
export type CardPreference = Readonly<Partial<Record<CardId, number>>>;

/** Search budget (AI_SEARCH_SPEC.md §4). Depth counts player DECISIONS, not atomic steps. */
export interface SearchBudget {
  readonly beamWidth: number;
  readonly maxDepth: number;
  readonly maxExpandedNodes: number;
  readonly maxEvaluatedCandidates: number;
}

export type ArmyCompositionInput = {
  readonly INFANTRY: number;
  readonly ARCHER: number;
  readonly CAVALRY: number;
};

/** AI_STRATEGY_SPEC.md §6. Host-specified formations always win over strategy defaults. */
export type DeploymentPolicy =
  | { readonly mode: 'STRATEGY_DEFAULT' }
  | { readonly mode: 'FIXED_PRESET'; readonly presetId: FormationPresetId }
  | { readonly mode: 'FIXED_COMPOSITION'; readonly composition: ArmyCompositionInput };

export interface StrategyConfig {
  readonly strategyId: StrategyId;
  readonly deployment: DeploymentPolicy;
  readonly weights: EvaluationWeights;
  readonly cardPreference: CardPreference;
  readonly search: SearchBudget;
  /** RANDOM only: HIERARCHICAL (family → card → mode → concrete) or UNIFORM_ACTIONS (research control). */
  readonly randomSampling: 'HIERARCHICAL' | 'UNIFORM_ACTIONS';
  /** Exact score ties: RANDOM = AI stream picks among them; FIRST = legal-action order. */
  readonly tieBreak: 'RANDOM' | 'FIRST';
  /** Default false for every formal strategy. true only for dedicated surrender tests. */
  readonly allowSurrender: boolean;
  /** OFF for mass simulation; SUMMARY = counters; DETAILED = + top candidates and breakdown. */
  readonly diagnostics: 'OFF' | 'SUMMARY' | 'DETAILED';
}

const BALANCED_WEIGHTS: EvaluationWeights = {
  material: 1,
  damage: 1,
  shield: 0.5,
  kingSafety: 1,
  enemyKingPressure: 0.8,
  ownBaseSafety: 1,
  enemyBasePressure: 0.8,
  mobility: 0.05,
  attackPressure: 0.4,
  cardUtility: 0.3,
  apEfficiency: 0.2,
};

/**
 * Initial weights (provisional; rationale in AI_EVALUATION_SPEC.md §8). They
 * express STYLE, not strength: no claim that any set is optimal.
 */
export const DEFAULT_WEIGHTS: Readonly<Record<StrategyId, EvaluationWeights>> = Object.freeze({
  RANDOM: BALANCED_WEIGHTS, // unused by the policy; kept so every config is complete
  BALANCED: BALANCED_WEIGHTS,
  TACTICAL: BALANCED_WEIGHTS,
  AGGRESSIVE: {
    material: 1.2,
    damage: 1.5,
    shield: 0.3,
    kingSafety: 0.6,
    enemyKingPressure: 1.5,
    ownBaseSafety: 0.6,
    enemyBasePressure: 0.8,
    mobility: 0.05,
    attackPressure: 0.9,
    cardUtility: 0.25,
    apEfficiency: 0.05,
  },
  DEFENSIVE: {
    material: 1,
    damage: 1,
    shield: 1.2,
    kingSafety: 1.8,
    enemyKingPressure: 0.4,
    ownBaseSafety: 1.8,
    enemyBasePressure: 0.3,
    mobility: 0.03,
    attackPressure: 0.2,
    cardUtility: 0.35,
    apEfficiency: 0.4,
  },
  CAVALRY_RUSH: {
    material: 0.9,
    damage: 1,
    shield: 0.3,
    kingSafety: 0.8,
    enemyKingPressure: 0.8,
    ownBaseSafety: 0.7,
    enemyBasePressure: 2,
    mobility: 0.1,
    attackPressure: 0.5,
    cardUtility: 0.3,
    apEfficiency: 0.05,
  },
});

export const DEFAULT_CARD_PREFERENCE: Readonly<Record<StrategyId, CardPreference>> = Object.freeze({
  RANDOM: {},
  BALANCED: {},
  TACTICAL: {},
  AGGRESSIVE: {
    ASSAULT: 1.5,
    HEAVY_STRIKE: 1.4,
    PINCER: 1.4,
    ARROW_VOLLEY: 1.3,
    CAVALRY_CHARGE: 1.3,
    FORTIFY: 0.6,
  },
  DEFENSIVE: { FORTIFY: 1.6, MOBILIZE: 1.2, MARCH: 1.2, REPOSITION: 1.1, ASSAULT: 0.9 },
  CAVALRY_RUSH: { GALLOP: 1.6, CAVALRY_CHARGE: 1.6, MOBILIZE: 1.2 },
});

/** Provisional budget (instruction §30); see AI_SEARCH_SPEC.md §4 for the measured cost. */
export const DEFAULT_SEARCH_BUDGET: SearchBudget = Object.freeze({
  beamWidth: 8,
  maxDepth: 3,
  maxExpandedNodes: 256,
  maxEvaluatedCandidates: 2048,
});

/** Hard caps accepted from configuration (prevents unbounded search). */
export const SEARCH_BUDGET_CAPS: SearchBudget = Object.freeze({
  beamWidth: 64,
  maxDepth: 6,
  maxExpandedNodes: 4096,
  maxEvaluatedCandidates: 65_536,
});

export function defaultStrategyConfig(strategyId: StrategyId): StrategyConfig {
  return Object.freeze<StrategyConfig>({
    strategyId,
    deployment: Object.freeze({ mode: 'STRATEGY_DEFAULT' }),
    weights: DEFAULT_WEIGHTS[strategyId],
    cardPreference: DEFAULT_CARD_PREFERENCE[strategyId],
    search: DEFAULT_SEARCH_BUDGET,
    randomSampling: 'HIERARCHICAL',
    tieBreak: 'RANDOM',
    allowSurrender: false,
    diagnostics: 'OFF',
  });
}

export type ConfigResult =
  | { readonly ok: true; readonly config: StrategyConfig }
  | { readonly ok: false; readonly issues: readonly string[] };

const finiteIn = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const intIn = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= lo && v <= hi;

/**
 * Build a validated config: `strategyId` + optional overrides (weights and
 * card preferences may be partial; everything else replaces the default).
 * Unknown strategy ids, unknown keys and out-of-range values are rejected.
 */
export function createStrategyConfig(input: unknown): ConfigResult {
  if (!isPlainRecord(input)) return { ok: false, issues: ['config must be an object'] };
  const id = input['strategyId'];
  if (!isStrategyId(id)) return { ok: false, issues: [`unknown strategyId ${String(id)}`] };
  const base = defaultStrategyConfig(id);
  const issues: string[] = [];
  const allowed = [
    'strategyId',
    'deployment',
    'weights',
    'cardPreference',
    'search',
    'randomSampling',
    'tieBreak',
    'allowSurrender',
    'diagnostics',
  ];
  for (const k of Object.keys(input)) if (!allowed.includes(k)) issues.push(`unknown key ${k}`);

  let weights = base.weights;
  if (input['weights'] !== undefined) {
    const w = input['weights'];
    if (!isPlainRecord(w)) issues.push('weights must be an object');
    else {
      const out: Record<string, number> = { ...base.weights };
      for (const [k, v] of Object.entries(w)) {
        if (!(WEIGHT_KEYS as readonly string[]).includes(k)) issues.push(`unknown weight ${k}`);
        else if (!finiteIn(v, 0, 100)) issues.push(`weight ${k} must be a number in [0, 100]`);
        else out[k] = v;
      }
      weights = out as unknown as EvaluationWeights;
    }
  }

  let cardPreference = base.cardPreference;
  if (input['cardPreference'] !== undefined) {
    const c = input['cardPreference'];
    if (!isPlainRecord(c)) issues.push('cardPreference must be an object');
    else {
      const out: Record<string, number> = { ...base.cardPreference };
      for (const [k, v] of Object.entries(c)) {
        if (!finiteIn(v, 0, 10)) issues.push(`card preference ${k} must be in [0, 10]`);
        else out[k] = v;
      }
      cardPreference = out;
    }
  }

  let search = base.search;
  if (input['search'] !== undefined) {
    const s = input['search'];
    if (!isPlainRecord(s)) issues.push('search must be an object');
    else {
      const out: Record<string, number> = { ...base.search };
      for (const [k, v] of Object.entries(s)) {
        const cap = (SEARCH_BUDGET_CAPS as unknown as Record<string, number | undefined>)[k];
        if (cap === undefined) issues.push(`unknown search key ${k}`);
        else if (!intIn(v, 1, cap)) issues.push(`search.${k} must be an integer in [1, ${cap}]`);
        else out[k] = v;
      }
      search = out as unknown as SearchBudget;
    }
  }

  let deployment: DeploymentPolicy = base.deployment;
  if (input['deployment'] !== undefined) {
    const d = input['deployment'];
    if (!isPlainRecord(d)) issues.push('deployment must be an object');
    else if (d['mode'] === 'STRATEGY_DEFAULT') deployment = { mode: 'STRATEGY_DEFAULT' };
    else if (d['mode'] === 'FIXED_PRESET') {
      const p = d['presetId'];
      if (typeof p === 'string' && (FORMATION_PRESET_IDS as readonly string[]).includes(p)) {
        deployment = { mode: 'FIXED_PRESET', presetId: p as FormationPresetId };
      } else issues.push('FIXED_PRESET needs a known presetId');
    } else if (d['mode'] === 'FIXED_COMPOSITION') {
      const c = d['composition'];
      if (
        isPlainRecord(c) &&
        intIn(c['INFANTRY'], 0, 64) &&
        intIn(c['ARCHER'], 0, 64) &&
        intIn(c['CAVALRY'], 0, 64)
      ) {
        deployment = {
          mode: 'FIXED_COMPOSITION',
          composition: { INFANTRY: c['INFANTRY'], ARCHER: c['ARCHER'], CAVALRY: c['CAVALRY'] },
        };
      } else issues.push('FIXED_COMPOSITION needs {INFANTRY, ARCHER, CAVALRY} counts');
    } else issues.push('unknown deployment mode');
  }

  const pick = <T extends string>(k: string, values: readonly T[], dflt: T): T => {
    const v = input[k];
    if (v === undefined) return dflt;
    if (typeof v === 'string' && (values as readonly string[]).includes(v)) return v as T;
    issues.push(`${k} must be one of ${values.join(', ')}`);
    return dflt;
  };
  const randomSampling = pick(
    'randomSampling',
    ['HIERARCHICAL', 'UNIFORM_ACTIONS'],
    'HIERARCHICAL',
  );
  const tieBreak = pick('tieBreak', ['RANDOM', 'FIRST'], 'RANDOM');
  const diagnostics = pick('diagnostics', ['OFF', 'SUMMARY', 'DETAILED'], 'OFF');
  const allowSurrender = input['allowSurrender'] ?? false;
  if (typeof allowSurrender !== 'boolean') issues.push('allowSurrender must be a boolean');

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    config: Object.freeze({
      strategyId: id,
      deployment: Object.freeze(deployment),
      weights: Object.freeze(weights),
      cardPreference: Object.freeze(cardPreference),
      search: Object.freeze(search),
      randomSampling,
      tieBreak,
      allowSurrender: allowSurrender === true,
      diagnostics,
    }),
  };
}

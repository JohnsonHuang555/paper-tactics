import { CARD_REGISTRY } from '../cards/card-registry';
import { deepFreeze, type CardId, type Ruleset } from '../config/ruleset';
import { isPlainRecord } from '../domain/input';
import { isLegalComposition } from '../deployment/army';
import { FORMATION_PRESET_IDS, presetIssues, type FormationPresetId } from '../deployment/presets';

/**
 * AI strategy configuration (Phase 1D.1, hardened in 1D.1a — AI_STRATEGY_SPEC.md §3).
 *
 * Every number here is a PROVISIONAL AI TECHNICAL PARAMETER — not a game
 * value, never part of the Ruleset, never derived from balance experiments.
 * All weights live in this file (no magic numbers elsewhere); experiments
 * override them through `StrategyConfig`. Defaults are deep-frozen.
 */

/**
 * Version of the AI decision policy (recorded in smoke / experiment manifests).
 * 1D.1a: TURN_END evaluation, budgets, strict deployment (commit bef4d6f).
 * 1D.1b: hard per-candidate search budgets (F08) and no phantom card value
 * for conversions that end in a certain draw (F09); may change TACTICAL
 * decisions on high-branch boards. Ruleset / engine RNG unchanged.
 * 1D.3a: adds the versioned evaluation model TURN_END_1D3A (four new weights,
 * all 0 by default) and the ARCHER_PRESSURE / calibration profiles. Every
 * default StrategyConfig plays exactly as in 1D.1b (tested: TURN_END_1D1A is
 * unchanged and its configs ignore the new weights); the version changes
 * because the policy code and the StrategyConfig content (new zero-valued
 * weight keys) changed, so manifests / checkpoints of 1D.1b are never mixed
 * with 1D.3a ones.
 */
export const AI_POLICY_VERSION = '1D.3a';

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

export const CARD_IDS = Object.freeze(Object.keys(CARD_REGISTRY) as CardId[]);

/**
 * Evaluation semantics (AI_EVALUATION_SPEC.md §1.1):
 *   TURN_END_1D1A — default. Every plan is valued as "the turn ends here":
 *     unused AP is FORFEITED (penalised, never kept), the formal draw rules
 *     are previewed (certain DRAW = explicit draw value), progress urgency and
 *     engagement apply.
 *   LEGACY_1D1 — the PR #5 semantics (penalty per AP SPENT, no draw preview,
 *     no urgency / engagement), kept ONLY for the paired Experiment B.
 *   TURN_END_1D3A — Phase 1D.3a calibration model: TURN_END_1D1A plus four
 *     weight-gated terms (offenseEmphasis, focusFire, stagnationEngagement,
 *     archerPressure; AI_EVALUATION_SPEC.md §12). With those four weights at
 *     0 it evaluates exactly like TURN_END_1D1A (tested).
 */
export const EVALUATION_MODELS = ['TURN_END_1D1A', 'LEGACY_1D1', 'TURN_END_1D3A'] as const;
export type EvaluationModel = (typeof EVALUATION_MODELS)[number];

/** Weights of the evaluation features (AI_EVALUATION_SPEC.md §2). All finite, 0 … 100. */
export interface EvaluationWeights {
  readonly material: number;
  readonly damage: number;
  readonly shield: number;
  readonly kingSafety: number;
  readonly enemyKingPressure: number;
  readonly ownBaseSafety: number;
  readonly enemyBasePressure: number;
  readonly mobility: number;
  readonly attackPressure: number;
  readonly cardUtility: number;
  /**
   * TURN_END model: penalty per AP FORFEITED if the turn ended at the
   * evaluated plan state. LEGACY model: penalty per AP SPENT.
   */
  readonly apEfficiency: number;
  /** Approach to attack range (heuristic BFS distance), own − enemy. TURN_END only. */
  readonly engagement: number;
  /** Max extra multiplier on offensive progress terms as the no-progress counter grows. TURN_END only. */
  readonly progressUrgency: number;
  /** How strongly a certain DRAW is discounted by our material advantage. TURN_END only. */
  readonly drawAversion: number;
  /** TURN_END_1D3A: extra weight on OUR one-turn offensive potential (narrows the 0.5 vs 1 attack/defence asymmetry). */
  readonly offenseEmphasis: number;
  /** TURN_END_1D3A: enemy units that ≥ 2 of our units can attack next turn (coordinated pressure; king ×2). */
  readonly focusFire: number;
  /** TURN_END_1D3A: bounded extra multiplier on `engagement` as the no-progress counter grows (off when behind). */
  readonly stagnationEngagement: number;
  /** TURN_END_1D3A: archer shooting positions, focus and cavalry risk (0 without archers). */
  readonly archerPressure: number;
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
  'engagement',
  'progressUrgency',
  'drawAversion',
  'offenseEmphasis',
  'focusFire',
  'stagnationEngagement',
  'archerPressure',
];

/** Per-card multipliers on card utility. Missing = 1. Keys must be formal card ids. */
export type CardPreference = Readonly<Partial<Record<CardId, number>>>;

/** Deterministic search budget (AI_SEARCH_SPEC.md §4). Depth counts player DECISIONS. */
export interface SearchBudget {
  readonly beamWidth: number;
  readonly maxDepth: number;
  readonly maxExpandedNodes: number;
  /** Candidates whose resulting position is evaluated (root + deep). */
  readonly maxEvaluatedCandidates: number;
  /** Candidates GENERATED below the root (basic moves / attacks / card plays / conversions). */
  readonly maxGeneratedCandidates: number;
  /** Card-play transaction dry-runs performed while generating below the root. */
  readonly maxCardDryRuns: number;
}

export type ArmyCompositionInput = {
  readonly INFANTRY: number;
  readonly ARCHER: number;
  readonly CAVALRY: number;
};

/** AI_STRATEGY_SPEC.md §6. FIXED_* are STRICT experiment contracts (no fallback). */
export type DeploymentPolicy =
  | { readonly mode: 'STRATEGY_DEFAULT' }
  | { readonly mode: 'FIXED_PRESET'; readonly presetId: FormationPresetId }
  | { readonly mode: 'FIXED_COMPOSITION'; readonly composition: ArmyCompositionInput };

export interface StrategyConfig {
  readonly strategyId: StrategyId;
  readonly evaluationModel: EvaluationModel;
  readonly deployment: DeploymentPolicy;
  readonly weights: EvaluationWeights;
  readonly cardPreference: CardPreference;
  readonly search: SearchBudget;
  readonly randomSampling: 'HIERARCHICAL' | 'UNIFORM_ACTIONS';
  readonly tieBreak: 'RANDOM' | 'FIRST';
  readonly allowSurrender: boolean;
  readonly diagnostics: 'OFF' | 'SUMMARY' | 'DETAILED';
}

type WeightTable = Readonly<Record<StrategyId, EvaluationWeights>>;

/** The 1D.3a terms: 0 in every default table (they only act through explicit overrides). */
const CALIBRATION_TERMS_OFF = {
  offenseEmphasis: 0,
  focusFire: 0,
  stagnationEngagement: 0,
  archerPressure: 0,
} as const;
const NEW_TERMS_OFF = {
  engagement: 0,
  progressUrgency: 0,
  drawAversion: 0,
  ...CALIBRATION_TERMS_OFF,
} as const;

const LEGACY_BALANCED: EvaluationWeights = {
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
  ...NEW_TERMS_OFF,
};

/** PR #5 (Phase 1D.1) weights, unchanged — used only with LEGACY_1D1. */
const LEGACY_WEIGHTS: WeightTable = {
  RANDOM: LEGACY_BALANCED,
  BALANCED: LEGACY_BALANCED,
  TACTICAL: LEGACY_BALANCED,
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
    ...NEW_TERMS_OFF,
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
    ...NEW_TERMS_OFF,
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
    ...NEW_TERMS_OFF,
  },
};

/**
 * 1D.1a weights: the PR #5 style weights unchanged, plus the TURN_END terms
 * (apEfficiency now = per FORFEITED AP). Rationale: AI_EVALUATION_SPEC.md §8.
 * Defensive keeps the lowest urgency / forfeit penalty so it stays defensive.
 */
const TURN_END_WEIGHTS: WeightTable = {
  RANDOM: {
    ...LEGACY_BALANCED,
    apEfficiency: 0.15,
    engagement: 0.6,
    progressUrgency: 1,
    drawAversion: 1,
  },
  BALANCED: {
    ...LEGACY_BALANCED,
    apEfficiency: 0.15,
    engagement: 0.6,
    progressUrgency: 1,
    drawAversion: 1,
  },
  TACTICAL: {
    ...LEGACY_BALANCED,
    apEfficiency: 0.15,
    engagement: 0.6,
    progressUrgency: 1,
    drawAversion: 1,
  },
  AGGRESSIVE: {
    ...LEGACY_WEIGHTS.AGGRESSIVE,
    apEfficiency: 0.3,
    engagement: 1,
    progressUrgency: 1.5,
    drawAversion: 1.3,
  },
  DEFENSIVE: {
    ...LEGACY_WEIGHTS.DEFENSIVE,
    apEfficiency: 0.05,
    engagement: 0.1,
    progressUrgency: 0.5,
    drawAversion: 0.6,
  },
  CAVALRY_RUSH: {
    ...LEGACY_WEIGHTS.CAVALRY_RUSH,
    apEfficiency: 0.25,
    engagement: 0.6,
    progressUrgency: 1.2,
    drawAversion: 1.2,
  },
};

export const DEFAULT_WEIGHTS: Readonly<Record<EvaluationModel, WeightTable>> = deepFreeze({
  TURN_END_1D1A: TURN_END_WEIGHTS,
  LEGACY_1D1: LEGACY_WEIGHTS,
  // Same defaults as TURN_END_1D1A (its four new terms are 0): the model only differs
  // through explicit calibration overrides (AI_CALIBRATION_PLAN.md).
  TURN_END_1D3A: TURN_END_WEIGHTS,
});

export const DEFAULT_CARD_PREFERENCE: Readonly<Record<StrategyId, CardPreference>> = deepFreeze({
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

/**
 * Provisional budget. maxGeneratedCandidates / maxCardDryRuns were set after
 * measuring the 1D.1a smoke matrix (AI_SEARCH_SPEC.md §4.1).
 */
export const DEFAULT_SEARCH_BUDGET: SearchBudget = deepFreeze({
  beamWidth: 8,
  maxDepth: 3,
  maxExpandedNodes: 256,
  maxEvaluatedCandidates: 2048,
  maxGeneratedCandidates: 8192,
  maxCardDryRuns: 8192,
});

/** Hard caps accepted from configuration (prevents unbounded search). */
export const SEARCH_BUDGET_CAPS: SearchBudget = deepFreeze({
  beamWidth: 64,
  maxDepth: 6,
  maxExpandedNodes: 4096,
  maxEvaluatedCandidates: 65_536,
  maxGeneratedCandidates: 262_144,
  maxCardDryRuns: 262_144,
});

export function defaultStrategyConfig(
  strategyId: StrategyId,
  evaluationModel: EvaluationModel = 'TURN_END_1D1A',
): StrategyConfig {
  return deepFreeze<StrategyConfig>({
    strategyId,
    evaluationModel,
    deployment: { mode: 'STRATEGY_DEFAULT' },
    weights: { ...DEFAULT_WEIGHTS[evaluationModel][strategyId] },
    cardPreference: { ...DEFAULT_CARD_PREFERENCE[strategyId] },
    search: { ...DEFAULT_SEARCH_BUDGET },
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

/** Own keys only (inherited / prototype keys are never consulted). */
function unknownKeys(o: Record<string, unknown>, allowed: readonly string[]): string[] {
  return Object.keys(o).filter((k) => !allowed.includes(k));
}

const TOP_KEYS = [
  'strategyId',
  'evaluationModel',
  'deployment',
  'weights',
  'cardPreference',
  'search',
  'randomSampling',
  'tieBreak',
  'allowSurrender',
  'diagnostics',
] as const;

/**
 * Build a validated, deep-frozen config from untrusted input (F06):
 * `strategyId` + optional overrides. Omitted = default; `null` is never a
 * value (rejected). Every nested object rejects unknown OWN keys; card
 * preference keys must be formal card ids; numbers must be finite and in
 * range. Ruleset-dependent checks (preset / composition legality) are in
 * `validateStrategyConfigForRules`.
 */
export function createStrategyConfig(input: unknown): ConfigResult {
  if (!isPlainRecord(input)) return { ok: false, issues: ['config must be an object'] };
  const id = input['strategyId'];
  if (!isStrategyId(id)) return { ok: false, issues: [`unknown strategyId ${String(id)}`] };
  const issues: string[] = [];
  for (const k of unknownKeys(input, TOP_KEYS)) issues.push(`unknown key ${k}`);
  for (const k of TOP_KEYS) {
    if (Object.hasOwn(input, k) && input[k] === null) issues.push(`${k} must not be null`);
  }
  const given = (k: string) =>
    Object.hasOwn(input, k) && input[k] !== undefined && input[k] !== null;

  let model: EvaluationModel = 'TURN_END_1D1A';
  if (given('evaluationModel')) {
    const m = input['evaluationModel'];
    if (typeof m === 'string' && (EVALUATION_MODELS as readonly string[]).includes(m)) {
      model = m as EvaluationModel;
    } else issues.push(`evaluationModel must be one of ${EVALUATION_MODELS.join(', ')}`);
  }
  const base = defaultStrategyConfig(id, model);

  const numbers = (
    key: string,
    allowed: readonly string[],
    defaults: Readonly<Record<string, number>>,
    ok: (k: string, v: unknown) => string | null,
  ): Record<string, number> => {
    const out: Record<string, number> = { ...defaults };
    if (!given(key)) return out;
    const o = input[key];
    if (!isPlainRecord(o)) {
      issues.push(`${key} must be an object`);
      return out;
    }
    for (const k of unknownKeys(o, allowed)) issues.push(`unknown ${key} key ${k}`);
    for (const k of Object.keys(o)) {
      if (!allowed.includes(k)) continue;
      const v = o[k];
      const err = ok(k, v);
      if (err !== null) issues.push(err);
      else out[k] = v as number;
    }
    return out;
  };

  const weights = numbers(
    'weights',
    WEIGHT_KEYS,
    base.weights as unknown as Record<string, number>,
    (k, v) => (finiteIn(v, 0, 100) ? null : `weight ${k} must be a finite number in [0, 100]`),
  );
  const cardPreference = numbers('cardPreference', CARD_IDS, base.cardPreference, (k, v) =>
    finiteIn(v, 0, 10) ? null : `card preference ${k} must be a finite number in [0, 10]`,
  );
  const caps = SEARCH_BUDGET_CAPS as unknown as Record<string, number>;
  const search = numbers(
    'search',
    Object.keys(SEARCH_BUDGET_CAPS),
    base.search as unknown as Record<string, number>,
    (k, v) =>
      intIn(v, 1, caps[k] ?? 0) ? null : `search.${k} must be an integer in [1, ${caps[k] ?? 0}]`,
  );

  let deployment: DeploymentPolicy = base.deployment;
  if (given('deployment')) {
    const d = input['deployment'];
    if (!isPlainRecord(d)) issues.push('deployment must be an object');
    else if (d['mode'] === 'STRATEGY_DEFAULT') {
      for (const k of unknownKeys(d, ['mode'])) issues.push(`unknown deployment key ${k}`);
      deployment = { mode: 'STRATEGY_DEFAULT' };
    } else if (d['mode'] === 'FIXED_PRESET') {
      for (const k of unknownKeys(d, ['mode', 'presetId']))
        issues.push(`unknown deployment key ${k}`);
      const p = d['presetId'];
      if (typeof p === 'string' && (FORMATION_PRESET_IDS as readonly string[]).includes(p)) {
        deployment = { mode: 'FIXED_PRESET', presetId: p as FormationPresetId };
      } else issues.push('FIXED_PRESET needs a known presetId');
    } else if (d['mode'] === 'FIXED_COMPOSITION') {
      for (const k of unknownKeys(d, ['mode', 'composition']))
        issues.push(`unknown deployment key ${k}`);
      const c = d['composition'];
      if (!isPlainRecord(c)) issues.push('FIXED_COMPOSITION needs a composition object');
      else {
        for (const k of unknownKeys(c, ['INFANTRY', 'ARCHER', 'CAVALRY'])) {
          issues.push(`unknown composition key ${k}`);
        }
        if (
          intIn(c['INFANTRY'], 0, 64) &&
          intIn(c['ARCHER'], 0, 64) &&
          intIn(c['CAVALRY'], 0, 64)
        ) {
          deployment = {
            mode: 'FIXED_COMPOSITION',
            composition: { INFANTRY: c['INFANTRY'], ARCHER: c['ARCHER'], CAVALRY: c['CAVALRY'] },
          };
        } else issues.push('composition needs integer INFANTRY, ARCHER, CAVALRY counts in [0, 64]');
      }
    } else issues.push('unknown deployment mode');
  }

  const pick = <T extends string>(k: string, values: readonly T[], dflt: T): T => {
    if (!given(k)) return dflt;
    const v = input[k];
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
  let allowSurrender = false;
  if (given('allowSurrender')) {
    if (typeof input['allowSurrender'] === 'boolean') allowSurrender = input['allowSurrender'];
    else issues.push('allowSurrender must be a boolean');
  }

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    config: deepFreeze<StrategyConfig>({
      strategyId: id,
      evaluationModel: model,
      deployment,
      weights: weights as unknown as EvaluationWeights,
      cardPreference,
      search: search as unknown as SearchBudget,
      randomSampling,
      tieBreak,
      allowSurrender,
      diagnostics,
    }),
  };
}

/**
 * Ruleset-dependent checks for a HOST before a match (Phase 1D.2 experiments):
 * a FIXED_PRESET must be a legal complete army under `rules`, a
 * FIXED_COMPOSITION a legal composition. Empty = OK.
 */
export function validateStrategyConfigForRules(config: StrategyConfig, rules: Ruleset): string[] {
  const d = config.deployment;
  if (d.mode === 'FIXED_PRESET') {
    return [0, 1].flatMap((seat) => presetIssues(rules, seat as 0 | 1, d.presetId));
  }
  if (d.mode === 'FIXED_COMPOSITION') {
    return isLegalComposition(rules, d.composition)
      ? []
      : ['composition is not a legal army under this ruleset'];
  }
  return [];
}

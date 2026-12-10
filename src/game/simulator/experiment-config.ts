/**
 * Strict runtime parser for experiment configurations (Phase 1D.2,
 * EXPERIMENT_CONFIG_SPEC.md). Everything is validated BEFORE any match runs:
 * unknown keys (at every level), null (never a value — omit instead), NaN /
 * ±Infinity, unsafe integers, illegal strategy / card ids (via the AI's own
 * `createStrategyConfig`), illegal formations under every ruleset, illegal
 * search budgets, worker counts and replication. Pure TypeScript.
 */
import {
  createStrategyConfig,
  STRATEGY_IDS,
  type StrategyConfig,
  type StrategyId,
} from '../ai/ai-config';
import type { ArmyComposition } from '../deployment/army';
import { formationIssues, findReferenceFormation, type FormationDefinition } from './formations';
import { hashJson } from './hash';
import {
  parseRulesetPatch,
  resolveRuleset,
  validateRulesetComparison,
  type ResolvedRuleset,
  type RulesetComparisonSpec,
  type RulesetPatch,
} from './rulesets';

export const EXPERIMENT_SCHEMA_VERSION = 1;
export const MAX_WORKERS = 64;

export type ReplayMode = 'NONE' | 'FAILURES_ONLY' | 'REPRESENTATIVE' | 'SAMPLE_RATE' | 'ALL';
export interface ReplayPolicy {
  readonly mode: ReplayMode;
  /** Only for SAMPLE_RATE: fraction in (0, 1] of COMPLETED matches kept (failures always kept). */
  readonly sampleRate?: number;
}

/** Simulator-only anomaly detectors. Exceeding one is a SAFETY_CAP_EXCEEDED failure, never a draw. */
export interface SimulationSafetyLimits {
  readonly maxDeploymentDecisions: number;
  readonly maxTotalDecisions: number;
  readonly maxSystemCommands: number;
  readonly maxReplayEntries: number;
  readonly maxDiagnosticRecords: number;
}

export const DEFAULT_SAFETY_LIMITS: SimulationSafetyLimits = Object.freeze({
  maxDeploymentDecisions: 200,
  maxTotalDecisions: 2000,
  maxSystemCommands: 10,
  maxReplayEntries: 10_000,
  maxDiagnosticRecords: 5000,
});

export interface StrategyProfile {
  readonly id: string;
  readonly strategyId: StrategyId;
  /** StrategyConfig overrides except `deployment` / `diagnostics` (simulator-controlled). */
  readonly overrides: Readonly<Record<string, unknown>>;
}

export interface Side {
  readonly formation: string;
  readonly strategyProfile: string;
}

export type MatchMatrixConfig =
  | {
      readonly kind: 'FORMATION';
      readonly strategyProfile: string;
      readonly formations: readonly string[];
      readonly includeMirrors: boolean;
    }
  | {
      readonly kind: 'STRATEGY';
      readonly formation: string;
      readonly strategyProfiles: readonly string[];
      readonly includeMirrors: boolean;
    }
  | {
      readonly kind: 'EXPLICIT';
      readonly cases: readonly {
        readonly id: string;
        readonly seat0: Side;
        readonly seat1: Side;
        readonly firstSeat: 0 | 1;
        readonly replicates: number;
      }[];
    };

export interface ExperimentConfig {
  readonly schemaVersion: 1;
  readonly experimentId: string;
  readonly description: string;
  readonly masterSeed: number;
  readonly rulesets: readonly { readonly id: string; readonly patches: readonly RulesetPatch[] }[];
  /**
   * Phase 1D.3b: declared ruleset comparisons (whitelist of changed paths with expected
   * before / after values). Present only when given (absent keys keep older config hashes).
   */
  readonly rulesetComparisons?: readonly RulesetComparisonSpec[];
  readonly formations: readonly FormationDefinition[];
  readonly strategyProfiles: readonly StrategyProfile[];
  readonly matrix: MatchMatrixConfig;
  /** Matches per matrix cell (FORMATION / STRATEGY). Non-mirror cells need a multiple of 4, mirrors of 2. */
  readonly replication: { readonly matchesPerCell: number };
  /** Applied to every profile before the profile's own `search` overrides. */
  readonly searchBudget: Readonly<Record<string, number>>;
  readonly execution: {
    readonly workers: number | 'auto';
    /** Run only the first N cases of the manifest (an explicitly flagged SUBSET). */
    readonly maxMatches: number | null;
    readonly diagnostics: 'SUMMARY' | 'DETAILED';
    readonly replayPolicy: ReplayPolicy;
    readonly validateEveryState: boolean;
    /** Balance experiments default to false: a surrender is then an AGENT_FAILURE. */
    readonly allowSurrender: boolean;
    readonly safetyLimits: SimulationSafetyLimits;
    /**
     * Host worker watchdog (Phase 1D.3a). Wall-clock infrastructure limits, NOT
     * game or AI-budget rules: never part of the experiment identity / config
     * hash and never able to change a completed match. A timeout is a
     * WORKER_FAILURE (environment-dependent, not deterministically reproducible).
     */
    readonly watchdog: WatchdogConfig;
    /**
     * Collect host-side engagement diagnostics in every result (Phase 1D.3a).
     * Read-only analytics: not part of the experiment identity; a match plays
     * identically with it on or off (only the result gains `engagement`).
     */
    readonly engagementDiagnostics: boolean;
    /** Collect host-side endgame (lone-king) diagnostics (Phase 1D.3b); read-only like engagement. */
    readonly endgameDiagnostics: boolean;
  };
  readonly reporting: { readonly title: string; readonly representativePerReason: number };
}

export interface WatchdogConfig {
  /** Worker start → 'ready'. */
  readonly initTimeoutMs: number;
  /** Case dispatched → result. */
  readonly caseTimeoutMs: number;
  /** 'stop' sent to a finished worker → its exit (Phase 1D.3a.1 F04). */
  readonly shutdownTimeoutMs: number;
}

/**
 * Defaults (Phase 1D.3a): 30 s to initialise, 120 s per case. Measured normal
 * matches take ≈ 0.4–6 s per case on the 2-vCPU reference machine (pilot
 * runs, SIMULATOR_BENCHMARK_REPORT), so the per-case limit leaves a > 15×
 * margin; adjust per environment with `execution.watchdog`.
 */
export const DEFAULT_WATCHDOG: WatchdogConfig = Object.freeze({
  initTimeoutMs: 30_000,
  caseTimeoutMs: 120_000,
  shutdownTimeoutMs: 10_000,
});

/** Everything resolved from a valid config (rulesets, formations, configs per side). */
export interface ParsedExperiment {
  readonly config: ExperimentConfig;
  /** Hash of everything that can influence a match or its classification. */
  readonly configHash: string;
  readonly rulesets: readonly ResolvedRuleset[];
  /** `${profileId}@${formationId}` → frozen StrategyConfig with FIXED_COMPOSITION. */
  readonly strategyConfigs: Readonly<Record<string, StrategyConfig>>;
}

export type ParseResult =
  | { readonly ok: true; readonly experiment: ParsedExperiment }
  | { readonly ok: false; readonly issues: readonly string[] };

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

export const sideConfigKey = (profileId: string, formationId: string): string =>
  `${profileId}@${formationId}`;

/** Fields that never influence a match result or its classification. */
export function experimentIdentity(c: ExperimentConfig): unknown {
  const e = c.execution;
  return {
    ...c,
    description: '',
    reporting: null,
    execution: { allowSurrender: e.allowSurrender, safetyLimits: e.safetyLimits },
  };
}

export function parseExperimentConfig(input: unknown): ParseResult {
  const issues: string[] = [];
  if (!isRecord(input)) return { ok: false, issues: ['config must be a JSON object'] };

  // ---------- helpers
  const obj = (
    o: Record<string, unknown>,
    where: string,
    required: readonly string[],
    optional: readonly string[],
  ) => {
    for (const k of Object.keys(o)) {
      if (![...required, ...optional].includes(k)) issues.push(`${where}: unknown key ${k}`);
      else if (o[k] === null) issues.push(`${where}.${k}: must not be null (omit it instead)`);
    }
    for (const k of required) if (!Object.hasOwn(o, k)) issues.push(`${where}: missing ${k}`);
  };
  const int = (v: unknown, where: string, lo: number, hi: number): number | null => {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      issues.push(`${where}: must be a finite number`);
      return null;
    }
    if (!Number.isSafeInteger(v) || v < lo || v > hi) {
      issues.push(`${where}: must be a safe integer in [${lo}, ${hi}]`);
      return null;
    }
    return v;
  };
  const str = (v: unknown, where: string, re: RegExp = ID): string | null => {
    if (typeof v !== 'string' || !re.test(v)) {
      issues.push(`${where}: must be a string matching ${re.source}`);
      return null;
    }
    return v;
  };
  const arr = (v: unknown, where: string, min: number, max: number): unknown[] => {
    if (!Array.isArray(v) || v.length < min || v.length > max) {
      issues.push(`${where}: must be an array of ${min}..${max} items`);
      return [];
    }
    return v as unknown[];
  };
  const bool = (v: unknown, where: string, dflt: boolean): boolean => {
    if (v === undefined) return dflt;
    if (typeof v !== 'boolean') issues.push(`${where}: must be a boolean`);
    return v === true;
  };
  const unique = (ids: (string | null)[], where: string) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (id === null) continue;
      if (seen.has(id)) issues.push(`${where}: duplicate id ${id}`);
      seen.add(id);
    }
  };

  obj(
    input,
    'config',
    [
      'schemaVersion',
      'experimentId',
      'masterSeed',
      'rulesets',
      'formations',
      'strategyProfiles',
      'matrix',
      'replication',
    ],
    ['description', 'searchBudget', 'execution', 'reporting', 'rulesetComparisons'],
  );
  if (input['schemaVersion'] !== EXPERIMENT_SCHEMA_VERSION) {
    issues.push(`config.schemaVersion: must be ${EXPERIMENT_SCHEMA_VERSION}`);
  }
  const experimentId = str(input['experimentId'], 'config.experimentId') ?? '';
  const description = input['description'] === undefined ? '' : input['description'];
  if (typeof description !== 'string' || description.length > 4000) {
    issues.push('config.description: must be a string (≤ 4000 chars)');
  }
  const masterSeed = int(input['masterSeed'], 'config.masterSeed', 0, 0xffff_ffff) ?? 0;

  // ---------- rulesets
  const rulesets: { id: string; patches: RulesetPatch[] }[] = [];
  arr(input['rulesets'], 'config.rulesets', 1, 16).forEach((r, i) => {
    const w = `config.rulesets[${i}]`;
    if (!isRecord(r)) {
      issues.push(`${w}: must be an object`);
      return;
    }
    obj(r, w, ['id'], ['patches']);
    const id = typeof r['id'] === 'string' ? r['id'] : null;
    if (id === null) issues.push(`${w}.id: must be a string`);
    const patches: RulesetPatch[] = [];
    if (r['patches'] !== undefined) {
      arr(r['patches'], `${w}.patches`, 0, 32).forEach((p, j) => {
        const parsed = parseRulesetPatch(p, `${w}.patches[${j}]`, issues);
        if (parsed !== null) patches.push(parsed);
      });
    }
    if (id !== null) rulesets.push({ id, patches });
  });
  unique(
    rulesets.map((r) => r.id),
    'config.rulesets',
  );
  const resolved: ResolvedRuleset[] = [];
  for (const r of rulesets) {
    const res = resolveRuleset(r);
    if (res.ok) resolved.push(res.ruleset);
    else issues.push(...res.issues.map((m) => `config.rulesets: ${m}`));
  }
  const hashes = new Map<string, string>();
  for (const r of resolved) {
    const other = hashes.get(r.hash);
    if (other !== undefined)
      issues.push(`config.rulesets: ${r.id} has the same content as ${other}`);
    hashes.set(r.hash, r.id);
  }

  // ---------- declared ruleset comparisons (Phase 1D.3b): any undeclared difference is an error
  let rulesetComparisons: RulesetComparisonSpec[] | undefined;
  if (input['rulesetComparisons'] !== undefined) {
    rulesetComparisons = [];
    arr(input['rulesetComparisons'], 'config.rulesetComparisons', 1, 32).forEach((c, i) => {
      const w = `config.rulesetComparisons[${i}]`;
      if (!isRecord(c)) {
        issues.push(`${w}: must be an object`);
        return;
      }
      obj(c, w, ['baseline', 'candidate', 'changes'], []);
      const b = resolved.find((x) => x.id === c['baseline']);
      const k = resolved.find((x) => x.id === c['candidate']);
      if (b === undefined) issues.push(`${w}.baseline: not one of config.rulesets`);
      if (k === undefined) issues.push(`${w}.candidate: not one of config.rulesets`);
      const changes: { path: string; before: unknown; after: unknown }[] = [];
      arr(c['changes'], `${w}.changes`, 1, 32).forEach((ch, j) => {
        const cw = `${w}.changes[${j}]`;
        if (!isRecord(ch)) {
          issues.push(`${cw}: must be an object`);
          return;
        }
        obj(ch, cw, ['path', 'after'], ['before']);
        const path = str(ch['path'], `${cw}.path`, /^[A-Za-z0-9_.]{1,200}$/);
        if (path !== null) changes.push({ path, before: ch['before'], after: ch['after'] });
      });
      unique(
        changes.map((x) => x.path),
        `${w}.changes`,
      );
      const spec: RulesetComparisonSpec = {
        baseline: String(c['baseline']),
        candidate: String(c['candidate']),
        changes,
      };
      if (b !== undefined && k !== undefined)
        issues.push(...validateRulesetComparison(spec, b.rules, k.rules).map((m) => `${w}: ${m}`));
      rulesetComparisons?.push(spec);
    });
  }

  // ---------- formations
  const formations: FormationDefinition[] = [];
  arr(input['formations'], 'config.formations', 1, 32).forEach((f, i) => {
    const w = `config.formations[${i}]`;
    if (typeof f === 'string') {
      const ref = findReferenceFormation(f);
      if (ref === undefined) issues.push(`${w}: unknown reference formation ${f} (F01..F08)`);
      else formations.push(ref);
      return;
    }
    if (!isRecord(f)) {
      issues.push(`${w}: must be a reference id (F01..F08) or {id, name?, composition}`);
      return;
    }
    obj(f, w, ['id', 'composition'], ['name']);
    const id = str(f['id'], `${w}.id`);
    if (id !== null && /^F0[1-8]$/.test(id))
      issues.push(`${w}.id: ${id} is reserved for the reference formation`);
    const c = f['composition'];
    if (!isRecord(c)) {
      issues.push(`${w}.composition: must be an object`);
      return;
    }
    obj(c, `${w}.composition`, ['INFANTRY', 'ARCHER', 'CAVALRY'], []);
    const comp: ArmyComposition = {
      INFANTRY: int(c['INFANTRY'], `${w}.composition.INFANTRY`, 0, 20) ?? 0,
      ARCHER: int(c['ARCHER'], `${w}.composition.ARCHER`, 0, 20) ?? 0,
      CAVALRY: int(c['CAVALRY'], `${w}.composition.CAVALRY`, 0, 20) ?? 0,
    };
    const name = f['name'] === undefined ? (id ?? '') : f['name'];
    if (typeof name !== 'string') issues.push(`${w}.name: must be a string`);
    if (id !== null)
      formations.push({ id, name: typeof name === 'string' ? name : id, composition: comp });
  });
  unique(
    formations.map((f) => f.id),
    'config.formations',
  );
  for (const r of resolved) {
    for (const f of formations)
      issues.push(...formationIssues(r.rules, f).map((m) => `config.formations: ${m}`));
  }

  // ---------- search budget
  let searchBudget: Record<string, number> = {};
  if (input['searchBudget'] !== undefined) {
    if (!isRecord(input['searchBudget'])) issues.push('config.searchBudget: must be an object');
    else searchBudget = { ...(input['searchBudget'] as Record<string, number>) };
  }

  // ---------- strategy profiles
  const profiles: StrategyProfile[] = [];
  arr(input['strategyProfiles'], 'config.strategyProfiles', 1, 16).forEach((p, i) => {
    const w = `config.strategyProfiles[${i}]`;
    if (!isRecord(p)) {
      issues.push(`${w}: must be an object`);
      return;
    }
    obj(p, w, ['id', 'strategyId'], ['overrides']);
    const id = str(p['id'], `${w}.id`);
    const sid = p['strategyId'];
    if (typeof sid !== 'string' || !(STRATEGY_IDS as readonly string[]).includes(sid)) {
      issues.push(`${w}.strategyId: unknown strategy ${String(sid)} (${STRATEGY_IDS.join(', ')})`);
      return;
    }
    let overrides: Record<string, unknown> = {};
    if (p['overrides'] !== undefined) {
      if (!isRecord(p['overrides'])) issues.push(`${w}.overrides: must be an object`);
      else {
        overrides = p['overrides'];
        if (overrides['search'] !== undefined && !isRecord(overrides['search'])) {
          issues.push(`${w}.overrides.search: must be an object`);
        }
        for (const k of ['strategyId', 'deployment', 'diagnostics']) {
          if (Object.hasOwn(overrides, k))
            issues.push(`${w}.overrides.${k}: controlled by the simulator`);
        }
      }
    }
    if (id !== null) profiles.push({ id, strategyId: sid as StrategyId, overrides });
  });
  unique(
    profiles.map((p) => p.id),
    'config.strategyProfiles',
  );

  // ---------- execution / reporting (needed for allowSurrender below)
  const exIn = input['execution'] === undefined ? {} : input['execution'];
  let execution: ExperimentConfig['execution'] = {
    workers: 'auto',
    maxMatches: null,
    diagnostics: 'SUMMARY',
    replayPolicy: { mode: 'FAILURES_ONLY' },
    validateEveryState: false,
    allowSurrender: false,
    safetyLimits: DEFAULT_SAFETY_LIMITS,
    watchdog: DEFAULT_WATCHDOG,
    engagementDiagnostics: false,
    endgameDiagnostics: false,
  };
  if (!isRecord(exIn)) issues.push('config.execution: must be an object');
  else {
    obj(
      exIn,
      'config.execution',
      [],
      [
        'workers',
        'maxMatches',
        'diagnostics',
        'replayPolicy',
        'validateEveryState',
        'allowSurrender',
        'safetyLimits',
        'watchdog',
        'engagementDiagnostics',
        'endgameDiagnostics',
      ],
    );
    let workers: number | 'auto' = 'auto';
    if (exIn['workers'] !== undefined && exIn['workers'] !== 'auto') {
      workers = int(exIn['workers'], 'config.execution.workers', 1, MAX_WORKERS) ?? 1;
    }
    const maxMatches =
      exIn['maxMatches'] === undefined
        ? null
        : int(exIn['maxMatches'], 'config.execution.maxMatches', 1, 10_000_000);
    const diag = exIn['diagnostics'] ?? 'SUMMARY';
    if (diag !== 'SUMMARY' && diag !== 'DETAILED')
      issues.push('config.execution.diagnostics: SUMMARY or DETAILED');
    let replayPolicy: ReplayPolicy = { mode: 'FAILURES_ONLY' };
    if (exIn['replayPolicy'] !== undefined) {
      const rp = exIn['replayPolicy'];
      if (!isRecord(rp)) issues.push('config.execution.replayPolicy: must be an object');
      else {
        obj(rp, 'config.execution.replayPolicy', ['mode'], ['sampleRate']);
        const mode = rp['mode'];
        if (
          !['NONE', 'FAILURES_ONLY', 'REPRESENTATIVE', 'SAMPLE_RATE', 'ALL'].includes(String(mode))
        ) {
          issues.push(
            'config.execution.replayPolicy.mode: NONE | FAILURES_ONLY | REPRESENTATIVE | SAMPLE_RATE | ALL',
          );
        } else if (mode === 'SAMPLE_RATE') {
          const r = rp['sampleRate'];
          if (typeof r !== 'number' || !Number.isFinite(r) || r <= 0 || r > 1) {
            issues.push('config.execution.replayPolicy.sampleRate: a finite number in (0, 1]');
          } else replayPolicy = { mode, sampleRate: r };
        } else {
          if (rp['sampleRate'] !== undefined)
            issues.push('config.execution.replayPolicy.sampleRate: only for SAMPLE_RATE');
          replayPolicy = { mode: mode as ReplayMode };
        }
      }
    }
    let safetyLimits = DEFAULT_SAFETY_LIMITS;
    if (exIn['safetyLimits'] !== undefined) {
      const s = exIn['safetyLimits'];
      if (!isRecord(s)) issues.push('config.execution.safetyLimits: must be an object');
      else {
        obj(s, 'config.execution.safetyLimits', [], Object.keys(DEFAULT_SAFETY_LIMITS));
        const pick = (k: keyof SimulationSafetyLimits, hi: number) =>
          s[k] === undefined
            ? DEFAULT_SAFETY_LIMITS[k]
            : (int(s[k], `config.execution.safetyLimits.${k}`, 1, hi) ?? 1);
        safetyLimits = {
          maxDeploymentDecisions: pick('maxDeploymentDecisions', 100_000),
          maxTotalDecisions: pick('maxTotalDecisions', 1_000_000),
          maxSystemCommands: pick('maxSystemCommands', 10_000),
          maxReplayEntries: pick('maxReplayEntries', 10_000),
          maxDiagnosticRecords: pick('maxDiagnosticRecords', 1_000_000),
        };
      }
    }
    let watchdog: WatchdogConfig = DEFAULT_WATCHDOG;
    if (exIn['watchdog'] !== undefined) {
      const w = exIn['watchdog'];
      if (!isRecord(w)) issues.push('config.execution.watchdog: must be an object');
      else {
        obj(
          w,
          'config.execution.watchdog',
          [],
          ['initTimeoutMs', 'caseTimeoutMs', 'shutdownTimeoutMs'],
        );
        watchdog = {
          initTimeoutMs:
            w['initTimeoutMs'] === undefined
              ? DEFAULT_WATCHDOG.initTimeoutMs
              : (int(
                  w['initTimeoutMs'],
                  'config.execution.watchdog.initTimeoutMs',
                  50,
                  3_600_000,
                ) ?? DEFAULT_WATCHDOG.initTimeoutMs),
          caseTimeoutMs:
            w['caseTimeoutMs'] === undefined
              ? DEFAULT_WATCHDOG.caseTimeoutMs
              : (int(
                  w['caseTimeoutMs'],
                  'config.execution.watchdog.caseTimeoutMs',
                  50,
                  86_400_000,
                ) ?? DEFAULT_WATCHDOG.caseTimeoutMs),
          shutdownTimeoutMs:
            w['shutdownTimeoutMs'] === undefined
              ? DEFAULT_WATCHDOG.shutdownTimeoutMs
              : (int(
                  w['shutdownTimeoutMs'],
                  'config.execution.watchdog.shutdownTimeoutMs',
                  50,
                  600_000,
                ) ?? DEFAULT_WATCHDOG.shutdownTimeoutMs),
        };
      }
    }
    execution = {
      workers,
      maxMatches,
      diagnostics: diag === 'DETAILED' ? 'DETAILED' : 'SUMMARY',
      replayPolicy,
      validateEveryState: bool(
        exIn['validateEveryState'],
        'config.execution.validateEveryState',
        false,
      ),
      allowSurrender: bool(exIn['allowSurrender'], 'config.execution.allowSurrender', false),
      safetyLimits,
      watchdog,
      engagementDiagnostics: bool(
        exIn['engagementDiagnostics'],
        'config.execution.engagementDiagnostics',
        false,
      ),
      endgameDiagnostics: bool(
        exIn['endgameDiagnostics'],
        'config.execution.endgameDiagnostics',
        false,
      ),
    };
  }
  const repIn = input['reporting'] === undefined ? {} : input['reporting'];
  let reporting = { title: experimentId, representativePerReason: 1 };
  if (!isRecord(repIn)) issues.push('config.reporting: must be an object');
  else {
    obj(repIn, 'config.reporting', [], ['title', 'representativePerReason']);
    const title = repIn['title'] ?? experimentId;
    if (typeof title !== 'string') issues.push('config.reporting.title: must be a string');
    reporting = {
      title: typeof title === 'string' ? title : experimentId,
      representativePerReason:
        repIn['representativePerReason'] === undefined
          ? 1
          : (int(
              repIn['representativePerReason'],
              'config.reporting.representativePerReason',
              1,
              20,
            ) ?? 1),
    };
  }

  // ---------- resolved strategy configs per (profile, formation)
  const strategyConfigs: Record<string, StrategyConfig> = {};
  for (const p of profiles) {
    const search = {
      ...searchBudget,
      ...(isRecord(p.overrides['search']) ? p.overrides['search'] : {}),
    };
    for (const f of formations) {
      const r = createStrategyConfig({
        ...p.overrides,
        strategyId: p.strategyId,
        search,
        diagnostics: 'SUMMARY',
        deployment: { mode: 'FIXED_COMPOSITION', composition: { ...f.composition } },
      });
      if (!r.ok) {
        issues.push(...r.issues.map((m) => `config.strategyProfiles(${p.id}): ${m}`));
        break;
      }
      if (r.config.allowSurrender && !execution.allowSurrender) {
        issues.push(
          `config.strategyProfiles(${p.id}): allowSurrender needs execution.allowSurrender = true`,
        );
      }
      strategyConfigs[sideConfigKey(p.id, f.id)] = r.config;
    }
  }

  // ---------- matrix
  const fIds = formations.map((f) => f.id);
  const pIds = profiles.map((p) => p.id);
  const refF = (v: unknown, w: string) => {
    if (typeof v !== 'string' || !fIds.includes(v))
      issues.push(`${w}: unknown formation ${String(v)}`);
    return String(v);
  };
  const refP = (v: unknown, w: string) => {
    if (typeof v !== 'string' || !pIds.includes(v))
      issues.push(`${w}: unknown strategy profile ${String(v)}`);
    return String(v);
  };
  let matrix: MatchMatrixConfig = { kind: 'EXPLICIT', cases: [] };
  const m = input['matrix'];
  if (!isRecord(m)) issues.push('config.matrix: must be an object');
  else if (m['kind'] === 'FORMATION') {
    obj(m, 'config.matrix', ['kind', 'strategyProfile'], ['formations', 'includeMirrors']);
    const list =
      m['formations'] === undefined
        ? fIds
        : arr(m['formations'], 'config.matrix.formations', 1, 32).map((x, i) =>
            refF(x, `config.matrix.formations[${i}]`),
          );
    unique(list, 'config.matrix.formations');
    matrix = {
      kind: 'FORMATION',
      strategyProfile: refP(m['strategyProfile'], 'config.matrix.strategyProfile'),
      formations: list,
      includeMirrors: bool(m['includeMirrors'], 'config.matrix.includeMirrors', true),
    };
  } else if (m['kind'] === 'STRATEGY') {
    obj(m, 'config.matrix', ['kind', 'formation'], ['strategyProfiles', 'includeMirrors']);
    const list =
      m['strategyProfiles'] === undefined
        ? pIds
        : arr(m['strategyProfiles'], 'config.matrix.strategyProfiles', 1, 16).map((x, i) =>
            refP(x, `config.matrix.strategyProfiles[${i}]`),
          );
    unique(list, 'config.matrix.strategyProfiles');
    matrix = {
      kind: 'STRATEGY',
      formation: refF(m['formation'], 'config.matrix.formation'),
      strategyProfiles: list,
      includeMirrors: bool(m['includeMirrors'], 'config.matrix.includeMirrors', true),
    };
  } else if (m['kind'] === 'EXPLICIT') {
    obj(m, 'config.matrix', ['kind', 'cases'], []);
    const cases = arr(m['cases'], 'config.matrix.cases', 1, 10_000).map((c, i) => {
      const w = `config.matrix.cases[${i}]`;
      if (!isRecord(c)) {
        issues.push(`${w}: must be an object`);
        return null;
      }
      obj(c, w, ['id', 'seat0', 'seat1', 'firstSeat', 'replicates'], []);
      const side = (s: unknown, ws: string): Side => {
        if (!isRecord(s)) {
          issues.push(`${ws}: must be an object`);
          return { formation: '', strategyProfile: '' };
        }
        obj(s, ws, ['formation', 'strategyProfile'], []);
        return {
          formation: refF(s['formation'], `${ws}.formation`),
          strategyProfile: refP(s['strategyProfile'], `${ws}.strategyProfile`),
        };
      };
      const fs = c['firstSeat'];
      if (fs !== 0 && fs !== 1) issues.push(`${w}.firstSeat: 0 or 1`);
      const firstSeat: 0 | 1 = fs === 1 ? 1 : 0;
      return {
        id: str(c['id'], `${w}.id`) ?? '',
        seat0: side(c['seat0'], `${w}.seat0`),
        seat1: side(c['seat1'], `${w}.seat1`),
        firstSeat,
        replicates: int(c['replicates'], `${w}.replicates`, 1, 100_000) ?? 1,
      };
    });
    const ok = cases.filter((c): c is NonNullable<typeof c> => c !== null);
    unique(
      ok.map((c) => c.id),
      'config.matrix.cases',
    );
    matrix = { kind: 'EXPLICIT', cases: ok };
  } else issues.push('config.matrix.kind: FORMATION | STRATEGY | EXPLICIT');

  // ---------- replication
  const rep = input['replication'];
  let matchesPerCell = 0;
  if (!isRecord(rep)) issues.push('config.replication: must be an object');
  else {
    obj(rep, 'config.replication', ['matchesPerCell'], []);
    matchesPerCell =
      int(rep['matchesPerCell'], 'config.replication.matchesPerCell', 1, 1_000_000) ?? 0;
    if (matrix.kind !== 'EXPLICIT' && matchesPerCell % 4 !== 0) {
      issues.push(
        'config.replication.matchesPerCell: must be a multiple of 4 (seat × first-player balance)',
      );
    }
  }

  if (issues.length > 0) return { ok: false, issues };
  const config: ExperimentConfig = {
    schemaVersion: 1,
    experimentId,
    description: description as string,
    masterSeed,
    rulesets,
    ...(rulesetComparisons === undefined ? {} : { rulesetComparisons }),
    formations,
    strategyProfiles: profiles,
    matrix,
    replication: { matchesPerCell },
    searchBudget,
    execution,
    reporting,
  };
  return {
    ok: true,
    experiment: {
      config,
      configHash: hashJson({
        identity: experimentIdentity(config),
        rulesetHashes: resolved.map((r) => r.hash),
      }),
      rulesets: resolved,
      strategyConfigs,
    },
  };
}

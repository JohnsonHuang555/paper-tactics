/**
 * Experiment ruleset registry (Phase 1D.2, BALANCE_SIMULATION_SPEC §5).
 * Experimental rulesets are DERIVED from the formal v1.2-baseline by a closed
 * set of typed patches; the baseline object itself is never modified and its
 * id can never be reused for different values. Every resolved ruleset carries
 * a stable id (`version`) and a content hash (`rulesetContentHash`).
 */
import { CARD_REGISTRY } from '../cards/card-registry';
import { deepFreeze, type CardId, type Ruleset } from '../config/ruleset';
import { V1_2_BASELINE } from '../config/v1.2-baseline';
import { getFormalRuleset, getShippedRuleset } from '../config';
import { hashJson } from './hash';

export const BASELINE_RULESET_ID = V1_2_BASELINE.version;
const ARMY_UNITS = ['INFANTRY', 'ARCHER', 'CAVALRY'] as const;
type ArmyUnit = (typeof ARMY_UNITS)[number];
const CARD_IDS = Object.keys(CARD_REGISTRY) as CardId[];

export type RulesetPatch =
  | { readonly kind: 'KING_HP'; readonly value: number }
  | { readonly kind: 'UNIT_HP'; readonly unit: ArmyUnit; readonly value: number }
  | { readonly kind: 'UNIT_COST'; readonly unit: ArmyUnit; readonly value: number }
  | { readonly kind: 'ARMY_BUDGET'; readonly value: number }
  | { readonly kind: 'CARD_AP'; readonly card: CardId; readonly value: number }
  | { readonly kind: 'CARD_COUNTS'; readonly counts: Readonly<Partial<Record<CardId, number>>> }
  | { readonly kind: 'NO_PROGRESS_LIMIT'; readonly value: number }
  | { readonly kind: 'TOTAL_TURN_LIMIT'; readonly value: number }
  | { readonly kind: 'TACTICAL_CONVERSION'; readonly enabled: boolean; readonly perTurn: number }
  /** Phase 1D.3b experimental lone-king endgame (BALANCE_EXPERIMENT_PLAN.md §3.1). */
  | { readonly kind: 'LONE_KING'; readonly mode: 'ARMY_ELIMINATED' }
  | { readonly kind: 'LONE_KING'; readonly mode: 'COUNTDOWN'; readonly ownTurns: number }
  /**
   * Phase 1D.3b cavalry zone of control: GALLOP_EXEMPT = the GALLOP profile ignores ZoC
   * (C1); OFF = no cavalry profile is stopped by ZoC (C2, diagnostic).
   */
  | { readonly kind: 'ZONE_OF_CONTROL'; readonly mode: 'GALLOP_EXEMPT' | 'OFF' };

export const RULESET_PATCH_KINDS = [
  'KING_HP',
  'UNIT_HP',
  'UNIT_COST',
  'ARMY_BUDGET',
  'CARD_AP',
  'CARD_COUNTS',
  'NO_PROGRESS_LIMIT',
  'TOTAL_TURN_LIMIT',
  'TACTICAL_CONVERSION',
  'LONE_KING',
  'ZONE_OF_CONTROL',
] as const;

/** A ruleset reference as written in an experiment config. */
export interface RulesetReference {
  /** `v1.2-baseline`, or an experimental id `exp-…` (never the baseline id with patches). */
  readonly id: string;
  readonly patches: readonly RulesetPatch[];
}

export interface ResolvedRuleset {
  readonly id: string;
  readonly hash: string;
  readonly patches: readonly RulesetPatch[];
  readonly rules: Ruleset;
}

const EXP_ID = /^exp-[a-z0-9][a-z0-9.-]{0,62}$/;
const isInt = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= lo && v <= hi;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

/** Strictly parse one patch (unknown keys, wrong types and out-of-range values are errors). */
export function parseRulesetPatch(
  input: unknown,
  where: string,
  issues: string[],
): RulesetPatch | null {
  if (!isRecord(input)) {
    issues.push(`${where}: patch must be an object`);
    return null;
  }
  const kind = input['kind'];
  const keys = (allowed: readonly string[]) => {
    for (const k of Object.keys(input)) {
      if (!allowed.includes(k)) issues.push(`${where}: unknown key ${k}`);
    }
  };
  const int = (k: string, lo: number, hi: number): number | null => {
    const v = input[k];
    if (!isInt(v, lo, hi)) {
      issues.push(`${where}.${k}: must be an integer in [${lo}, ${hi}]`);
      return null;
    }
    return v;
  };
  const unit = (): ArmyUnit | null => {
    const u = input['unit'];
    if (typeof u === 'string' && (ARMY_UNITS as readonly string[]).includes(u))
      return u as ArmyUnit;
    issues.push(`${where}.unit: must be one of ${ARMY_UNITS.join(', ')}`);
    return null;
  };
  const before = issues.length;
  let out: RulesetPatch | null = null;
  switch (kind) {
    case 'KING_HP': {
      keys(['kind', 'value']);
      const value = int('value', 1, 10);
      if (value !== null) out = { kind, value };
      break;
    }
    case 'UNIT_HP':
    case 'UNIT_COST': {
      keys(['kind', 'unit', 'value']);
      const u = unit();
      const value = int('value', 1, kind === 'UNIT_HP' ? 10 : 20);
      if (u !== null && value !== null) out = { kind, unit: u, value };
      break;
    }
    case 'ARMY_BUDGET': {
      keys(['kind', 'value']);
      const value = int('value', 1, 100);
      if (value !== null) out = { kind, value };
      break;
    }
    case 'CARD_AP': {
      keys(['kind', 'card', 'value']);
      const card = input['card'];
      const value = int('value', 1, 2);
      if (typeof card !== 'string' || !(CARD_IDS as string[]).includes(card)) {
        issues.push(`${where}.card: unknown card ${String(card)}`);
      } else if (value !== null) out = { kind, card: card as CardId, value };
      break;
    }
    case 'CARD_COUNTS': {
      keys(['kind', 'counts']);
      const c = input['counts'];
      if (!isRecord(c) || Object.keys(c).length === 0) {
        issues.push(`${where}.counts: must be a non-empty object`);
        break;
      }
      const counts: Partial<Record<CardId, number>> = {};
      for (const [k, v] of Object.entries(c)) {
        if (!(CARD_IDS as string[]).includes(k)) issues.push(`${where}.counts: unknown card ${k}`);
        else if (!isInt(v, 0, 30))
          issues.push(`${where}.counts.${k}: must be an integer in [0, 30]`);
        else counts[k as CardId] = v;
      }
      out = { kind, counts };
      break;
    }
    case 'NO_PROGRESS_LIMIT': {
      keys(['kind', 'value']);
      const value = int('value', 2, 200);
      if (value !== null) out = { kind, value };
      break;
    }
    case 'TOTAL_TURN_LIMIT': {
      keys(['kind', 'value']);
      const value = int('value', 2, 1000);
      if (value !== null) out = { kind, value };
      break;
    }
    case 'TACTICAL_CONVERSION': {
      keys(['kind', 'enabled', 'perTurn']);
      const enabled = input['enabled'];
      const perTurn = int('perTurn', 1, 10);
      if (typeof enabled !== 'boolean') issues.push(`${where}.enabled: must be a boolean`);
      else if (perTurn !== null) out = { kind, enabled, perTurn };
      break;
    }
    case 'LONE_KING': {
      const mode = input['mode'];
      if (mode === 'ARMY_ELIMINATED') {
        keys(['kind', 'mode']);
        out = { kind, mode };
      } else if (mode === 'COUNTDOWN') {
        keys(['kind', 'mode', 'ownTurns']);
        const ownTurns = int('ownTurns', 1, 30);
        if (ownTurns !== null) out = { kind, mode, ownTurns };
      } else issues.push(`${where}.mode: must be ARMY_ELIMINATED or COUNTDOWN`);
      break;
    }
    case 'ZONE_OF_CONTROL': {
      keys(['kind', 'mode']);
      const mode = input['mode'];
      if (mode === 'GALLOP_EXEMPT' || mode === 'OFF') out = { kind, mode };
      else issues.push(`${where}.mode: must be GALLOP_EXEMPT or OFF`);
      break;
    }
    default:
      issues.push(`${where}.kind: unknown patch kind ${String(kind)}`);
  }
  return issues.length === before ? out : null;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * Content hash of a ruleset: SHA-256 of its canonical JSON WITHOUT the
 * `version` label, so two ids with identical values have the same hash (a
 * renamed ruleset can never pass as a different experimental condition).
 */
export const rulesetContentHash = (rules: Ruleset): string => hashJson({ ...rules, version: '' });

/**
 * Resolve a reference into a frozen ruleset. The baseline id resolves to the
 * formal object (no patches allowed); an `exp-` id applies its patches to a
 * deep copy of the baseline. Returns issues for semantic problems (e.g. a
 * CARD_COUNTS patch that changes the deck size).
 */
export function resolveRuleset(
  ref: RulesetReference,
): { ok: true; ruleset: ResolvedRuleset } | { ok: false; issues: string[] } {
  // Shipped rulesets (formal v1.2-baseline / v1.3, playtest v1.4-playtest) resolve to their
  // objects, unpatched. Experimental `exp-` rulesets are still derived from v1.2-baseline.
  const formal = getShippedRuleset(ref.id);
  if (formal !== null) {
    if (ref.patches.length > 0) {
      return {
        ok: false,
        issues: [
          `${ref.id}: the ${getFormalRuleset(ref.id) !== null ? 'formal' : 'playtest'} ruleset cannot be patched; use an exp- id`,
        ],
      };
    }
    return {
      ok: true,
      ruleset: { id: ref.id, hash: rulesetContentHash(formal), patches: [], rules: formal },
    };
  }
  if (!EXP_ID.test(ref.id)) {
    return {
      ok: false,
      issues: [`${ref.id}: experimental ruleset ids must match ${EXP_ID.source}`],
    };
  }
  if (ref.patches.length === 0)
    return { ok: false, issues: [`${ref.id}: an experimental ruleset needs ≥ 1 patch`] };
  const r = clone(V1_2_BASELINE) as unknown as {
    -readonly [K in keyof Ruleset]: Ruleset[K];
  } & Record<string, unknown>;
  const issues: string[] = [];
  const units = r.units as unknown as Record<string, { hp: number; cost: number }>;
  const cards = r.cards as unknown as Record<string, { count: number; actionPoints: number }>;
  const seen = new Set<string>();
  for (const p of ref.patches) {
    const key = `${p.kind}:${'unit' in p ? p.unit : 'card' in p ? p.card : ''}`;
    if (seen.has(key)) issues.push(`${ref.id}: duplicate patch ${key}`);
    seen.add(key);
    switch (p.kind) {
      case 'KING_HP':
        (units['KING'] as { hp: number }).hp = p.value;
        break;
      case 'UNIT_HP':
        (units[p.unit] as { hp: number }).hp = p.value;
        break;
      case 'UNIT_COST':
        (units[p.unit] as { cost: number }).cost = p.value;
        break;
      case 'ARMY_BUDGET':
        (r.army as { budget: number }).budget = p.value;
        break;
      case 'CARD_AP':
        if (p.value > r.turn.actionPoints)
          issues.push(`${ref.id}: ${p.card} AP exceeds the turn AP`);
        (cards[p.card] as { actionPoints: number }).actionPoints = p.value;
        break;
      case 'CARD_COUNTS': {
        const before = Object.values(cards).reduce((s, c) => s + c.count, 0);
        for (const [k, v] of Object.entries(p.counts)) (cards[k] as { count: number }).count = v;
        const after = Object.values(cards).reduce((s, c) => s + c.count, 0);
        if (after !== before)
          issues.push(`${ref.id}: CARD_COUNTS must keep the deck size ${before} (got ${after})`);
        break;
      }
      case 'NO_PROGRESS_LIMIT':
        (r.draw as { noProgressTurnLimit: number }).noProgressTurnLimit = p.value;
        break;
      case 'TOTAL_TURN_LIMIT':
        (r.draw as { totalTurnLimit: number }).totalTurnLimit = p.value;
        break;
      case 'TACTICAL_CONVERSION':
        (r.tacticalConversion as { enabled: boolean; perTurn: number }).enabled = p.enabled;
        (r.tacticalConversion as { enabled: boolean; perTurn: number }).perTurn = p.perTurn;
        break;
      case 'LONE_KING':
        r.experimental = {
          ...r.experimental,
          loneKing:
            p.mode === 'ARMY_ELIMINATED'
              ? { mode: 'ARMY_ELIMINATED' }
              : { mode: 'COUNTDOWN', ownTurns: p.ownTurns },
        };
        break;
      case 'ZONE_OF_CONTROL': {
        const mv = (
          r.units as unknown as Record<
            string,
            { movement: Record<string, { zoneOfControlApplies: boolean } | undefined> }
          >
        )['CAVALRY']?.movement;
        const profiles = p.mode === 'GALLOP_EXEMPT' ? ['gallop'] : ['basic', 'normal', 'gallop'];
        for (const k of profiles) {
          const prof = mv?.[k];
          if (prof !== undefined) prof.zoneOfControlApplies = false;
        }
        break;
      }
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  r.version = ref.id;
  const rules = deepFreeze(r as unknown as Ruleset);
  return {
    ok: true,
    ruleset: { id: ref.id, hash: rulesetContentHash(rules), patches: clone(ref.patches), rules },
  };
}

/** One leaf difference between two rulesets (JSON path, e.g. `units.KING.hp`). */
export interface RulesetChange {
  readonly path: string;
  /** `undefined` = the path does not exist on that side. */
  readonly before: unknown;
  readonly after: unknown;
}

/**
 * Every leaf difference between two rulesets, excluding the `version` label
 * (Phase 1D.3b ruleset diff validation). Objects are compared key by key;
 * arrays and scalars are compared as whole values (canonical JSON). Sorted
 * by path.
 */
export function rulesetDiff(a: Ruleset, b: Ruleset): RulesetChange[] {
  const out: RulesetChange[] = [];
  const walk = (x: unknown, y: unknown, path: string) => {
    // Descend into objects; an object present on one side only is compared leaf by leaf
    // (so an added experimental block is reported as its leaf paths).
    const objOrAbsent = (v: unknown) => isRecord(v) || v === undefined;
    if (objOrAbsent(x) && objOrAbsent(y) && (isRecord(x) || isRecord(y))) {
      const kx = isRecord(x) ? Object.keys(x) : [];
      const ky = isRecord(y) ? Object.keys(y) : [];
      const get = (v: unknown, k: string) => (isRecord(v) ? v[k] : undefined);
      for (const k of [...new Set([...kx, ...ky])].sort()) {
        if (path === '' && k === 'version') continue;
        walk(get(x, k), get(y, k), path === '' ? k : `${path}.${k}`);
      }
      return;
    }
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push({ path, before: x, after: y });
  };
  walk(clone(a), clone(b), '');
  return out.sort((p, q) => (p.path < q.path ? -1 : p.path > q.path ? 1 : 0));
}

/** A declared ruleset comparison: the ONLY changes allowed between the two rulesets. */
export interface RulesetComparisonSpec {
  readonly baseline: string;
  readonly candidate: string;
  /** Allowed changed paths with their expected before / after values (whitelist). */
  readonly changes: readonly RulesetChange[];
}

const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);

/**
 * Verify that `candidate` differs from `baseline` EXACTLY by the declared
 * changes: every actual difference must be declared (path whitelisted, before
 * and after as expected) and every declared change must actually occur.
 * Returns the problems (empty = valid).
 */
export function validateRulesetComparison(
  spec: RulesetComparisonSpec,
  baseline: Ruleset,
  candidate: Ruleset,
): string[] {
  const issues: string[] = [];
  const actual = rulesetDiff(baseline, candidate);
  const declared = new Map(spec.changes.map((c) => [c.path, c]));
  const where = `${spec.baseline} → ${spec.candidate}`;
  for (const c of actual) {
    const d = declared.get(c.path);
    if (d === undefined)
      issues.push(
        `${where}: undeclared ruleset difference at ${c.path} (${JSON.stringify(c.before)} → ${JSON.stringify(c.after)})`,
      );
    else if (!same(d.before, c.before) || !same(d.after, c.after))
      issues.push(
        `${where}: ${c.path} is ${JSON.stringify(c.before)} → ${JSON.stringify(c.after)}, declared ${JSON.stringify(d.before)} → ${JSON.stringify(d.after)}`,
      );
  }
  const actualPaths = new Set(actual.map((c) => c.path));
  for (const d of spec.changes)
    if (!actualPaths.has(d.path)) issues.push(`${where}: declared change ${d.path} does not occur`);
  if (spec.changes.length === 0) issues.push(`${where}: a comparison must declare ≥ 1 change`);
  return issues;
}

/**
 * Phase 1D.3b.1 F03: the declared contract a FORMAL ruleset-sensitivity
 * comparison requires. The candidate must have exactly one comparison spec
 * whose baseline is `baselineId`, and the actual difference between the two
 * resolved rulesets must equal its declared changes (paths, before / after).
 * Returns the problems (empty = the comparison may yield formal results).
 * Configs without `rulesetComparisons` stay valid as configs (older pilots);
 * they simply cannot produce a formal ruleset comparison.
 */
export function rulesetContractIssues(
  comparisons: readonly RulesetComparisonSpec[] | undefined,
  baseline: ResolvedRuleset,
  candidate: ResolvedRuleset,
): string[] {
  const specs = (comparisons ?? []).filter((c) => c.candidate === candidate.id);
  if (specs.length === 0)
    return [`${candidate.id}: no rulesetComparisons entry declares its changes`];
  if (specs.length > 1) return [`${candidate.id}: more than one rulesetComparisons entry`];
  const spec = specs[0] as RulesetComparisonSpec;
  if (spec.baseline !== baseline.id)
    return [`${candidate.id}: declared against ${spec.baseline}, compared with ${baseline.id}`];
  return validateRulesetComparison(spec, baseline.rules, candidate.rules);
}

/**
 * Phase 1E: the GAME RULES of a ruleset, without its version label and with
 * the lone-king rule in one place (the formal `loneKing` and the 1D.3b
 * `experimental.loneKing` are the same rule). Two rulesets with equal
 * effective rules play identical games from identical inputs (tested for
 * v1.3 vs exp-lk-5).
 */
export function effectiveGameRules(rules: Ruleset): Record<string, unknown> {
  const r = clone(rules) as unknown as Record<string, unknown>;
  delete r['version'];
  const exp = r['experimental'] as { loneKing?: unknown } | undefined;
  if (exp?.loneKing !== undefined) {
    r['loneKing'] ??= exp.loneKing;
    delete exp.loneKing;
  }
  if (exp !== undefined && Object.keys(exp).length === 0) delete r['experimental'];
  return r;
}

/** Structural problems of a ruleset object (Phase 1E): a lone-king rule set twice. */
export function rulesetIssues(rules: Ruleset): string[] {
  return rules.loneKing !== undefined && rules.experimental?.loneKing !== undefined
    ? [`${rules.version}: lone-king rule set both formally and experimentally`]
    : [];
}

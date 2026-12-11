/**
 * Match settings (Phase 3A). Chosen before a match, validated once, frozen, and never changed
 * while the match runs. Turn time is HOST / SESSION policy: it is not part of the battle
 * ruleset, so adding it never changes a ruleset content hash or a replay (replays contain
 * the TIMEOUT system commands the host issued, not the policy that issued them).
 */
import { CALIBRATION_PROFILES } from '../../../game/ai/calibration-profiles';
import { createStrategyConfig, type StrategyConfig } from '../../../game/ai/ai-config';
import { getShippedRuleset } from '../../../game/config';
import type { Ruleset } from '../../../game/config/ruleset';
import type { Seat } from '../../../game/domain/unit';

export type MatchMode = 'PLAYER_VS_AI' | 'HOT_SEAT';
export const MATCH_MODES: readonly MatchMode[] = ['PLAYER_VS_AI', 'HOT_SEAT'];

/** Rulesets offered for local play: the playtest ruleset (default) and the formal v1.3. */
export const LOCAL_RULESET_IDS = ['v1.4-playtest', 'v1.3'] as const;
export type LocalRulesetId = (typeof LOCAL_RULESET_IDS)[number];
export const DEFAULT_LOCAL_RULESET_ID: LocalRulesetId = 'v1.4-playtest';

/** Turn time: an explicit union, never `0` for "no limit". */
export type TurnTimeLimit =
  { readonly kind: 'UNLIMITED' } | { readonly kind: 'SECONDS'; readonly seconds: TurnSeconds };
export const TURN_SECONDS_OPTIONS = [30, 45, 60, 90] as const;
export type TurnSeconds = (typeof TURN_SECONDS_OPTIONS)[number];
export const UNLIMITED: TurnTimeLimit = Object.freeze({ kind: 'UNLIMITED' });
export const DEFAULT_TURN_TIME: TurnTimeLimit = Object.freeze({ kind: 'SECONDS', seconds: 45 });
/** UI order: 不限時 / 30 / 45 (default) / 60 / 90. */
export const TURN_TIME_OPTIONS: readonly TurnTimeLimit[] = Object.freeze([
  UNLIMITED,
  ...TURN_SECONDS_OPTIONS.map((seconds) => Object.freeze({ kind: 'SECONDS' as const, seconds })),
]);

/** Deployment stays 60 s (= rules.deployment.durationSeconds of every shipped ruleset). */
export const DEPLOYMENT_SECONDS = 60;

export const AI_PROFILE_IDS = ['BASELINE_1D1B'] as const;
export type AiProfileId = (typeof AI_PROFILE_IDS)[number];

export interface AiSettings {
  /** The seat the AI plays. The other seat is the local human. */
  readonly seat: Seat;
  /** AI policy profile (Phase 1D.3a calibration profile id); default BASELINE_1D1B. */
  readonly profileId: AiProfileId;
}

export interface MatchSeeds {
  /** SECRET engine seed (uint32): stays inside the controller, never in a player view or UI store. */
  readonly match: number;
  /** Seed of the independent AI agent RNG (uint32). */
  readonly ai: number;
}

export interface MatchSettings {
  readonly mode: MatchMode;
  readonly rulesetId: LocalRulesetId;
  readonly turnTime: TurnTimeLimit;
  readonly deploymentSeconds: typeof DEPLOYMENT_SECONDS;
  /** Present exactly in PLAYER_VS_AI. */
  readonly ai: AiSettings | null;
  /** Fixed seeds for reproducible local / test matches; absent = drawn by the host. */
  readonly seeds?: MatchSeeds;
}

/** The part of the settings the UI may show (no seeds). */
export type PublicMatchSettings = Omit<MatchSettings, 'seeds'>;

export const DEFAULT_MATCH_SETTINGS: MatchSettings = Object.freeze({
  mode: 'PLAYER_VS_AI',
  rulesetId: DEFAULT_LOCAL_RULESET_ID,
  turnTime: DEFAULT_TURN_TIME,
  deploymentSeconds: DEPLOYMENT_SECONDS,
  ai: Object.freeze({ seat: 1, profileId: 'BASELINE_1D1B' }),
});

export type SettingsResult =
  | { readonly ok: true; readonly settings: MatchSettings }
  | { readonly ok: false; readonly issues: readonly string[] };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isUint32 = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const unknownKeys = (o: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(o).filter((k) => !allowed.includes(k));

function parseTurnTime(v: unknown, issues: string[]): TurnTimeLimit | null {
  if (v === undefined) return DEFAULT_TURN_TIME;
  if (!isObj(v)) {
    issues.push('turnTime must be { kind: "UNLIMITED" } or { kind: "SECONDS", seconds }');
    return null;
  }
  if (v['kind'] === 'UNLIMITED' && unknownKeys(v, ['kind']).length === 0) return UNLIMITED;
  if (v['kind'] === 'SECONDS' && unknownKeys(v, ['kind', 'seconds']).length === 0) {
    const s = v['seconds'];
    const hit = TURN_TIME_OPTIONS.find((o) => o.kind === 'SECONDS' && o.seconds === s);
    if (hit !== undefined) return hit;
    issues.push(`turnTime.seconds must be one of ${TURN_SECONDS_OPTIONS.join(' / ')}`);
    return null;
  }
  issues.push('turnTime must be { kind: "UNLIMITED" } or { kind: "SECONDS", seconds }');
  return null;
}

/**
 * Validate (and default) untrusted settings input into frozen MatchSettings. Unknown keys,
 * unknown rulesets, a 0 / negative / free-form turn time, an AI in hot-seat or no AI in
 * PLAYER_VS_AI are refused — never silently corrected.
 */
export function parseMatchSettings(input: unknown): SettingsResult {
  const issues: string[] = [];
  if (!isObj(input)) return { ok: false, issues: ['settings must be an object'] };
  const extra = unknownKeys(input, [
    'mode',
    'rulesetId',
    'turnTime',
    'deploymentSeconds',
    'ai',
    'seeds',
  ]);
  if (extra.length > 0) issues.push(`unknown settings keys: ${extra.join(', ')}`);

  const mode = input['mode'] ?? DEFAULT_MATCH_SETTINGS.mode;
  if (!MATCH_MODES.includes(mode as MatchMode))
    issues.push(`mode must be ${MATCH_MODES.join(' | ')}`);

  const rulesetId = input['rulesetId'] ?? DEFAULT_LOCAL_RULESET_ID;
  if (!LOCAL_RULESET_IDS.includes(rulesetId as LocalRulesetId))
    issues.push(`rulesetId must be ${LOCAL_RULESET_IDS.join(' | ')}`);

  const turnTime = parseTurnTime(input['turnTime'], issues);

  const dep = input['deploymentSeconds'] ?? DEPLOYMENT_SECONDS;
  if (dep !== DEPLOYMENT_SECONDS)
    issues.push(`deploymentSeconds is fixed at ${DEPLOYMENT_SECONDS}`);

  let ai: AiSettings | null = null;
  const aiIn =
    input['ai'] === undefined && mode === 'PLAYER_VS_AI' ? DEFAULT_MATCH_SETTINGS.ai : input['ai'];
  if (mode === 'PLAYER_VS_AI') {
    if (!isObj(aiIn) || unknownKeys(aiIn, ['seat', 'profileId']).length > 0) {
      issues.push('ai must be { seat, profileId } in PLAYER_VS_AI');
    } else {
      const seat = aiIn['seat'] ?? 1;
      const profileId = aiIn['profileId'] ?? 'BASELINE_1D1B';
      if (seat !== 0 && seat !== 1) issues.push('ai.seat must be 0 or 1');
      if (!AI_PROFILE_IDS.includes(profileId as AiProfileId))
        issues.push(`ai.profileId must be ${AI_PROFILE_IDS.join(' | ')}`);
      if (issues.length === 0)
        ai = Object.freeze({ seat: seat as Seat, profileId: profileId as AiProfileId });
    }
  } else if (input['ai'] !== undefined && input['ai'] !== null) {
    issues.push('ai must be absent in HOT_SEAT');
  }

  let seeds: MatchSeeds | undefined;
  const s = input['seeds'];
  if (s !== undefined) {
    if (
      !isObj(s) ||
      unknownKeys(s, ['match', 'ai']).length > 0 ||
      !isUint32(s['match']) ||
      !isUint32(s['ai'])
    )
      issues.push('seeds must be { match: uint32, ai: uint32 }');
    else seeds = Object.freeze({ match: s['match'], ai: s['ai'] });
  }

  if (issues.length > 0 || turnTime === null) return { ok: false, issues };
  const settings: MatchSettings = Object.freeze({
    mode: mode as MatchMode,
    rulesetId: rulesetId as LocalRulesetId,
    turnTime,
    deploymentSeconds: DEPLOYMENT_SECONDS,
    ai,
    ...(seeds === undefined ? {} : { seeds }),
  });
  return { ok: true, settings };
}

/** The shipped ruleset object of a local ruleset id (every module of a match uses this object). */
export function rulesetOf(id: LocalRulesetId): Ruleset {
  const r = getShippedRuleset(id);
  if (r === null) throw new Error(`ruleset ${id} is not shipped`);
  return r;
}

/** Validated StrategyConfig of an AI profile (BASELINE_1D1B = AI policy 1D.1b BALANCED). */
export function strategyConfigOf(profileId: AiProfileId): StrategyConfig {
  const r = createStrategyConfig(CALIBRATION_PROFILES[profileId]);
  if (!r.ok) throw new Error(r.issues.join('; '));
  return r.config;
}

export const turnSecondsOf = (t: TurnTimeLimit): number | null =>
  t.kind === 'UNLIMITED' ? null : t.seconds;

export const publicSettings = (s: MatchSettings): PublicMatchSettings => ({
  mode: s.mode,
  rulesetId: s.rulesetId,
  turnTime: s.turnTime,
  deploymentSeconds: s.deploymentSeconds,
  ai: s.ai,
});

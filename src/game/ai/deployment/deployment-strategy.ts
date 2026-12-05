import { chebyshevDistance } from '../../board/distance';
import type { Ruleset } from '../../config/ruleset';
import type { MatchAction } from '../../domain/action';
import { positionKey, type Position } from '../../domain/position';
import type { Seat, UnitType } from '../../domain/unit';
import { placementsForComposition } from '../../deployment/auto-complete';
import {
  FORMATION_PRESET_IDS,
  presetIssues,
  presetPlacements,
  type FormationPresetId,
} from '../../deployment/presets';
import type { DeploymentView } from '../../view/player-view';
import { agentRandomIndex, type AgentRandomState } from '../agent-random';
import type { StrategyConfig, StrategyId } from '../ai-config';
import { exactActionKey } from '../canonical-action';

/**
 * Secret deployment policy (Phase 1D.1, AI_STRATEGY_SPEC.md §6).
 *
 * Uses only the OWN deployment view and the public ruleset (the view has no
 * enemy units; the enemy's lock flag is ignored). Stateless and FINITE: the
 * target formation is recomputed from (config, ruleset, own units), and every
 * step moves strictly towards it —
 *   FIXED_PRESET      : APPLY preset (1) → LOCK (1)
 *   FIXED_COMPOSITION : [CLEAR once if the board holds a unit outside the
 *                       target] → PLACE each missing unit in creation order → LOCK
 *   STRATEGY_DEFAULT  : APPLY the strategy's preset (≤ 1 AI draw to choose) → LOCK;
 *                       no legal preset (experimental ruleset) → AUTO_COMPLETE → LOCK
 * A CLEAR is only issued when the board is not a subset of the target, and
 * after it the board is empty (a subset), so apply → clear → apply loops are
 * impossible. Host-specified formations (FIXED_*) always win.
 */
export type DeploymentDecision =
  | {
      readonly ok: true;
      readonly action: MatchAction;
      readonly next: AgentRandomState;
      readonly reason: string;
    }
  | {
      readonly ok: false;
      readonly reason: 'INVALID_CONFIG' | 'NO_LEGAL_ACTION' | 'DEPLOYMENT_TARGET_UNREACHABLE';
      readonly next: AgentRandomState;
    };

interface Slot {
  readonly type: UnitType;
  readonly position: Position;
}

const slotKey = (s: Slot) => `${s.type}@${positionKey(s.position)}`;

/** Default formation candidates of each strategy style (NOT game restrictions). */
const STYLE_PRESETS: Readonly<Record<StrategyId, readonly FormationPresetId[]>> = {
  RANDOM: FORMATION_PRESET_IDS,
  AGGRESSIVE: ['BALANCED', 'CAVALRY_RUSH'],
  DEFENSIVE: ['DEFENSIVE'],
  CAVALRY_RUSH: ['CAVALRY_RUSH'],
  BALANCED: ['BALANCED'],
  TACTICAL: FORMATION_PRESET_IDS,
};

/** TACTICAL's static formation score: points used, type diversity, king guards (public data only). */
function formationScore(rules: Ruleset, slots: readonly Slot[]): number {
  const king = slots.find((s) => s.type === 'KING');
  const cost = slots.reduce((s, u) => s + rules.units[u.type].cost, 0);
  const types = new Set(slots.filter((s) => s.type !== 'KING').map((s) => s.type)).size;
  const guards =
    king === undefined
      ? 0
      : slots.filter((s) => s !== king && chebyshevDistance(s.position, king.position) === 1)
          .length;
  return cost + 1.5 * types + Math.min(3, guards);
}

export function decideDeployment(
  view: DeploymentView,
  legal: readonly MatchAction[],
  rules: Ruleset,
  config: StrategyConfig,
  rs: AgentRandomState,
): DeploymentDecision {
  const own = view.own;
  if (own === null || own.locked || legal.length === 0) {
    return { ok: false, reason: 'NO_LEGAL_ACTION', next: rs };
  }
  const seat: Seat = own.seat;
  const legalKeys = new Set(legal.map(exactActionKey));
  const isLegal = (a: MatchAction) => legalKeys.has(exactActionKey(a));
  const current = own.units.map((u) => ({ type: u.type, position: u.position }));
  const same = (target: readonly Slot[]) =>
    target.length === current.length &&
    [...target.map(slotKey)].sort().join('|') === [...current.map(slotKey)].sort().join('|');
  const done = (action: MatchAction, reason: string, next = rs): DeploymentDecision =>
    isLegal(action)
      ? { ok: true, action, next, reason }
      : fallback(legal, isLegal, seat, next, `${reason} (not legal: fallback)`);
  // FIXED_* are STRICT experiment contracts (1D.1a F02): the exact step or an
  // explicit failure — never a fallback lock / auto-complete / other preset.
  const strict = (action: MatchAction, reason: string): DeploymentDecision =>
    isLegal(action)
      ? { ok: true, action, next: rs, reason }
      : { ok: false, reason: 'DEPLOYMENT_TARGET_UNREACHABLE', next: rs };

  const policy = config.deployment;
  if (policy.mode === 'FIXED_PRESET') {
    if (presetIssues(rules, seat, policy.presetId).length > 0) {
      return { ok: false, reason: 'INVALID_CONFIG', next: rs };
    }
    // Lock ONLY when the board is exactly the preset (types and cells).
    if (same(presetPlacements(rules, seat, policy.presetId))) {
      return strict({ type: 'LOCK_DEPLOYMENT', seat }, 'FIXED_PRESET complete: lock');
    }
    return strict(
      { type: 'APPLY_FORMATION_PRESET', seat, presetId: policy.presetId },
      `FIXED_PRESET ${policy.presetId}`,
    );
  }
  if (policy.mode === 'FIXED_COMPOSITION') {
    const plan = placementsForComposition(rules, seat, policy.composition);
    if (!plan.ok) return { ok: false, reason: 'INVALID_CONFIG', next: rs };
    const target = plan.added;
    if (same(target)) {
      return strict({ type: 'LOCK_DEPLOYMENT', seat }, 'FIXED_COMPOSITION complete: lock');
    }
    const targetKeys = new Set(target.map(slotKey));
    if (!current.every((s) => targetKeys.has(slotKey(s)))) {
      return strict(
        { type: 'CLEAR_DEPLOYMENT', seat },
        'FIXED_COMPOSITION: board differs, clear once',
      );
    }
    const have = new Set(current.map(slotKey));
    const missing = target.find((s) => !have.has(slotKey(s)));
    if (missing === undefined)
      return { ok: false, reason: 'DEPLOYMENT_TARGET_UNREACHABLE', next: rs };
    return strict(
      { type: 'PLACE_UNIT', seat, unitType: missing.type, position: { ...missing.position } },
      `FIXED_COMPOSITION: place ${missing.type}`,
    );
  }

  // STRATEGY_DEFAULT: the style's presets that are legal under THIS ruleset.
  const options = STYLE_PRESETS[config.strategyId].filter((id) =>
    isLegal({ type: 'APPLY_FORMATION_PRESET', seat, presetId: id }),
  );
  if (options.some((id) => same(presetPlacements(rules, seat, id)))) {
    return done({ type: 'LOCK_DEPLOYMENT', seat }, 'style preset complete: lock');
  }
  if (options.length === 0) {
    // Experimental ruleset made the style presets illegal: explicit fallback.
    if (current.length > 0 && isLegal({ type: 'LOCK_DEPLOYMENT', seat })) {
      return done(
        { type: 'LOCK_DEPLOYMENT', seat },
        'no legal style preset: lock auto-completed army',
      );
    }
    return done({ type: 'AUTO_COMPLETE_DEPLOYMENT', seat }, 'no legal style preset: auto-complete');
  }
  let chosen: FormationPresetId;
  let next = rs;
  if (config.strategyId === 'TACTICAL') {
    chosen = options.reduce((best, id) =>
      formationScore(rules, presetPlacements(rules, seat, id)) >
      formationScore(rules, presetPlacements(rules, seat, best))
        ? id
        : best,
    );
  } else if (options.length === 1) {
    chosen = options[0] as FormationPresetId;
  } else {
    const r = agentRandomIndex(rs, options.length);
    chosen = options[r.index] as FormationPresetId;
    next = r.next;
  }
  return done(
    { type: 'APPLY_FORMATION_PRESET', seat, presetId: chosen },
    `style preset ${chosen}`,
    next,
  );
}

function fallback(
  legal: readonly MatchAction[],
  isLegal: (a: MatchAction) => boolean,
  seat: Seat,
  rs: AgentRandomState,
  reason: string,
): DeploymentDecision {
  for (const a of [
    { type: 'LOCK_DEPLOYMENT', seat },
    { type: 'AUTO_COMPLETE_DEPLOYMENT', seat },
  ] as const) {
    if (isLegal(a)) return { ok: true, action: a, next: rs, reason };
  }
  const first = legal[0];
  return first === undefined
    ? { ok: false, reason: 'NO_LEGAL_ACTION', next: rs }
    : { ok: true, action: first, next: rs, reason };
}

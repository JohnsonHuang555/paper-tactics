import type { Ruleset } from '../config/ruleset';
import type { Position } from '../domain/position';
import type { Seat, UnitType } from '../domain/unit';
import { hypotheticalUnits, validateCompleteDeployment } from './army';
import { toWorld, type RelativeCell } from './geometry';

/**
 * The four confirmed formation presets (GDD §6), as FIXED placement tables in
 * player-relative coordinates (ry 0 = back / king row, ry 1 = front row;
 * x is not mirrored). Seat 1 uses the same table mirrored in y only.
 *
 * BALANCED is the exact layout of GAME_RULES §8.3 step 6 (also used when an
 * empty deployment times out). The other three tables are defined here and in
 * DEPLOYMENT_ENGINE_IMPLEMENTATION.md §5 (and mirrored in the Python reference
 * `scripts/analysis/auto_deploy.py` PRESETS) so the same preset always gives
 * the same board:
 *   king back-row centre; infantry front / next to the king; archers back row
 *   with both colours where there is more than one; cavalry on the flanks.
 * Order inside a table is the unit creation order (ids are issued in it).
 */
export const FORMATION_PRESET_IDS = [
  'BALANCED',
  'DEFENSIVE',
  'CAVALRY_RUSH',
  'ARCHER_PRESSURE',
] as const;
export type FormationPresetId = (typeof FORMATION_PRESET_IDS)[number];

type Entry = readonly [UnitType, number, 0 | 1];

export const FORMATION_PRESETS: Readonly<Record<FormationPresetId, readonly Entry[]>> =
  Object.freeze({
    // 均衡陣 2/2/2 — 20 pts (GAME_RULES §8.3 step 6)
    BALANCED: [
      ['KING', 3, 0],
      ['INFANTRY', 2, 1],
      ['INFANTRY', 4, 1],
      ['ARCHER', 2, 0],
      ['ARCHER', 5, 0],
      ['CAVALRY', 0, 1],
      ['CAVALRY', 6, 1],
    ],
    // 鐵壁陣 4/1/1 — 19 pts: infantry wall in front of the king
    DEFENSIVE: [
      ['KING', 3, 0],
      ['INFANTRY', 2, 1],
      ['INFANTRY', 3, 1],
      ['INFANTRY', 4, 1],
      ['INFANTRY', 1, 1],
      ['ARCHER', 4, 0],
      ['CAVALRY', 6, 1],
    ],
    // 突擊陣 0/1/4 — 19 pts: four cavalry on both flanks
    CAVALRY_RUSH: [
      ['KING', 3, 0],
      ['ARCHER', 4, 0],
      ['CAVALRY', 0, 1],
      ['CAVALRY', 6, 1],
      ['CAVALRY', 1, 1],
      ['CAVALRY', 5, 1],
    ],
    // 箭雨陣 2/4/0 — 18 pts: four archers in the back row (2 even + 2 odd squares)
    ARCHER_PRESSURE: [
      ['KING', 3, 0],
      ['INFANTRY', 2, 1],
      ['INFANTRY', 4, 1],
      ['ARCHER', 1, 0],
      ['ARCHER', 2, 0],
      ['ARCHER', 4, 0],
      ['ARCHER', 5, 0],
    ],
  });

export function isFormationPresetId(v: unknown): v is FormationPresetId {
  return typeof v === 'string' && (FORMATION_PRESET_IDS as readonly string[]).includes(v);
}

/** Preset layout for a seat in world coordinates, in creation order. */
export function presetPlacements(
  rules: Ruleset,
  seat: Seat,
  presetId: FormationPresetId,
): { readonly type: UnitType; readonly position: Position }[] {
  return FORMATION_PRESETS[presetId].map(([type, rx, ry]) => {
    const cell: RelativeCell = { rx, ry };
    return { type, position: toWorld(rules, seat, cell) };
  });
}

/**
 * Phase 1D.1 P2-01: issues of a preset under THIS ruleset (empty = legal).
 * The tables are fixed; an experimental ruleset (other costs / limits / board)
 * can make a table illegal, and then the preset is simply not available.
 * Pure; issues no unit id.
 */
export function presetIssues(rules: Ruleset, seat: Seat, presetId: FormationPresetId): string[] {
  return validateCompleteDeployment(
    hypotheticalUnits(rules, seat, presetPlacements(rules, seat, presetId)),
    rules,
    seat,
  );
}

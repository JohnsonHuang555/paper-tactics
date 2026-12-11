import { deepFreeze, type Ruleset } from './ruleset';
import { V1_3 } from './v1.3';

const cavalry = V1_3.units.CAVALRY;

/**
 * Ruleset v1.4-playtest — HUMAN PLAYTEST ruleset (Phase 3A, DECISION_LOG T-3A-1).
 *
 * v1.3 with exactly ONE battle-rule change: the cavalry BASIC_MOVE profile is a straight
 * orthogonal line of 1–2 cells (`CAVALRY_LINE_2`) instead of 1. Everything the profile
 * implies is unchanged and comes from the shared movement code: 1 AP, one move per turn,
 * no turning / diagonal / jumping, cannot pass any unit, enemy infantry zone of control
 * still stops the cavalry on the first ZoC cell. Card profiles (normal 1–3 for MOBILIZE /
 * MARCH-like moves, GALLOP 1–4, CAVALRY_CHARGE), HP, damage, cost, every other unit and
 * card, and the lone-king countdown (5 own turns) are v1.3 values.
 *
 * NOT balance-validated: no formal experiment has been run on it. v1.3 itself is
 * unchanged and remains the formal ruleset (`DEFAULT_RULESET`); local play merely
 * DEFAULTS to this playtest ruleset (src/features/match/runtime/match-settings.ts).
 */
export const V1_4_PLAYTEST: Ruleset = deepFreeze<Ruleset>({
  ...V1_3,
  version: 'v1.4-playtest',
  units: {
    ...V1_3.units,
    CAVALRY: {
      ...cavalry,
      movement: {
        ...cavalry.movement,
        basic: { ...cavalry.movement.basic, id: 'CAVALRY_LINE_2', maxDistance: 2 },
      },
    },
  },
});

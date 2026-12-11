/**
 * PROTOTYPE-ONLY playtest ruleset (Gameplay UX Refinement V2 §7).
 *
 * v1.4-playtest = v1.3 + cavalry BASIC move: orthogonal straight line 1–2 (was 1).
 * Everything else is v1.3 unchanged (Normal Move 1–3, GALLOP 1–4, CAVALRY_CHARGE uses
 * Normal Move 1–3; no turning, no jumping, no passing units, zone of control stops the
 * move on the first ZoC cell entered; one move per unit per turn; basic move 1 AP).
 *
 * The engine is data-driven (MovementProfile), so this needs NO engine code. It lives in
 * the design prototype on purpose: it is a human-playtest rule, not balance-validated,
 * and must be synced to src/game/config (new file, v1.3 kept) with the regression tests
 * listed in ANIMATION/UI docs before any product use. v1.3 is never modified.
 */
import { V1_3, type Ruleset } from '../../../src/game';
import { deepFreeze } from '../../../src/game/config/ruleset';

const cav = V1_3.units.CAVALRY;

export const V1_4_PLAYTEST: Ruleset = deepFreeze<Ruleset>({
  ...V1_3,
  version: 'v1.4-playtest',
  units: {
    ...V1_3.units,
    CAVALRY: {
      ...cav,
      movement: {
        ...cav.movement,
        basic: { ...cav.movement.basic, id: 'CAVALRY_LINE_2', maxDistance: 2 },
      },
    },
  },
});

export const PROTO_RULESETS = {
  'v1.4-playtest': V1_4_PLAYTEST,
  'v1.3': V1_3,
} as const satisfies Record<string, Ruleset>;
export type ProtoRulesetId = keyof typeof PROTO_RULESETS;
export const DEFAULT_PROTO_RULESET: ProtoRulesetId = 'v1.4-playtest';

/** Match-level turn time (NOT part of the ruleset; GAME_RULES' 30 s is the v1.3 default). */
export const TURN_TIME_OPTIONS = [null, 30, 45, 60, 90] as const;
export type TurnTime = (typeof TURN_TIME_OPTIONS)[number];
export const DEFAULT_TURN_TIME: TurnTime = 45;

/**
 * Prototype ruleset choices (Gameplay UX Refinement V2 §7).
 *
 * Phase 3A: v1.4-playtest now lives in the ENGINE (src/game/config/v1.4-playtest.ts, with
 * regression tests); the prototype re-exports that object so both always play the same
 * rules. v1.3 is unchanged. v1.4-playtest is a human-playtest ruleset, not balance-validated.
 */
import { V1_3, V1_4_PLAYTEST, type Ruleset } from '../../../src/game';

export { V1_4_PLAYTEST };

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

import { deepFreeze, type Ruleset } from './ruleset';
import { V1_2_BASELINE } from './v1.2-baseline';

/**
 * Ruleset v1.3 — the formal ruleset from Phase 1E (DECISION_LOG T-1E-1, GAME_RULES §7.6).
 * v1.2-baseline + the lone-king countdown validated as A3 (`exp-lk-5`) in Phase 1D.3b:
 * a seat that loses its last non-king unit in battle keeps 5 of its own complete turns.
 * Every other value is identical to v1.2-baseline (tested); v1.2-baseline itself is
 * unchanged and stays available for history, replays and experiments.
 */
export const V1_3: Ruleset = deepFreeze<Ruleset>({
  ...V1_2_BASELINE,
  version: 'v1.3',
  loneKing: { mode: 'COUNTDOWN', ownTurns: 5 },
});

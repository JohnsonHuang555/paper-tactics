/**
 * Phase 1D.3a AI calibration profiles (AI_CALIBRATION_PLAN.md). Each profile is
 * a complete StrategyConfig input (createStrategyConfig) — experiment configs
 * use exactly these overrides (tested). None of them replaces a default: the
 * default BALANCED strategy is still BASELINE_1D1B.
 *
 * Every weight below is a PROVISIONAL AI TECHNICAL PARAMETER, chosen BEFORE
 * the tuning run from the scale of the existing evaluation terms (board totals
 * ≈ 10–20, single-step differences ≈ 0.05–0.5; king / base lethal penalties
 * 60–150 stay dominant, so no candidate can trade a king or the base for
 * contact) and from the 1D.3a baseline evidence (AI_CALIBRATION_REPORT.md §2):
 *   - legal attacks exist in only ~26 % of BALANCED own turns, and when they
 *     do the AI attacks (≥ 94 %): the gap is CONTACT creation;
 *   - 31 % of BALANCED moves return a unit to the cell it just left; such a
 *     move beats END_TURN by a median of exactly 0.15 = apEfficiency × 1 AP,
 *     i.e. the forfeited-AP penalty, not position value, selects it;
 *   - attackPressure counts our offence ×0.5 but the enemy's ×1, so stepping
 *     into mutual range is valued as a net loss.
 */
export const CALIBRATION_PROFILES = {
  /** AI policy 1D.1b BALANCED, unchanged (TURN_END_1D1A defaults). */
  BASELINE_1D1B: { strategyId: 'BALANCED' },
  /** A — contact-oriented: stronger approach gradient, offence counted closer to defence, base pressure. */
  CANDIDATE_A: {
    strategyId: 'BALANCED',
    evaluationModel: 'TURN_END_1D3A',
    weights: { engagement: 1.5, offenseEmphasis: 1, enemyBasePressure: 1 },
  },
  /** B — coordinated pressure: focus fire and king pressure on top of a milder A. */
  CANDIDATE_B: {
    strategyId: 'BALANCED',
    evaluationModel: 'TURN_END_1D3A',
    weights: { engagement: 1, offenseEmphasis: 1, focusFire: 0.5, enemyKingPressure: 1.1 },
  },
  /**
   * C — stagnation-aware A: bounded engagement urgency as the no-progress counter
   * grows (off when behind), stronger progress urgency, and a SMALLER forfeited-AP
   * penalty (0.15 → 0.05) so a move needs real position value to beat END_TURN.
   */
  CANDIDATE_C: {
    strategyId: 'BALANCED',
    evaluationModel: 'TURN_END_1D3A',
    weights: {
      engagement: 1.5,
      offenseEmphasis: 1,
      enemyBasePressure: 1,
      stagnationEngagement: 2,
      progressUrgency: 1.5,
      apEfficiency: 0.05,
    },
  },
  /**
   * Archer pressure (ARCHER_PRESSURE_PROFILE.md): BALANCED + the archer term,
   * a moderate offence emphasis and a preference for keeping / using the archer
   * cards. Without archers the archer term is 0 (fallback = these base weights).
   */
  ARCHER_PRESSURE: {
    strategyId: 'BALANCED',
    evaluationModel: 'TURN_END_1D3A',
    weights: { archerPressure: 1, offenseEmphasis: 0.5 },
    cardPreference: { ARROW_VOLLEY: 1.6, REPOSITION: 1.4 },
  },
} as const;

export type CalibrationProfileId = keyof typeof CALIBRATION_PROFILES;

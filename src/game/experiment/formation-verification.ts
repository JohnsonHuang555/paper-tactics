import type { Ruleset } from '../config/ruleset';
import { positionKey } from '../domain/position';
import type { Seat, Unit, UnitType } from '../domain/unit';
import type { DeploymentPolicy } from '../ai/ai-config';
import { compositionOf } from '../deployment/army';
import { placementsForComposition } from '../deployment/auto-complete';
import { presetIssues, presetPlacements } from '../deployment/presets';

/**
 * TRUSTED-HOST experiment integrity check (Phase 1D.1a §16; reused by the
 * Phase 1D.2 simulator). Compares the REVEALED army of a seat with the army a
 * host-specified FIXED_* deployment policy requires: composition, exact
 * placement (type per cell) and army cost. STRATEGY_DEFAULT has no
 * expectation (nothing to verify). A mismatch makes the match an
 * EXPERIMENT_CONFIGURATION_MISMATCH: never a WIN / LOSS / DRAW sample.
 */
export interface FormationSummary {
  readonly composition: Readonly<Record<'INFANTRY' | 'ARCHER' | 'CAVALRY', number>>;
  readonly kings: number;
  readonly cost: number;
  /** Sorted `TYPE@x,y` slots. */
  readonly placement: readonly string[];
}

export interface FormationCheck {
  readonly seat: Seat;
  readonly verified: boolean;
  readonly expected: FormationSummary | null;
  readonly actual: FormationSummary;
  readonly issues: readonly string[];
}

function summarize(
  rules: Ruleset,
  slots: readonly { readonly type: UnitType; readonly position: { x: number; y: number } }[],
): FormationSummary {
  const nonKing = slots.filter((s) => s.type !== 'KING') as { type: Exclude<UnitType, 'KING'> }[];
  return {
    composition: compositionOf(nonKing as unknown as Unit[]),
    kings: slots.filter((s) => s.type === 'KING').length,
    cost: slots.reduce((s, u) => s + rules.units[u.type].cost, 0),
    placement: slots.map((s) => `${s.type}@${positionKey(s.position)}`).sort(),
  };
}

/** The exact army a FIXED_* policy requires for `seat`, or null (STRATEGY_DEFAULT / illegal). */
export function expectedFormation(
  rules: Ruleset,
  seat: Seat,
  policy: DeploymentPolicy,
): FormationSummary | null {
  if (policy.mode === 'FIXED_PRESET') {
    if (presetIssues(rules, seat, policy.presetId).length > 0) return null;
    return summarize(rules, presetPlacements(rules, seat, policy.presetId));
  }
  if (policy.mode === 'FIXED_COMPOSITION') {
    const plan = placementsForComposition(rules, seat, policy.composition);
    return plan.ok ? summarize(rules, plan.added) : null;
  }
  return null;
}

export function verifyFormation(
  rules: Ruleset,
  seat: Seat,
  policy: DeploymentPolicy,
  revealedUnits: readonly Unit[],
): FormationCheck {
  const own = revealedUnits.filter((u) => u.owner === seat);
  const actual = summarize(rules, own);
  if (policy.mode === 'STRATEGY_DEFAULT') {
    return { seat, verified: true, expected: null, actual, issues: [] };
  }
  const expected = expectedFormation(rules, seat, policy);
  if (expected === null) {
    return {
      seat,
      verified: false,
      expected,
      actual,
      issues: ['the fixed formation is not legal under this ruleset'],
    };
  }
  const issues: string[] = [];
  if (JSON.stringify(expected.composition) !== JSON.stringify(actual.composition)) {
    issues.push('composition differs');
  }
  if (expected.kings !== actual.kings) issues.push('king count differs');
  if (expected.cost !== actual.cost) issues.push('army cost differs');
  if (expected.placement.join('|') !== actual.placement.join('|')) issues.push('placement differs');
  return { seat, verified: issues.length === 0, expected, actual, issues };
}

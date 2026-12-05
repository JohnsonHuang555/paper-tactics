/**
 * TEST-ONLY experimental rulesets (Phase 1D.1). They NEVER replace the formal
 * v1.2-baseline; they exist to prove the deployment queries and the AI adapt
 * to other costs / limits.
 */
import { deepFreeze, type Ruleset } from '../../../src/game/config/ruleset';
import { V1_2_BASELINE } from '../../../src/game/config/v1.2-baseline';

const withUnits = (version: string, patch: (u: Ruleset['units']) => Ruleset['units']): Ruleset =>
  deepFreeze({
    ...JSON.parse(JSON.stringify(V1_2_BASELINE)),
    version,
    units: patch(JSON.parse(JSON.stringify(V1_2_BASELINE.units)) as Ruleset['units']),
  } as Ruleset);

/** 騎兵 4 → 5: 均衡陣 = 22 > 20 (illegal), 突擊陣 = 23 (illegal). */
export const CAVALRY_COST_5 = withUnits('exp-cavalry-cost-5', (u) => ({
  ...u,
  CAVALRY: { ...u.CAVALRY, cost: 5 },
}));

/** 弓兵上限 4 → 2: 箭雨陣 (4 archers) illegal. */
export const ARCHER_MAX_2 = withUnits('exp-archer-max-2', (u) => ({
  ...u,
  ARCHER: { ...u.ARCHER, maxCount: 2 },
}));

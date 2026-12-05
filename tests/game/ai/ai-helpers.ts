/** Phase 1D.1 AI test helpers (TEST-ONLY). */
import { createAgentContext, type MatchState } from '../../../src/game';
import { createAgentRandomState, type AgentRandomState } from '../../../src/game/ai/agent-random';
import {
  createStrategyConfig,
  type StrategyConfig,
  type StrategyId,
} from '../../../src/game/ai/ai-config';
import { exactActionKey } from '../../../src/game/ai/canonical-action';
import { chooseAgentAction, type AgentDecisionResult } from '../../../src/game/ai/strategy';
import type { Ruleset } from '../../../src/game/config/ruleset';
import {
  createBattleState,
  type BattleSpec,
  type UnitSpec,
} from '../../../src/game/testing/fixtures';
import { RULES } from '../helpers';
import { wrapBattle } from './fixtures';

export const STRATEGIES: readonly StrategyId[] = [
  'RANDOM',
  'AGGRESSIVE',
  'DEFENSIVE',
  'CAVALRY_RUSH',
  'BALANCED',
  'TACTICAL',
];
export const SMART: readonly StrategyId[] = STRATEGIES.filter((s) => s !== 'RANDOM');

export function config(
  strategyId: StrategyId,
  extra: Record<string, unknown> = {},
): StrategyConfig {
  const r = createStrategyConfig({ strategyId, diagnostics: 'DETAILED', ...extra });
  if (!r.ok) throw new Error(r.issues.join('; '));
  return r.config;
}

export function decide(
  state: MatchState,
  seat: 0 | 1,
  strategy: StrategyId | StrategyConfig,
  agentSeed = 1,
  rules: Ruleset = RULES,
  randomState?: AgentRandomState,
): AgentDecisionResult & { readonly legalKeys: readonly string[] } {
  const c = createAgentContext(state, rules, seat);
  if (!c.ok) throw new Error(c.error.code);
  const cfg = typeof strategy === 'string' ? config(strategy) : strategy;
  const r = chooseAgentAction({
    context: c.context,
    rules,
    randomState: randomState ?? createAgentRandomState(agentSeed, seat),
    config: cfg,
  });
  return { ...r, legalKeys: c.context.legalActions.map(exactActionKey) };
}

export const K0: UnitSpec = { id: 'K0', owner: 0, type: 'KING', x: 3, y: 0 };
export const K1: UnitSpec = { id: 'K1', owner: 1, type: 'KING', x: 3, y: 6 };
export const BASES = [
  { x: 3, y: 0 },
  { x: 3, y: 6 },
] as const;

/** A valid BATTLE match state from a hand-built board (bases default to the kings' rows). */
export function board(spec: Partial<BattleSpec> & { units: readonly UnitSpec[] }) {
  return wrapBattle(createBattleState({ bases: [BASES[0], BASES[1]], hands: [[], []], ...spec }));
}

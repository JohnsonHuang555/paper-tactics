import type { MatchAction } from '../domain/action';
import type { CardInstance } from '../domain/card';
import { agentRandomIndex, type AgentRandomState } from './agent-random';

/**
 * Action policy shared by every strategy (Phase 1D.1, AI_STRATEGY_SPEC.md §5).
 *
 * - SURRENDER stays a legal PLAYER action in the engine; the AI POLICY drops it
 *   unless `allowSurrender` is set (only for dedicated surrender tests, never
 *   in balance samples).
 * - Nothing here can create an action: every returned action is an element of
 *   the context's legal list (system commands are never in that list).
 */
export function policyCandidates(
  legal: readonly MatchAction[],
  allowSurrender: boolean,
): MatchAction[] {
  return legal.filter((a) => allowSurrender || a.type !== 'SURRENDER');
}

/** Fixed family order (RNG draws depend on it; never on object / Set iteration order). */
export const ACTION_FAMILIES = [
  'BASIC_MOVE',
  'BASIC_ATTACK',
  'PLAY_CARD',
  'TACTICAL_CONVERSION',
  'END_TURN',
  'SELECT_DISCARDS',
  'SURRENDER',
] as const;

export interface RandomPick {
  readonly action: MatchAction;
  readonly next: AgentRandomState;
  /** Number of AI random draws consumed (diagnostics / RNG-order tests). */
  readonly draws: number;
}

/**
 * RANDOM strategy sampling over BATTLE candidates.
 *
 * HIERARCHICAL (default): 1) action family uniformly among the families
 * present (fixed order above); 2) for PLAY_CARD a card INSTANCE uniformly among
 * instances with a legal play (hand order); 3) a mode uniformly among that
 * instance's legal modes; 4) a concrete declaration uniformly. Other families:
 * one uniform draw among its concrete actions. So a multi-move card with
 * hundreds of declarations is not hundreds of times likelier than END_TURN.
 * END_TURN policy: it is one family, so with F families present it is chosen
 * with probability 1/F per decision (turns still end: AP is finite).
 *
 * UNIFORM_ACTIONS (research control only): one uniform draw over all candidates.
 */
export function randomPick(
  candidates: readonly MatchAction[],
  hand: readonly CardInstance[],
  rs: AgentRandomState,
  sampling: 'HIERARCHICAL' | 'UNIFORM_ACTIONS',
): RandomPick | null {
  if (candidates.length === 0) return null;
  if (sampling === 'UNIFORM_ACTIONS') {
    const r = agentRandomIndex(rs, candidates.length);
    return { action: candidates[r.index] as MatchAction, next: r.next, draws: 1 };
  }
  let state = rs;
  let draws = 0;
  const pick = <T>(items: readonly T[]): T => {
    const r = agentRandomIndex(state, items.length);
    state = r.next;
    draws += 1;
    return items[r.index] as T;
  };
  const families = ACTION_FAMILIES.filter((f) => candidates.some((a) => a.type === f));
  const family = pick(families);
  const inFamily = candidates.filter((a) => a.type === family);
  if (family !== 'PLAY_CARD') return { action: pick(inFamily), next: state, draws };
  const plays = inFamily.filter(
    (a): a is Extract<MatchAction, { type: 'PLAY_CARD' }> => a.type === 'PLAY_CARD',
  );
  const order = hand.map((c) => c.id);
  const instances = [...new Set(plays.map((a) => a.cardInstanceId))].sort(
    (x, y) => order.indexOf(x) - order.indexOf(y),
  );
  const card = pick(instances);
  const forCard = plays.filter((a) => a.cardInstanceId === card);
  const modes = (['EXCLUSIVE', 'GENERIC'] as const).filter((m) =>
    forCard.some((a) => a.mode === m),
  );
  const mode = pick(modes);
  return { action: pick(forCard.filter((a) => a.mode === mode)), next: state, draws };
}

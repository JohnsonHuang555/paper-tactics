import type { GameAction } from '../../domain/action';
import type { GameState } from '../../domain/game-state';
import type { AgentRandomState } from '../agent-random';
import type { StrategyConfig } from '../ai-config';
import { dedupeForSearch } from '../canonical-action';
import { TERMINAL_WIN } from '../evaluation/board-evaluation';
import { scoreStep, type BattleEnv, type ScoredStep } from '../strategies/battle-context';
import { orderForScoring, topTrace, type Choice } from '../strategies/heuristic';
import { sandboxLegalActions } from './search-sandbox';

/**
 * TACTICAL: bounded beam search over the OWN current turn (Phase 1D.1,
 * AI_SEARCH_SPEC.md §4). Nodes are synthetic sandbox states; depth = player
 * DECISIONS (a card play is one decision, whatever its atomic steps).
 *
 *   depth 1: score every root candidate (same as one-ply);
 *   depth d+1: expand the best `beamWidth` non-terminal nodes of depth d; a
 *     node's value is "end the turn here" (its own evaluation), so stopping
 *     early is always an option and END_TURN children are not generated below
 *     the root; TACTICAL_CONVERSION is a CHANCE leaf (expected value);
 *   a WIN ends its branch at once (never expanded further) and, because every
 *     non-terminal score is ≤ 100,000 < TERMINAL_WIN − depth, ends the search;
 *   budget: maxDepth, beamWidth, maxExpandedNodes (nodes whose children were
 *     generated), maxEvaluatedCandidates (scored children). On exhaustion the
 *     best plan found so far is returned (never an exception, never an illegal
 *     action, never a surrender). Opponent turns are NOT searched.
 * The returned action is always a ROOT candidate (an element of the
 * context's legal list); deeper steps are re-decided next call from the real
 * new context (no plan memory).
 */
interface Node {
  readonly state: GameState;
  readonly root: GameAction;
  readonly score: number;
  readonly apSpent: number;
  readonly order: number;
}

export function decideBeam(
  env: BattleEnv,
  candidates: readonly GameAction[],
  config: StrategyConfig,
  rs: AgentRandomState,
): (Choice & { readonly expanded: number; readonly depthReached: number }) | null {
  const budget = config.search;
  const hand = env.root.players[env.seat].hand;
  const { representatives, merged } = dedupeForSearch(candidates, hand);
  const ordered = orderForScoring(env, representatives);
  let evaluated = 0;
  let expanded = 0;
  let exhausted = false;
  let depthReached = 0;
  const rootScored: { step: ScoredStep; order: number }[] = [];
  let bestPlan: { root: GameAction; score: number; step: ScoredStep; order: number } | null = null;
  const consider = (root: GameAction, step: ScoredStep, order: number, depth: number) => {
    const score = step.terminalWin ? TERMINAL_WIN - depth : step.score;
    const b = bestPlan as { score: number; order: number } | null;
    // Deterministic: higher score, then the earlier root in legal order.
    if (b === null || score > b.score || (score === b.score && order < b.order)) {
      bestPlan = { root, score, step, order };
    }
  };

  // ---- depth 1
  let frontier: Node[] = [];
  let won = false;
  for (const a of ordered) {
    if (evaluated >= budget.maxEvaluatedCandidates) {
      exhausted = true;
      break;
    }
    const s = scoreStep(env, env.root, a, 0);
    evaluated += 1;
    if (s === null) continue;
    depthReached = 1;
    const order = representatives.indexOf(a);
    rootScored.push({ step: s, order });
    if (s.terminalWin) {
      consider(a, s, order, 1);
      won = true;
      break; // immediate win: nothing can be better
    }
    if (s.next !== null) {
      frontier.push({
        state: s.next,
        root: a,
        score: s.score,
        apSpent: env.root.turn.actionPoints - s.next.turn.actionPoints,
        order,
      });
    }
  }

  // ---- deeper levels (only own deterministic actions)
  for (let depth = 2; depth <= budget.maxDepth && !won && !exhausted; depth += 1) {
    frontier = frontier
      .sort((x, y) => y.score - x.score || x.order - y.order)
      .slice(0, budget.beamWidth);
    const nextFrontier: Node[] = [];
    for (const node of frontier) {
      if (expanded >= budget.maxExpandedNodes) {
        exhausted = true;
        break;
      }
      expanded += 1;
      const children = sandboxLegalActions(node.state, env.rules, env.seat).filter(
        (a) => a.type !== 'SURRENDER' && a.type !== 'END_TURN' && a.type !== 'SELECT_DISCARDS',
      );
      const { representatives: reps } = dedupeForSearch(
        children,
        node.state.players[env.seat].hand,
      );
      for (const a of orderForScoring(env, reps)) {
        if (evaluated >= budget.maxEvaluatedCandidates) {
          exhausted = true;
          break;
        }
        const s = scoreStep(env, node.state, a, node.apSpent);
        evaluated += 1;
        if (s === null) continue;
        depthReached = Math.max(depthReached, depth);
        consider(node.root, s, node.order, depth);
        if (s.terminalWin) {
          won = true;
          break;
        }
        if (s.next !== null) {
          nextFrontier.push({
            state: s.next,
            root: node.root,
            score: s.score,
            apSpent: node.apSpent + (node.state.turn.actionPoints - s.next.turn.actionPoints),
            order: node.order,
          });
        }
      }
      if (won || exhausted) break;
    }
    frontier = nextFrontier;
    if (frontier.length === 0) break;
  }

  // Depth-1 scores are also plans ("act once, then end the turn").
  for (const r of rootScored) consider(r.step.action, r.step, r.order, 1);
  const plan = bestPlan as {
    root: GameAction;
    score: number;
    step: ScoredStep;
    order: number;
  } | null;
  if (plan === null) return null;
  return {
    action: plan.root,
    score: plan.score,
    evaluation: plan.step.evaluation,
    next: rs, // TACTICAL breaks exact ties by legal order: no AI draw
    evaluated,
    merged,
    budgetExhausted: exhausted,
    randomDraws: 0,
    top: topTrace(rootScored),
    reason: won ? 'WIN_FOUND' : exhausted ? 'BUDGET_EXHAUSTED_BEST_SO_FAR' : 'BEST_PLAN',
    expanded,
    depthReached,
  };
}

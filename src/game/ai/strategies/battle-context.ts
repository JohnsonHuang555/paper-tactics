import type { CardId, Ruleset } from '../../config/ruleset';
import type { GameAction } from '../../domain/action';
import type { GameState } from '../../domain/game-state';
import { otherSeat, type Seat } from '../../domain/unit';
import type { BattleView } from '../../view/player-view';
import type { CardPreference, EvaluationModel, EvaluationWeights } from '../ai-config';
import {
  advantageOf,
  evaluate,
  type Evaluation,
  type ProgressContext,
} from '../evaluation/board-evaluation';
import { aliveOf, cardUtility, expectedDrawUtility } from '../evaluation/card-value';
import type { HandBelief } from '../search/belief';
import {
  buildSyntheticBattle,
  opponentUnseenCards,
  ownUnseenCards,
  sandboxApply,
} from '../search/search-sandbox';

/**
 * Per-decision battle environment built ONLY from the AgentContext
 * observation + public ruleset (+ strategy weights). Shared by the heuristic
 * strategies and the tactical search.
 */
export interface BattleEnv {
  readonly rules: Ruleset;
  readonly seat: Seat;
  readonly view: BattleView;
  readonly root: GameState;
  readonly weights: EvaluationWeights;
  readonly cardPreference: CardPreference;
  readonly belief: HandBelief;
  /** Own unseen cards (exact multiset; order unknown) — conversion expectation. */
  readonly ownUnseen: readonly CardId[];
  readonly model: EvaluationModel;
  /** Decision-root progress data (TURN_END model). */
  readonly progress: ProgressContext;
}

export function buildBattleEnv(
  view: BattleView,
  rules: Ruleset,
  seat: Seat,
  weights: EvaluationWeights,
  cardPreference: CardPreference,
  model: EvaluationModel = 'TURN_END_1D1A',
): BattleEnv | null {
  const sb = buildSyntheticBattle(view, rules, seat);
  const oppUnseen = opponentUnseenCards(view, rules, seat);
  const ownUnseen = ownUnseenCards(view, rules);
  if (sb === null || oppUnseen === null || ownUnseen === null) return null;
  return {
    rules,
    seat,
    view,
    root: sb.state,
    weights,
    cardPreference,
    belief: { unseen: oppUnseen, handCount: view.seats[otherSeat(seat)].handCount },
    ownUnseen,
    model,
    progress: {
      noProgressTurnCount: view.noProgressTurnCount,
      rootEnemyHp: sb.state.units.filter((u) => u.owner !== seat).reduce((s, u) => s + u.hp, 0),
      rootAdvantage: advantageOf(sb.state, rules, seat),
    },
  };
}

export function evaluateState(env: BattleEnv, state: GameState, apSpent: number): Evaluation {
  return evaluate({
    state,
    rules: env.rules,
    seat: env.seat,
    weights: env.weights,
    cardPreference: env.cardPreference,
    enemyBelief: env.belief,
    apSpent,
    model: env.model,
    progress: env.progress,
  });
}

export interface ScoredStep {
  readonly action: GameAction;
  readonly score: number;
  /** null for leaves that are not simulated (END_TURN / conversion). */
  readonly next: GameState | null;
  readonly terminalWin: boolean;
  readonly evaluation: Evaluation;
}

/** AP of the cheapest possible action in this ruleset (basic move / attack / any card). */
export function cheapestActionCost(rules: Ruleset): number {
  const cards = Object.values(rules.cards).map((c) => c.actionPoints);
  return Math.min(rules.turn.basicMoveCost, rules.turn.basicAttackCost, ...cards);
}

/**
 * Score one action from `from` (a synthetic state descending from env.root):
 *   END_TURN            → evaluation of `from` (the turn ends here);
 *   TACTICAL_CONVERSION → CHANCE: evaluation of `from` + card weight ×
 *                         (expected utility of ONE uniform draw from the own
 *                         unseen multiset − utility of the source). No draw is
 *                         simulated, no RNG used, no future card is looked at;
 *   other actions       → formal resolution in the sandbox, then evaluation.
 * Returns null for an action the sandbox refuses (never expected for legal input).
 */
export function scoreStep(
  env: BattleEnv,
  from: GameState,
  action: GameAction,
  apSpentBefore: number,
): ScoredStep | null {
  if (action.type === 'END_TURN') {
    const e = evaluateState(env, from, apSpentBefore);
    return { action, score: e.breakdown.total, next: null, terminalWin: false, evaluation: e };
  }
  if (action.type === 'TACTICAL_CONVERSION') {
    const e = evaluateState(env, from, apSpentBefore);
    const hand = from.players[env.seat].hand;
    const source = hand.find((c) => c.id === action.cardInstanceId);
    if (source === undefined) return null;
    const alive = aliveOf(from.units, env.seat);
    const pool =
      env.ownUnseen.length > 0
        ? env.ownUnseen
        : from.players[env.seat].discardPile.map((c) => c.definitionId);
    // F09 (1D.1b): converting costs no AP and is not progress, so the turn-end
    // preview of `from` is also the preview after converting. If that turn end
    // is a CERTAIN draw and no action can follow the conversion (AP below the
    // cheapest action; conversion is once per turn), the game provably ends in
    // that same draw: the new card can never be used and adds nothing.
    // With AP left, the drawn card might enable a progress action this turn,
    // so the information-safe expectation is kept (approximation).
    const deadEnd =
      e.turnEndDraw !== null && from.turn.actionPoints < cheapestActionCost(env.rules);
    const gain = deadEnd
      ? 0
      : expectedDrawUtility(env.rules, pool, alive, env.cardPreference) -
        cardUtility(env.rules, source.definitionId, alive, env.cardPreference);
    const score = e.breakdown.total + env.weights.cardUtility * gain;
    return { action, score, next: null, terminalWin: false, evaluation: e };
  }
  const step = sandboxApply(from, env.rules, action);
  if (step.kind !== 'NEXT') return null;
  const spent = apSpentBefore + (from.turn.actionPoints - step.state.turn.actionPoints);
  const e = evaluateState(env, step.state, spent);
  const r = step.state.result;
  return {
    action,
    score: e.breakdown.total,
    next: step.state,
    terminalWin: r !== null && r.kind === 'WIN' && r.winner === env.seat,
    evaluation: e,
  };
}

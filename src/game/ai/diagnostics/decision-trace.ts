import type { GameResult } from '../../domain/game-state';
import type { EvaluationBreakdown, ThreatClass } from '../evaluation/board-evaluation';
import type { SearchWorkMetrics } from '../search/search-work';
import type { StrategyId } from '../ai-config';

/**
 * Optional, deterministic decision diagnostics (Phase 1D.1). Contains only
 * what the AI itself saw or computed: counts, scores, exact keys of OWN legal
 * actions, threat classes. Never hidden cards, deck order, seeds, engine RNG
 * or the authoritative state. `config.diagnostics = 'OFF'` omits it entirely
 * (mass simulation); 'DETAILED' adds the breakdown and the top candidates.
 */
export interface CandidateTrace {
  readonly action: string;
  readonly score: number;
}

export interface DecisionDiagnostics {
  readonly strategyId: StrategyId;
  readonly phase: 'DEPLOYMENT' | 'BATTLE' | 'DISCARD';
  readonly legalActionCount: number;
  /** Candidates after the action policy (SURRENDER removed by default). */
  readonly candidateCount: number;
  /** Exact actions merged into a search-equivalence representative. */
  readonly mergedBySearchKey: number;
  readonly evaluatedCandidateCount: number;
  readonly expandedNodeCount: number;
  readonly searchDepthReached: number;
  readonly budgetExhausted: boolean;
  readonly selectedActionScore: number;
  readonly randomDraws: number;
  readonly sandbox: 'OK' | 'UNAVAILABLE' | 'NOT_USED';
  readonly ownKingThreat?: ThreatClass;
  readonly ownBaseThreat?: ThreatClass;
  readonly evaluationBreakdown?: EvaluationBreakdown;
  readonly topCandidates?: readonly CandidateTrace[];
  readonly reason: string;
  /** 1D.1a: operation counts of this decision (deterministic). */
  readonly work?: SearchWorkMetrics;
  /** 1D.1a: only when END_TURN was chosen — the reason actually evaluated (never invented). */
  readonly endTurnReason?: EndTurnReason;
  /** END_TURN score minus the best other root candidate's score (when both were scored). */
  readonly endTurnMargin?: number;
  /** The formal draw the chosen plan's turn end would trigger (public preview), if any. */
  readonly turnEndDraw?: GameResult | null;
}

/**
 * Why END_TURN was chosen — only classes the decision path actually
 * established. `END_TURN_HIGHEST_SCORE` is the honest default: END_TURN simply
 * scored highest (see `endTurnMargin`); it does NOT claim other actions were unsafe.
 */
export type EndTurnReason =
  | 'AP_EXHAUSTED'
  | 'ONLY_END_TURN'
  | 'RANDOM_POLICY'
  | 'DRAW_PREFERRED'
  | 'SEARCH_BUDGET_EXHAUSTED'
  | 'SANDBOX_UNAVAILABLE'
  | 'POLICY_FALLBACK'
  | 'END_TURN_HIGHEST_SCORE';

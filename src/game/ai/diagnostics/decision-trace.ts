import type { EvaluationBreakdown, ThreatClass } from '../evaluation/board-evaluation';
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
}

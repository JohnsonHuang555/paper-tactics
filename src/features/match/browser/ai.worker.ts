/**
 * AI Web Worker entry (Phase 3A). Receives AiDecisionRequest (AgentContext + ruleset id +
 * agent RNG + strategy config — never MatchState), runs the formal AI strategy engine and
 * answers AiDecisionResponse. It keeps no state between requests.
 */
import { decide, type AiDecisionRequest } from '../runtime/ai-runner';

interface WorkerScope {
  onmessage: ((e: MessageEvent<AiDecisionRequest>) => void) | null;
  postMessage(message: unknown): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (e) => {
  scope.postMessage(decide(e.data));
};

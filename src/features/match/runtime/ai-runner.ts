/**
 * AI host integration contract (Phase 3A). The runtime sends an AI runner ONLY:
 *   AgentContext (PlayerView + legal actions), the public ruleset id, the independent agent
 *   RNG state and the strategy config — never MatchState, the match seed or engine RNG.
 * Runners: InlineAiRunner (same thread, deferred) and the browser WorkerAiRunner
 * (src/features/match/browser/worker-ai-runner.ts) with the identical message shapes.
 * Every request carries the match generation + view version it was computed for; the
 * runtime drops any answer whose generation / version is no longer current.
 */
import type { AgentContext } from '../../../game/ai/agent-context';
import { isAgentRandomState, type AgentRandomState } from '../../../game/ai/agent-random';
import type { StrategyConfig } from '../../../game/ai/ai-config';
import { chooseAgentAction } from '../../../game/ai/strategy';
import { getShippedRuleset } from '../../../game/config';
import type { MatchAction } from '../../../game/domain/action';
import type { Scheduler, TimerHandle } from './time-source';

export interface AiDecisionRequest {
  readonly requestId: number;
  /** Match generation of the controller (increments on every new match / reset). */
  readonly generation: number;
  readonly viewVersion: string;
  readonly rulesetId: string;
  readonly context: AgentContext;
  readonly randomState: AgentRandomState;
  readonly config: StrategyConfig;
}

export type AiDecisionResponse =
  | {
      readonly requestId: number;
      readonly ok: true;
      readonly action: MatchAction;
      readonly nextRandomState: AgentRandomState;
    }
  | {
      readonly requestId: number;
      readonly ok: false;
      readonly reason: string;
      readonly nextRandomState: AgentRandomState;
    };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Structural validation of an AI answer (Phase 3B F08). Untrusted input (a worker message):
 * requestId (integer), ok (boolean), nextRandomState (a valid AgentRandomState), and either a
 * well-formed action object (type string, seat 0 / 1) or a failure reason string. Rule legality
 * of the action is still the engine's job; ownership (seat) is checked by the controller.
 */
export function isAiDecisionResponse(v: unknown): v is AiDecisionResponse {
  if (!isObj(v)) return false;
  if (!Number.isInteger(v['requestId']) || typeof v['ok'] !== 'boolean') return false;
  if (!isAgentRandomState(v['nextRandomState'])) return false;
  if (v['ok']) {
    const a = v['action'];
    return isObj(a) && typeof a['type'] === 'string' && (a['seat'] === 0 || a['seat'] === 1);
  }
  return typeof v['reason'] === 'string';
}

export interface AiRunner {
  /** Start a decision; `onResult` is called at most once, never after `cancel` / `dispose`. */
  request(req: AiDecisionRequest, onResult: (res: AiDecisionResponse) => void): void;
  cancel(requestId: number): void;
  dispose(): void;
}

/** Pure decision step shared by every runner (and the worker). */
export function decide(req: AiDecisionRequest): AiDecisionResponse {
  const rules = getShippedRuleset(req.rulesetId);
  if (rules === null) {
    return {
      requestId: req.requestId,
      ok: false,
      reason: 'UNKNOWN_RULESET',
      nextRandomState: req.randomState,
    };
  }
  let r: ReturnType<typeof chooseAgentAction>;
  try {
    r = chooseAgentAction({
      context: req.context,
      rules,
      randomState: req.randomState,
      config: req.config,
    });
  } catch {
    // an AI bug must not stall the match: explicit failure → the controller's safe fallback
    return {
      requestId: req.requestId,
      ok: false,
      reason: 'AI_ERROR',
      nextRandomState: req.randomState,
    };
  }
  return r.ok
    ? { requestId: req.requestId, ok: true, action: r.action, nextRandomState: r.nextRandomState }
    : { requestId: req.requestId, ok: false, reason: r.reason, nextRandomState: r.nextRandomState };
}

/**
 * Same-thread runner: decides after `delayMs` on the injected scheduler (so the UI can render
 * first, and tests stay deterministic). Used in tests, headless hosts and as the browser
 * fallback when a Worker cannot start.
 */
export class InlineAiRunner implements AiRunner {
  private readonly pending = new Map<number, TimerHandle>();
  private disposed = false;

  constructor(
    private readonly scheduler: Scheduler,
    private readonly delayMs = 0,
  ) {}

  request(req: AiDecisionRequest, onResult: (res: AiDecisionResponse) => void): void {
    if (this.disposed) return;
    const h = this.scheduler.setTimer(() => {
      if (!this.pending.delete(req.requestId) || this.disposed) return;
      onResult(decide(req));
    }, this.delayMs);
    this.pending.set(req.requestId, h);
  }

  cancel(requestId: number): void {
    const h = this.pending.get(requestId);
    if (h === undefined) return;
    this.pending.delete(requestId);
    this.scheduler.clearTimer(h);
  }

  dispose(): void {
    for (const id of [...this.pending.keys()]) this.cancel(id);
    this.disposed = true;
  }

  get pendingCount(): number {
    return this.pending.size;
  }
}

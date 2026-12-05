import type { GameAction } from '../../domain/action';
import { isSamePosition } from '../../board/coordinates';
import type { Position } from '../../domain/position';
import { otherSeat } from '../../domain/unit';
import { agentRandomIndex, type AgentRandomState } from '../agent-random';
import { dedupeForSearch, exactActionKey } from '../canonical-action';
import type { StrategyConfig } from '../ai-config';
import type { CandidateTrace } from '../diagnostics/decision-trace';
import type { Evaluation } from '../evaluation/board-evaluation';
import type { SearchWork } from '../search/search-work';
import { scoreStep, type BattleEnv, type ScoredStep } from './battle-context';

/**
 * One-ply heuristic decision (AGGRESSIVE / DEFENSIVE / CAVALRY_RUSH / BALANCED;
 * also TACTICAL's fallback). Every representative candidate is resolved in the
 * observation sandbox and scored with the strategy's weights. Order:
 *   1. any IMMEDIATE WIN (first in legal order) — never traded for material;
 *   2. highest score; exact ties → AI stream (tieBreak RANDOM) or first.
 * Candidates that can possibly win (they target the enemy king or end on the
 * enemy base) are scored first, so a truncated budget never skips a win.
 */
export interface Choice {
  readonly action: GameAction;
  readonly score: number;
  readonly evaluation: Evaluation | null;
  readonly next: AgentRandomState;
  readonly evaluated: number;
  readonly merged: number;
  readonly budgetExhausted: boolean;
  readonly randomDraws: number;
  readonly top: readonly CandidateTrace[];
  readonly reason: string;
  /** Root-level scores (for END_TURN reason classification). */
  readonly scored: readonly { readonly step: ScoredStep; readonly order: number }[];
}

function touches(action: GameAction, kingId: string | undefined, base: Position): boolean {
  const ids: string[] = [];
  const cells: Position[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) {
      for (const x of v) walk(x);
      return;
    }
    if (v === null || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    for (const [k, x] of Object.entries(o)) {
      if (k === 'targetId' && typeof x === 'string') ids.push(x);
      else if (k === 'destination' && x !== null && typeof x === 'object')
        cells.push(x as Position);
      else walk(x);
    }
  };
  walk(action);
  return (
    (kingId !== undefined && ids.includes(kingId)) || cells.some((c) => isSamePosition(c, base))
  );
}

/** Win-capable first, otherwise legal order (stable). */
export function orderForScoring(env: BattleEnv, actions: readonly GameAction[]): GameAction[] {
  const op = otherSeat(env.seat);
  const king = env.root.units.find((u) => u.owner === op && u.type === 'KING')?.id;
  const base = env.root.bases[op];
  const first = actions.filter((a) => touches(a, king, base));
  return [...first, ...actions.filter((a) => !touches(a, king, base))];
}

export function pickBest(
  scored: readonly { readonly step: ScoredStep; readonly order: number }[],
  tieBreak: StrategyConfig['tieBreak'],
  rs: AgentRandomState,
): { readonly best: ScoredStep; readonly next: AgentRandomState; readonly draws: number } | null {
  if (scored.length === 0) return null;
  const sorted = [...scored].sort((a, b) => b.step.score - a.step.score || a.order - b.order);
  const top = sorted[0] as (typeof sorted)[number];
  const ties = sorted.filter((s) => s.step.score === top.step.score);
  if (ties.length === 1 || tieBreak === 'FIRST') return { best: top.step, next: rs, draws: 0 };
  const r = agentRandomIndex(rs, ties.length);
  return { best: (ties[r.index] as (typeof ties)[number]).step, next: r.next, draws: 1 };
}

export function topTrace(
  scored: readonly { readonly step: ScoredStep; readonly order: number }[],
  n = 5,
): CandidateTrace[] {
  return [...scored]
    .sort((a, b) => b.step.score - a.step.score || a.order - b.order)
    .slice(0, n)
    .map((s) => ({ action: exactActionKey(s.step.action), score: s.step.score }));
}

export function decideOnePly(
  env: BattleEnv,
  candidates: readonly GameAction[],
  config: StrategyConfig,
  rs: AgentRandomState,
  work: SearchWork,
): Choice | null {
  const hand = env.root.players[env.seat].hand;
  const { representatives, merged } = dedupeForSearch(candidates, hand);
  work.merges += merged;
  const ordered = orderForScoring(env, representatives);
  const scored: { step: ScoredStep; order: number }[] = [];
  let exhausted = false;
  for (const a of ordered) {
    if (!work.canEvaluate()) {
      exhausted = true;
      break;
    }
    const s = scoreStep(env, env.root, a, 0);
    work.evaluated += 1;
    if (s === null) continue;
    work.depth = Math.max(work.depth, 1);
    const order = representatives.indexOf(a);
    if (s.terminalWin) {
      return {
        action: a,
        score: s.score,
        evaluation: s.evaluation,
        next: rs,
        evaluated: work.evaluated,
        merged,
        budgetExhausted: false,
        randomDraws: 0,
        top: [{ action: exactActionKey(a), score: s.score }],
        reason: 'IMMEDIATE_WIN',
        scored: [{ step: s, order }],
      };
    }
    scored.push({ step: s, order });
  }
  const pick = pickBest(scored, config.tieBreak, rs);
  if (pick === null) return null;
  return {
    action: pick.best.action,
    score: pick.best.score,
    evaluation: pick.best.evaluation,
    next: pick.next,
    evaluated: work.evaluated,
    merged,
    budgetExhausted: exhausted,
    randomDraws: pick.draws,
    top: topTrace(scored),
    reason: exhausted ? 'BUDGET_EXHAUSTED_BEST_SO_FAR' : 'BEST_ONE_PLY',
    scored,
  };
}

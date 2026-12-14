import { manhattanDistance } from '../../board/distance';
import { otherSeat, type Seat } from '../../domain/unit';
import { getCardDefinitionV2 } from '../cards/registry';
import { CARD_CATALOG_V2, isCardValidForArmy } from '../config/catalog';
import type { CardIdV2 } from '../config/card-ids';
import { V2_0 as rules } from '../config/v2.0';
import type { GameActionV2, PlayCardV2 } from '../domain/action';
import type { GameStateV2 } from '../domain/state';
import { resolvePlayCardV2 } from '../engine/apply';
import { aliveTypes, inStandardRange } from '../engine/atomic';
import { iterateCardPlaysV2 } from '../legal/enumerate';
import { previewPlayV2 } from '../legal/preview';
import type { PlayerViewV2 } from '../view/player-view';
import { previewBoard } from './sandbox';

export interface AiBudgetV2 {
  readonly maxCandidatesPerStep: number;
  readonly maxExpandedNodes: number;
  readonly maxDepth: number;
  readonly beamWidth: number;
}
export const GREEDY_V2: AiBudgetV2 = Object.freeze({
  maxCandidatesPerStep: 64,
  maxExpandedNodes: 64,
  maxDepth: 1,
  beamWidth: 1,
});
export const BEAM_V2: AiBudgetV2 = Object.freeze({
  maxCandidatesPerStep: 64,
  maxExpandedNodes: 384,
  maxDepth: 4,
  beamWidth: 4,
});
export interface DecisionV2 {
  readonly action: GameActionV2;
  readonly expanded: number;
  readonly depth: number;
  readonly hiddenLeaves: number;
  readonly score: number;
}

// Alternate card kinds so a large FULL_ADVANCE tree cannot monopolise the budget.
function* candidates(s: GameStateV2, seat: Seat) {
  const seen = new Set<CardIdV2>();
  const cursors = [];
  for (const card of s.players[seat].hand) {
    if (seen.has(card.definitionId) && card.definitionId !== 'REGROUP') continue;
    seen.add(card.definitionId);
    cursors.push({ id: card.definitionId, plays: iterateCardPlaysV2(s, rules, seat, card) });
  }
  const regroup = new Set<string>();
  while (cursors.length) {
    const cursor = cursors.shift();
    if (!cursor) break;
    const item = cursor.plays.next();
    if (item.done) continue;
    cursors.push(cursor);
    const action = item.value.action;
    if (cursor.id === 'REGROUP') {
      const key = JSON.stringify(action.params);
      if (regroup.has(key)) continue;
      regroup.add(key);
    }
    yield { id: cursor.id, action };
  }
}

function evaluate(s: GameStateV2, seat: Seat): number {
  if (s.result?.kind === 'WIN') return s.result.winner === seat ? 100000 : -100000;
  let score = 0;
  for (const u of s.units) {
    const enemy = otherSeat(u.owner);
    const king = s.units.find((t) => t.owner === enemy && t.type === 'KING');
    const threat = king !== undefined && inStandardRange(s, rules, u, king.position);
    const value =
      rules.units[u.type].cost * 14 +
      u.hp * (u.type === 'KING' ? 40 : 12) +
      u.shield * 5 -
      3 * manhattanDistance(u.position, s.bases[enemy]) +
      (threat ? 22 : 0);
    score += u.owner === seat ? value : -value;
  }
  for (const x of s.statuses) {
    const value = x.kind === 'VALOR' ? 5 : x.kind === 'FOG' ? -4 : -6;
    score += x.seat === seat ? value : -value;
  }
  for (const side of [seat, otherSeat(seat)]) {
    const deadline = s.loneKing.deadline[side];
    if (deadline !== null)
      score += (side === seat ? -1 : 1) * (50 - 2 * (deadline - s.turn.turnNumber));
  }
  const p = s.players[seat];
  const army = aliveTypes(s, seat);
  for (const c of p.hand) {
    if (isCardValidForArmy(c.definitionId, army))
      score += CARD_CATALOG_V2[c.definitionId].ap <= p.maxAP + 1 ? 2 : 1;
  }
  if (s.turn.hadProgressThisTurn) score += Math.min(10, s.noProgressTurnCount);
  return score;
}

interface Node {
  board: GameStateV2;
  first: PlayCardV2 | null;
  score: number;
}

function choose(v: PlayerViewV2, seat: Seat): GameActionV2 | null {
  const choice = v.pendingChoice;
  if (choice === null || choice.seat !== seat) return null;
  const ap = v.players[seat].currentAP;
  const options = choice.options.filter((c) => choice.selectable.includes(c.id));
  // Prefer an immediately affordable card, then lower cost, then the original deck order.
  const cost = (id: CardIdV2) => {
    const n = CARD_CATALOG_V2[id].ap;
    return n + (n > ap ? 10 : 0);
  };
  const card = options.sort((a, b) => cost(a.definitionId) - cost(b.definitionId))[0];
  return card
    ? {
        type: 'CHOOSE_CARD',
        seat,
        choiceId: choice.choiceId,
        cardInstanceId: card.id,
        expectedStateVersion: v.stateVersion,
      }
    : null;
}

/** One version-bound decision. The caller must project a fresh view after every commit. */
export function decideV2(view: PlayerViewV2, budget: AiBudgetV2 = GREEDY_V2): DecisionV2 | null {
  const seat = view.viewer;
  if (seat === 'SPECTATOR' || view.phase !== 'BATTLE' || seat !== view.turn.activeSeat) return null;
  const idle = { expanded: 0, depth: 0, hiddenLeaves: 0, score: 0 };
  if (view.turn.phase === 'CARD_CHOICE') {
    const action = choose(view, seat);
    return action === null ? null : { ...idle, action };
  }
  const end: GameActionV2 = { type: 'END_TURN', seat, expectedStateVersion: view.stateVersion };
  const { maxCandidatesPerStep, maxExpandedNodes, maxDepth, beamWidth } = budget;
  if (
    ![maxCandidatesPerStep, maxExpandedNodes, maxDepth, beamWidth].every(
      (n) => Number.isSafeInteger(n) && n > 0,
    )
  )
    return { ...idle, action: end };
  const board = previewBoard(view);
  let best = evaluate(board, seat);
  let action: GameActionV2 = end;
  let frontier: Node[] = [{ board, score: best, first: null }];
  let expanded = 0,
    depth = 0,
    hiddenLeaves = 0;
  for (let d = 1; d <= maxDepth && frontier.length && expanded < maxExpandedNodes; d++) {
    const next: Node[] = [];
    for (const parent of frontier) {
      if (expanded >= maxExpandedNodes) break;
      let count = 0;
      for (const candidate of candidates(parent.board, seat)) {
        expanded++;
        count++;
        depth = d;
        const first = parent.first ?? candidate.action;
        const def = getCardDefinitionV2(candidate.id);
        if (def === null) throw new Error('Missing V2 definition');
        let score: number;
        if (def.preview === 'HIDDEN') {
          const summary = previewPlayV2(parent.board, rules, candidate.action);
          if (!summary.ok || summary.kind !== 'HIDDEN')
            throw new Error('Expected a hidden preview');
          hiddenLeaves++;
          // No sampled cards, no continuation beyond a draw, reshuffle or private choice.
          score =
            parent.score +
            (summary.mayEnterChoice
              ? 3
              : summary.handDelta.max * 3 + Math.min(2, summary.drawCount));
          if (candidate.id === 'REGROUP' && 'cardInstanceIds' in candidate.action.params) {
            const army = aliveTypes(parent.board, seat);
            for (const card of parent.board.players[seat].hand) {
              if (
                candidate.action.params.cardInstanceIds.includes(card.id) &&
                !isCardValidForArmy(card.definitionId, army)
              )
                score += 4;
            }
          }
        } else {
          const r = resolvePlayCardV2(parent.board, rules, candidate.action);
          if (!r.ok) throw new Error('Legal declaration rejected by sandbox');
          score = evaluate(r.state, seat);
          if (r.state.result !== null)
            return { action: first, score, expanded, depth, hiddenLeaves };
          if (d < maxDepth) next.push({ board: r.state, first, score });
        }
        if (score > best) {
          best = score;
          action = first;
        }
        if (count >= maxCandidatesPerStep || expanded >= maxExpandedNodes) break;
      }
    }
    frontier = next.sort((a, b) => b.score - a.score).slice(0, beamWidth);
  }
  return { action, expanded, depth, hiddenLeaves, score: best };
}

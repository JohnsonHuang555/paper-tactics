import { isSamePosition } from '../../board/coordinates';
import { otherSeat, type Seat, type Unit } from '../../domain/unit';
import { CARD_CATALOG_V2 } from '../config/catalog';
import type { RulesetV2 } from '../config/ruleset-v2';
import { getCardDefinitionV2, type CardDefinitionV2, type StepRecordV2 } from '../cards/registry';
import type { CardParamsV2, PlayCardV2 } from '../domain/action';
import type { CardInstanceV2, GameStateV2 } from '../domain/state';
import { inStandardRange } from '../engine/atomic';
import { checkPlayCardV2, openPlayWorkV2, resolvePlayCardV2 } from '../engine/apply';
import {
  cellC,
  handCardC,
  reachableCells,
  targetC,
  unitC,
  type CardChoiceV2,
  type LegalQueryStatsV2,
} from './choices';
import { enumerateSequence } from './sequence-legal';

export type { CardChoiceV2, LegalQueryStatsV2 } from './choices';

export interface LegalPlayV2 {
  /** Carries `expectedStateVersion` = the queried version (F04): stale after any state change. */
  readonly action: PlayCardV2;
  readonly choices: readonly CardChoiceV2[];
  readonly terminalVictory: boolean;
  readonly cancelsLaterStep: boolean;
}

interface Candidate {
  readonly params: CardParamsV2;
  readonly choices: CardChoiceV2[];
}

/**
 * Candidates of one DETERMINISTIC card, pruned with cheap exact geometry (actor types, reachable
 * cells, standard ranges). Pruning only drops declarations the resolver would reject, and keeps
 * the brute-force order (own units → cells (y, x) → enemies), so the legal set and its order
 * are unchanged (tests compare against a brute-force reference).
 */
function candidates(
  def: CardDefinitionV2,
  s: GameStateV2,
  rules: RulesetV2,
  seat: Seat,
  sourceId: string,
): Candidate[] {
  const actorOk = (u: Unit) => def.actorTypes === undefined || def.actorTypes.includes(u.type);
  const own = s.units.filter((u) => u.owner === seat && actorOk(u));
  const enemies = s.units.filter((u) => u.owner !== seat);
  const enemyBase = s.bases[otherSeat(seat)];
  const out: Candidate[] = [];
  switch (def.schema) {
    case 'UNIT_MOVE':
      for (const u of own) {
        const profile = def.moveProfile?.(rules, u);
        if (profile === undefined) continue;
        for (const d of reachableCells(s, rules, u, profile)) {
          out.push({ params: { unitId: u.id, destination: d }, choices: [unitC(u.id), cellC(d)] });
        }
      }
      break;
    case 'UNIT_ATTACK':
      for (const a of own) {
        for (const t of enemies) {
          if (!inStandardRange(s, rules, a, t.position)) continue;
          out.push({
            params: { attackerId: a.id, targetId: t.id },
            choices: [unitC(a.id), targetC(t.id)],
          });
        }
      }
      break;
    case 'PINCER':
      for (const a1 of own) {
        for (const t of enemies) {
          if (!inStandardRange(s, rules, a1, t.position)) continue;
          // [a1] can only be a terminal prefix: the blow must be able to kill a KING
          if (t.type === 'KING') {
            out.push({
              params: { attackerIds: [a1.id], targetId: t.id },
              choices: [unitC(a1.id), targetC(t.id)],
            });
          }
          for (const a2 of own) {
            if (a2.id === a1.id || !inStandardRange(s, rules, a2, t.position)) continue;
            out.push({
              params: { attackerIds: [a1.id, a2.id], targetId: t.id },
              choices: [unitC(a1.id), targetC(t.id), unitC(a2.id)],
            });
          }
        }
      }
      break;
    case 'MOVE_THEN_ATTACK':
      for (const u of own) {
        const profile = def.moveProfile?.(rules, u);
        if (profile === undefined) continue;
        for (const d of reachableCells(s, rules, u, profile)) {
          if (isSamePosition(d, enemyBase)) {
            // the move captures the base: only the terminal prefix is legal
            out.push({
              params: { unitId: u.id, destination: d, targetId: null },
              choices: [unitC(u.id), cellC(d)],
            });
            continue;
          }
          const moved = { ...u, position: d };
          for (const t of enemies) {
            if (!inStandardRange(s, rules, moved, t.position)) continue;
            out.push({
              params: { unitId: u.id, destination: d, targetId: t.id },
              choices: [unitC(u.id), cellC(d), targetC(t.id)],
            });
          }
        }
      }
      break;
    case 'UNIT':
    case 'SWEEP':
      for (const u of own) out.push({ params: { unitId: u.id }, choices: [unitC(u.id)] });
      break;
    case 'AREA':
      for (let y = 0; y < rules.board.height; y++)
        for (let x = 0; x < rules.board.width; x++) {
          const center = { x, y };
          out.push({ params: { center }, choices: [cellC(center)] });
        }
      break;
    case 'LINE':
      for (const axis of ['ROW', 'COLUMN'] as const) {
        const size = axis === 'ROW' ? rules.board.height : rules.board.width;
        for (let index = 0; index < size; index++)
          out.push({ params: { axis, index }, choices: [{ kind: 'LINE', axis, index }] });
      }
      break;
    case 'TARGET':
      for (const u of enemies) out.push({ params: { unitId: u.id }, choices: [targetC(u.id)] });
      break;
    case 'MULTI_UNIT':
      for (const a of enemies) {
        out.push({ params: { unitIds: [a.id] }, choices: [targetC(a.id)] });
        for (const b of enemies)
          if (a.id !== b.id)
            out.push({
              params: { unitIds: [a.id, b.id] },
              choices: [targetC(a.id), targetC(b.id)],
            });
      }
      break;
    case 'SWAP':
      // OD-18: both orders are legal declarations (the UI may pick either unit first)
      for (const a of own) {
        for (const b of own) {
          if (a.id === b.id) continue;
          if (Math.abs(a.position.x - b.position.x) + Math.abs(a.position.y - b.position.y) !== 1)
            continue;
          out.push({ params: { unitIds: [a.id, b.id] }, choices: [unitC(a.id), unitC(b.id)] });
        }
      }
      break;
    case 'MULTI_MOVE':
    case 'DOUBLE_MOVE':
    case 'MULTI_ATTACK':
    case 'ATTACK_THEN_MOVE':
    case 'DOUBLE_ATTACK':
      // sequence cards: prefix-driven enumeration (sequence-legal.ts), never candidates
      break;
    case 'DISCARDS': {
      const others = s.players[seat].hand.filter((c) => c.id !== sourceId);
      for (const a of others) {
        out.push({ params: { cardInstanceIds: [a.id] }, choices: [handCardC(a.id)] });
        for (const b of others) {
          if (a.id === b.id) continue;
          out.push({
            params: { cardInstanceIds: [a.id, b.id] },
            choices: [handCardC(a.id), handCardC(b.id)],
          });
        }
      }
      break;
    }
    case 'NONE':
      out.push({ params: {}, choices: [] });
      break;
  }
  return out;
}

const terminal = (steps: readonly StepRecordV2[]) => steps.some((x) => x.outcome === 'VICTORY');
const cancels = (steps: readonly StepRecordV2[]) => steps.some((x) => x.outcome === 'CANCELLED');

/**
 * COMPLETE legal declarations of one hand card (canonical forms only). Never truncated: the UI
 * query uses this, never an AI budget. Valid only for `s.stateVersion` (F04 / F12).
 * - DETERMINISTIC single-step cards: each candidate runs the real resolver on an isolated copy.
 * - Sequence cards (V2-C.1: MARCH, REPOSITION, FULL_ADVANCE, FORCED_MARCH, ARROW_VOLLEY,
 *   DECISIVE_BATTLE): prefix-driven DFS over the resolver's own step rule (sequence-legal.ts);
 *   1, 2 … N-step declarations in preorder; permutations are distinct declarations.
 * - HIDDEN-information cards (MILITARY_ORDER, SUPPLY): only the shared preconditions
 *   (`checkPlayCardV2`: phase, seat, card in hand, params, AP). The draw resolver is NEVER run:
 *   no draw batch, no shuffle, no deck kinds / order, no RNG (V2-B.1 F02).
 */
export function legalPlaysOfCardV2(
  s: GameStateV2,
  rules: RulesetV2,
  seat: Seat,
  query: CardInstanceV2,
  stats?: LegalQueryStatsV2,
): LegalPlayV2[] {
  // V2-C.2 F01: the card is the instance IN THE HAND with this id; a caller-supplied kind is never
  // trusted — the same id with a different kind answers nothing
  const card = s.players[seat].hand.find((c) => c.id === query.id);
  if (card === undefined || card.definitionId !== query.definitionId) return [];
  const def = getCardDefinitionV2(card.definitionId);
  if (def === null || s.phase !== 'BATTLE' || s.turn.activeSeat !== seat) return [];
  if (s.turn.phase !== 'ACTION') return [];
  if (s.players[seat].currentAP < CARD_CATALOG_V2[card.definitionId].ap) return [];
  const out: LegalPlayV2[] = [];
  const action = (params: CardParamsV2): PlayCardV2 => ({
    type: 'PLAY_CARD',
    seat,
    cardInstanceId: card.id,
    params,
    expectedStateVersion: s.stateVersion,
  });
  if (def.sequence !== undefined) {
    const w0 = openPlayWorkV2(s, seat, card, CARD_CATALOG_V2[card.definitionId].ap);
    for (const p of enumerateSequence(w0, rules, seat, def.sequence, stats)) {
      out.push({
        action: action(p.params),
        choices: p.choices,
        terminalVictory: p.terminalVictory,
        cancelsLaterStep: p.cancelsLaterStep,
      });
    }
    return out;
  }
  if (def.preview === 'HIDDEN') {
    for (const c of candidates(def, s, rules, seat, card.id)) {
      if (stats !== undefined) {
        stats.candidates += 1;
        stats.precheckCalls += 1;
      }
      const a = action(c.params);
      if (checkPlayCardV2(s, a).ok) {
        out.push({
          action: a,
          choices: c.choices,
          terminalVictory: false,
          cancelsLaterStep: false,
        });
      }
    }
    return out;
  }
  for (const c of candidates(def, s, rules, seat, card.id)) {
    if (stats !== undefined) {
      stats.candidates += 1;
      stats.resolverCalls += 1;
    }
    const a = action(c.params);
    const r = resolvePlayCardV2(s, rules, a);
    if (r.ok) {
      out.push({
        action: a,
        choices: c.choices,
        terminalVictory: terminal(r.steps),
        cancelsLaterStep: cancels(r.steps),
      });
    }
  }
  return out;
}

/** Every legal PLAY_CARD of `seat` (one instance per kind, except REGROUP). Unimplemented cards never appear. */
export function enumerateLegalPlaysV2(
  s: GameStateV2,
  rules: RulesetV2,
  seat: Seat,
  stats?: LegalQueryStatsV2,
): LegalPlayV2[] {
  const seen = new Set<string>();
  const out: LegalPlayV2[] = [];
  for (const card of s.players[seat].hand) {
    // REGROUP choices refer to physical instances; another source copy changes the legal targets.
    if (card.definitionId !== 'REGROUP' && seen.has(card.definitionId)) continue;
    seen.add(card.definitionId);
    out.push(...legalPlaysOfCardV2(s, rules, seat, card, stats));
  }
  return out;
}

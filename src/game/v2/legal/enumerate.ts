import { isSamePosition } from '../../board/coordinates';
import { chebyshevDistance } from '../../board/distance';
import type { MovementProfile } from '../../config/ruleset';
import { planMovement } from '../../movement/legal-moves';
import type { Position } from '../../domain/position';
import { otherSeat, type Seat, type Unit } from '../../domain/unit';
import { CARD_CATALOG_V2 } from '../config/catalog';
import type { RulesetV2 } from '../config/ruleset-v2';
import { getCardDefinitionV2, type CardDefinitionV2, type StepRecordV2 } from '../cards/registry';
import type { CardParamsV2, PlayCardV2 } from '../domain/action';
import type { CardInstanceV2, GameStateV2 } from '../domain/state';
import { inStandardRange } from '../engine/atomic';
import { checkPlayCardV2, resolvePlayCardV2 } from '../engine/apply';

/** One linearized choice of a card declaration (CARD_CATALOG_V2 §2.14). */
export type CardChoiceV2 =
  | { readonly kind: 'UNIT'; readonly unitId: string }
  | { readonly kind: 'CELL'; readonly position: Position }
  | { readonly kind: 'TARGET'; readonly unitId: string };

export interface LegalPlayV2 {
  /** Carries `expectedStateVersion` = the queried version (F04): stale after any state change. */
  readonly action: PlayCardV2;
  readonly choices: readonly CardChoiceV2[];
  readonly terminalVictory: boolean;
  readonly cancelsLaterStep: boolean;
}

/** Optional counters for benchmarks / tests (F07). */
export interface LegalQueryStatsV2 {
  candidates: number;
  resolverCalls: number;
  precheckCalls: number;
}

interface Candidate {
  readonly params: CardParamsV2;
  readonly choices: CardChoiceV2[];
}

const unitC = (unitId: string): CardChoiceV2 => ({ kind: 'UNIT', unitId });
const targetC = (unitId: string): CardChoiceV2 => ({ kind: 'TARGET', unitId });
const cellC = (position: Position): CardChoiceV2 => ({ kind: 'CELL', position });

/**
 * Cells a unit can reach with `profile`, in (y, x) order, via the shared `planMovement` (path,
 * occupancy, ZoC). Cells beyond the profile's Chebyshev reach are skipped without planning.
 */
function reachableCells(
  s: GameStateV2,
  rules: RulesetV2,
  unit: Unit,
  profile: MovementProfile,
): Position[] {
  const out: Position[] = [];
  for (let y = 0; y < rules.board.height; y += 1) {
    for (let x = 0; x < rules.board.width; x += 1) {
      const d = { x, y };
      if (chebyshevDistance(unit.position, d) > profile.maxDistance) continue;
      if (planMovement(s, rules, unit, d, profile).ok) out.push(d);
    }
  }
  return out;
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
          if (!inStandardRange(rules, a, t.position)) continue;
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
          if (!inStandardRange(rules, a1, t.position)) continue;
          // [a1] can only be a terminal prefix: the blow must be able to kill a KING
          if (t.type === 'KING') {
            out.push({
              params: { attackerIds: [a1.id], targetId: t.id },
              choices: [unitC(a1.id), targetC(t.id)],
            });
          }
          for (const a2 of own) {
            if (a2.id === a1.id || !inStandardRange(rules, a2, t.position)) continue;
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
            if (!inStandardRange(rules, moved, t.position)) continue;
            out.push({
              params: { unitId: u.id, destination: d, targetId: t.id },
              choices: [unitC(u.id), cellC(d), targetC(t.id)],
            });
          }
        }
      }
      break;
    case 'UNIT':
      for (const u of own) out.push({ params: { unitId: u.id }, choices: [unitC(u.id)] });
      break;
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
 * - DETERMINISTIC cards: each candidate runs the real resolver on an isolated copy.
 * - HIDDEN-information cards (MILITARY_ORDER, SUPPLY): only the shared preconditions
 *   (`checkPlayCardV2`: phase, seat, card in hand, params, AP). The draw resolver is NEVER run:
 *   no draw batch, no shuffle, no deck kinds / order, no RNG (V2-B.1 F02).
 */
export function legalPlaysOfCardV2(
  s: GameStateV2,
  rules: RulesetV2,
  seat: Seat,
  card: CardInstanceV2,
  stats?: LegalQueryStatsV2,
): LegalPlayV2[] {
  const def = getCardDefinitionV2(card.definitionId);
  if (def === null || s.phase !== 'BATTLE' || s.turn.activeSeat !== seat) return [];
  if (!s.players[seat].hand.some((c) => c.id === card.id)) return [];
  if (s.players[seat].currentAP < CARD_CATALOG_V2[card.definitionId].ap) return [];
  const out: LegalPlayV2[] = [];
  const action = (params: CardParamsV2): PlayCardV2 => ({
    type: 'PLAY_CARD',
    seat,
    cardInstanceId: card.id,
    params,
    expectedStateVersion: s.stateVersion,
  });
  if (def.preview === 'HIDDEN') {
    for (const c of candidates(def, s, rules, seat)) {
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
  for (const c of candidates(def, s, rules, seat)) {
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

/** Every legal PLAY_CARD of `seat` (one instance per card kind). Unimplemented cards never appear. */
export function enumerateLegalPlaysV2(
  s: GameStateV2,
  rules: RulesetV2,
  seat: Seat,
  stats?: LegalQueryStatsV2,
): LegalPlayV2[] {
  const seen = new Set<string>();
  const out: LegalPlayV2[] = [];
  for (const card of s.players[seat].hand) {
    if (seen.has(card.definitionId)) continue;
    seen.add(card.definitionId);
    out.push(...legalPlaysOfCardV2(s, rules, seat, card, stats));
  }
  return out;
}

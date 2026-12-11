import type { Position } from '../../domain/position';
import type { Seat } from '../../domain/unit';
import type { RulesetV2 } from '../config/ruleset-v2';
import { getCardDefinitionV2, type CardDefinitionV2, type StepRecordV2 } from '../cards/registry';
import type { CardParamsV2, PlayCardV2 } from '../domain/action';
import type { CardInstanceV2, GameStateV2 } from '../domain/state';
import { resolvePlayCardV2 } from '../engine/apply';

/** One linearized choice of a card declaration (CARD_CATALOG_V2 §2.14). */
export type CardChoiceV2 =
  | { readonly kind: 'UNIT'; readonly unitId: string }
  | { readonly kind: 'CELL'; readonly position: Position }
  | { readonly kind: 'TARGET'; readonly unitId: string };

export interface LegalPlayV2 {
  readonly action: PlayCardV2;
  /** The declaration as a choice sequence (its canonical linearization). */
  readonly choices: readonly CardChoiceV2[];
  readonly terminalVictory: boolean;
  readonly cancelsLaterStep: boolean;
}

const cells = (rules: RulesetV2): Position[] => {
  const out: Position[] = [];
  for (let y = 0; y < rules.board.height; y += 1) {
    for (let x = 0; x < rules.board.width; x += 1) out.push({ x, y });
  }
  return out;
};

/** Candidate (params, linearization) pairs for one card; legality is decided by the resolver. */
function candidates(
  def: CardDefinitionV2,
  s: GameStateV2,
  rules: RulesetV2,
  seat: Seat,
): { params: CardParamsV2; choices: CardChoiceV2[] }[] {
  const own = s.units.filter((u) => u.owner === seat).map((u) => u.id);
  const enemy = s.units.filter((u) => u.owner !== seat).map((u) => u.id);
  const unit = (unitId: string): CardChoiceV2 => ({ kind: 'UNIT', unitId });
  const target = (unitId: string): CardChoiceV2 => ({ kind: 'TARGET', unitId });
  const cell = (position: Position): CardChoiceV2 => ({ kind: 'CELL', position });
  const out: { params: CardParamsV2; choices: CardChoiceV2[] }[] = [];
  switch (def.schema) {
    case 'UNIT_MOVE':
      for (const u of own)
        for (const d of cells(rules))
          out.push({ params: { unitId: u, destination: d }, choices: [unit(u), cell(d)] });
      break;
    case 'UNIT_ATTACK':
      for (const a of own)
        for (const t of enemy)
          out.push({ params: { attackerId: a, targetId: t }, choices: [unit(a), target(t)] });
      break;
    case 'PINCER':
      for (const a1 of own)
        for (const t of enemy) {
          out.push({ params: { attackerIds: [a1], targetId: t }, choices: [unit(a1), target(t)] });
          for (const a2 of own)
            if (a2 !== a1)
              out.push({
                params: { attackerIds: [a1, a2], targetId: t },
                choices: [unit(a1), target(t), unit(a2)],
              });
        }
      break;
    case 'MOVE_THEN_ATTACK':
      for (const u of own)
        for (const d of cells(rules)) {
          out.push({
            params: { unitId: u, destination: d, targetId: null },
            choices: [unit(u), cell(d)],
          });
          for (const t of enemy)
            out.push({
              params: { unitId: u, destination: d, targetId: t },
              choices: [unit(u), cell(d), target(t)],
            });
        }
      break;
    case 'UNIT':
      for (const u of own) out.push({ params: { unitId: u }, choices: [unit(u)] });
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
 * COMPLETE legal declarations of one hand card (canonical forms only: terminal prefixes for
 * winning sequences, full forms otherwise). Never truncated: the UI query uses this, not an AI
 * budget. Only valid for `s.stateVersion` (F12).
 */
export function legalPlaysOfCardV2(
  s: GameStateV2,
  rules: RulesetV2,
  seat: Seat,
  card: CardInstanceV2,
): LegalPlayV2[] {
  const def = getCardDefinitionV2(card.definitionId);
  if (def === null || s.phase !== 'BATTLE' || s.turn.activeSeat !== seat) return [];
  if (!s.players[seat].hand.some((c) => c.id === card.id)) return [];
  const out: LegalPlayV2[] = [];
  for (const c of candidates(def, s, rules, seat)) {
    const action: PlayCardV2 = {
      type: 'PLAY_CARD',
      seat,
      cardInstanceId: card.id,
      params: c.params,
    };
    const r = resolvePlayCardV2(s, rules, action);
    if (r.ok) {
      out.push({
        action,
        choices: c.choices,
        terminalVictory: terminal(r.steps),
        cancelsLaterStep: cancels(r.steps),
      });
    }
  }
  return out;
}

/**
 * Every legal PLAY_CARD of `seat` (one instance per card kind: equal kinds have equal plays).
 * Unimplemented cards never appear.
 */
export function enumerateLegalPlaysV2(s: GameStateV2, rules: RulesetV2, seat: Seat): LegalPlayV2[] {
  const seen = new Set<string>();
  const out: LegalPlayV2[] = [];
  for (const card of s.players[seat].hand) {
    if (seen.has(card.definitionId)) continue;
    seen.add(card.definitionId);
    out.push(...legalPlaysOfCardV2(s, rules, seat, card));
  }
  return out;
}

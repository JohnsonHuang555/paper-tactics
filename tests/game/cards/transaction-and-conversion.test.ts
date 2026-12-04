/**
 * Section D — PLAY_CARD transactions; Section E — Tactical Conversion.
 */
import { describe, expect, it } from 'vitest';
import { applyAction, validateAction, validateCardAction, type GameState } from '../../../src/game';
import { P, RULES, cardBattle, cardId, must, playCard, snapshot, types } from '../helpers';

type Spec = Parameters<typeof cardBattle>[0][number];
const U = (
  id: string,
  owner: 0 | 1,
  type: Spec['type'],
  x: number,
  y: number,
  hp?: number,
): Spec => (hp === undefined ? { id, owner, type, x, y } : { id, owner, type, x, y, hp });

function ok(state: GameState, action: unknown) {
  const r = applyAction(state, RULES, action);
  if (!r.ok) throw new Error(`expected success, got ${r.error.code}: ${r.error.message}`);
  return r;
}

describe('atomic transaction: illegal → full rollback', () => {
  it('a failing second step rolls back the first step, the card, AP, usage and version', () => {
    const s = cardBattle(
      [U('I1', 0, 'INFANTRY', 1, 1), U('I2', 0, 'INFANTRY', 3, 1), U('x', 0, 'ARCHER', 3, 2)],
      ['MARCH'],
    );
    const before = snapshot(s);
    const r = applyAction(
      s,
      RULES,
      playCard(s, 0, 'MARCH', 'EXCLUSIVE', {
        moves: [
          { unitId: 'I1', destination: P(1, 2) },
          { unitId: 'I2', destination: P(3, 2) },
        ],
      }),
    );
    expect(r.ok).toBe(false);
    expect(r.state).toBe(s);
    expect(r.events).toEqual([]);
    expect(snapshot(s)).toBe(before);
    expect(s.players[0].hand.map((c) => c.definitionId)).toEqual(['MARCH']);
    expect(s.players[0].rngState).toBe(r.state.players[0].rngState);
  });

  it('validateAction / validateCardAction agree with applyAction and never change the state', () => {
    const s = cardBattle([U('I', 0, 'INFANTRY', 3, 2), U('e', 1, 'INFANTRY', 3, 3)], ['ASSAULT']);
    const good = playCard(s, 0, 'ASSAULT', 'EXCLUSIVE', { attackerId: 'I', targetId: 'e' });
    const bad = playCard(s, 0, 'ASSAULT', 'EXCLUSIVE', { attackerId: 'I', targetId: 'K1' });
    const before = snapshot(s);
    expect(validateAction(s, RULES, good)).toEqual({ ok: true });
    expect(validateCardAction(s, RULES, good)).toEqual({ ok: true });
    const v = validateAction(s, RULES, bad);
    expect(v.ok ? null : v.error.code).toBe('TARGET_OUT_OF_RANGE');
    expect(snapshot(s)).toBe(before);
    const notCard = validateCardAction(s, RULES, { type: 'END_TURN', seat: 0 });
    expect(notCard.ok ? null : notCard.error.code).toBe('MALFORMED_ACTION');
  });

  it('AP is charged once for multi-step cards; steps do not re-charge basic costs', () => {
    const s = cardBattle(
      [
        U('A1', 0, 'ARCHER', 1, 1),
        U('A2', 0, 'ARCHER', 3, 1),
        U('t', 1, 'INFANTRY', 1, 3),
        U('u', 1, 'INFANTRY', 3, 3),
      ],
      ['ARROW_VOLLEY'],
    );
    const r = ok(
      s,
      playCard(s, 0, 'ARROW_VOLLEY', 'EXCLUSIVE', {
        attacks: [
          { attackerId: 'A1', targetId: 't' },
          { attackerId: 'A2', targetId: 'u' },
        ],
      }),
    );
    expect(r.state.turn.actionPoints).toBe(1);
    expect(r.events.filter((e) => e.type === 'AP_SPENT')).toEqual([
      { type: 'AP_SPENT', seat: 0, amount: 1, remaining: 1 },
    ]);
    // after the card, those archers can no longer attack with basic attacks
    const again = applyAction(r.state, RULES, {
      type: 'BASIC_ATTACK',
      seat: 0,
      unitId: 'A1',
      targetId: 't',
    });
    expect(again.ok ? null : again.error.code).toBe('ALREADY_ATTACKED');
  });

  it('a step that wins ends resolution: card + AP stay spent, GAME_FINISHED is last', () => {
    const s = cardBattle(
      [U('C', 0, 'CAVALRY', 5, 5), U('I', 0, 'INFANTRY', 6, 4), U('K1', 1, 'KING', 6, 5, 1)],
      ['PINCER'],
      { bases: [P(0, 0), P(6, 6)] },
    );
    const r = ok(
      s,
      playCard(s, 0, 'PINCER', 'EXCLUSIVE', { attackerIds: ['C', 'I'], targetId: 'K1' }),
    );
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
    expect(r.state.phase).toBe('FINISHED');
    expect(types(r.events)).toEqual([
      'CARD_PLAYED',
      'AP_SPENT',
      'UNIT_ATTACKED',
      'DAMAGE_RESOLVED',
      'UNIT_REMOVED',
      'GAME_FINISHED',
    ]);
    expect(r.state.players[0].discardPile.at(-1)?.definitionId).toBe('PINCER');
    expect(r.state.turn.attackedUnitIds).toEqual(['C']);
  });

  it('MARCH: winning on the first step skips the second (declared units still validated)', () => {
    const s = cardBattle([U('I1', 0, 'INFANTRY', 5, 5), U('I2', 0, 'INFANTRY', 1, 1)], ['MARCH'], {
      bases: [P(0, 0), P(5, 6)],
    });
    const r = ok(
      s,
      playCard(s, 0, 'MARCH', 'EXCLUSIVE', {
        moves: [
          { unitId: 'I1', destination: P(5, 6) },
          { unitId: 'I2', destination: P(1, 2) },
        ],
      }),
    );
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
    expect(r.state.turn.movedUnitIds).toEqual(['I1']);
    const bad = applyAction(
      s,
      RULES,
      playCard(s, 0, 'MARCH', 'EXCLUSIVE', {
        moves: [
          { unitId: 'I1', destination: P(5, 6) },
          { unitId: 'K1', destination: P(1, 2) },
        ],
      }),
    );
    expect(bad.ok ? null : bad.error.code).toBe('UNIT_NOT_OWNED');
  });

  it('input and output are never mutated; outputs are frozen', () => {
    const s = cardBattle([U('I', 0, 'INFANTRY', 3, 2), U('e', 1, 'INFANTRY', 3, 3)], ['ASSAULT']);
    const before = snapshot(s);
    const r = ok(s, playCard(s, 0, 'ASSAULT', 'EXCLUSIVE', { attackerId: 'I', targetId: 'e' }));
    expect(snapshot(s)).toBe(before);
    expect(Object.isFrozen(r.state.players[0].hand)).toBe(true);
    expect(Object.isFrozen(r.events)).toBe(true);
  });
});

describe('Tactical Conversion', () => {
  const units = [U('A', 0, 'ARCHER', 1, 1)];
  const convert = (s: GameState, def: 'ARROW_VOLLEY' | 'CAVALRY_CHARGE' | 'ASSAULT') => ({
    type: 'TACTICAL_CONVERSION' as const,
    seat: 0 as const,
    cardInstanceId: cardId(s, 0, def),
  });

  it('0 AP: draw the replacement first, then discard the source; once per turn', () => {
    const s = cardBattle(units, ['ARROW_VOLLEY', 'CAVALRY_CHARGE'], { actionPoints: 0 });
    const src = cardId(s, 0, 'ARROW_VOLLEY');
    const top = must(s.players[0].deck[0]);
    const r = ok(s, convert(s, 'ARROW_VOLLEY'));
    expect(r.state.turn.actionPoints).toBe(0);
    expect(r.state.players[0].hand.map((c) => c.id)).toEqual([
      cardId(s, 0, 'CAVALRY_CHARGE'),
      top.id,
    ]);
    expect(r.state.players[0].discardPile.at(-1)?.id).toBe(src);
    expect(r.events).toEqual([
      { type: 'CARDS_DRAWN', seat: 0, cards: [top], visibility: 'OWNER_ONLY' },
      { type: 'TACTICAL_CONVERTED', seat: 0, source: { id: src, definitionId: 'ARROW_VOLLEY' } },
    ]);
    expect(r.state.turn.tacticalConversionUsed).toBe(true);
    expect(r.state.turn.hadPlayerActionThisTurn).toBe(true);
    expect(r.state.turn.hadProgressThisTurn).toBe(false);
    const twice = applyAction(r.state, RULES, convert(r.state, 'CAVALRY_CHARGE'));
    expect(twice.ok ? null : twice.error.code).toBe('CONVERSION_ALREADY_USED');
  });

  it('only ARROW_VOLLEY / CAVALRY_CHARGE are convertible', () => {
    const s = cardBattle(units, ['ASSAULT']);
    const r = applyAction(s, RULES, convert(s, 'ASSAULT'));
    expect(r.ok ? null : r.error.code).toBe('NOT_CONVERTIBLE');
  });

  it('empty deck → reshuffle the discard pile (the source is never in it)', () => {
    const s = cardBattle(units, ['ARROW_VOLLEY'], { deckSizes: [0, 25] });
    expect(s.players[0].deck).toHaveLength(0);
    const r = ok(s, convert(s, 'ARROW_VOLLEY'));
    expect(types(r.events)).toEqual(['DECK_SHUFFLED', 'CARDS_DRAWN', 'TACTICAL_CONVERTED']);
    expect(r.state.players[0].discardPile.map((c) => c.definitionId)).toEqual(['ARROW_VOLLEY']);
    expect(r.state.players[0].rngState).not.toBe(s.players[0].rngState);
  });

  it('deck and discard both empty → NO_CARD_TO_DRAW, nothing changes (experiment ruleset)', () => {
    // Unreachable with v1.2 (30 cards, hand ≤ 8), so use a 1-card experiment deck.
    const cards = Object.fromEntries(
      Object.entries(RULES.cards).map(([id, d]) => [
        id,
        { ...d, count: id === 'ARROW_VOLLEY' ? 1 : 0 },
      ]),
    ) as typeof RULES.cards;
    const tiny = { ...RULES, cards };
    const s = cardBattle(units, ['ARROW_VOLLEY'], { rules: tiny });
    expect(s.players[0].deck).toHaveLength(0);
    const r = applyAction(s, tiny, convert(s, 'ARROW_VOLLEY'));
    expect(r.ok ? null : r.error.code).toBe('NO_CARD_TO_DRAW');
    expect(r.state).toBe(s);
  });

  it('allowed at 0 AP but only in ACTION of the own turn', () => {
    const s = cardBattle(units, ['ARROW_VOLLEY']);
    const r = applyAction(s, RULES, { ...convert(s, 'ARROW_VOLLEY'), seat: 1 });
    expect(r.ok ? null : r.error.code).toBe('NOT_YOUR_TURN');
  });
});

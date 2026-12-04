/**
 * Section C — every card, every mode (CARD_CATALOG.md, v1.2-baseline).
 */
import { describe, expect, it } from 'vitest';
import { applyAction, type GameState } from '../../../src/game';
import type { CardId } from '../../../src/game/config/ruleset';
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
function rejects(state: GameState, action: unknown, code: string) {
  const before = snapshot(state);
  const r = applyAction(state, RULES, action);
  expect(r.ok, 'expected rejection').toBe(false);
  if (r.ok) return;
  expect(r.error.code).toBe(code);
  expect(r.state).toBe(state);
  expect(r.events).toEqual([]);
  expect(snapshot(state)).toBe(before);
}
const unit = (s: GameState, id: string) => s.units.find((u) => u.id === id);

function expectPaid(before: GameState, after: GameState, def: CardId, ap: number) {
  const id = cardId(before, 0, def);
  expect(after.players[0].hand.some((c) => c.id === id)).toBe(false);
  expect(after.players[0].discardPile.at(-1)?.id).toBe(id);
  expect(after.turn.actionPoints).toBe(before.turn.actionPoints - ap);
  expect(after.stateVersion).toBe(before.stateVersion + 1);
  expect(after.turn.hadPlayerActionThisTurn).toBe(true);
}

describe('ASSAULT / HEAVY_STRIKE (attack + card bonus)', () => {
  it('ASSAULT: +1 damage, 1 AP, uses the attacker attack', () => {
    const s = cardBattle([U('I', 0, 'INFANTRY', 3, 2), U('e', 1, 'INFANTRY', 3, 3)], ['ASSAULT']);
    const r = ok(s, playCard(s, 0, 'ASSAULT', 'EXCLUSIVE', { attackerId: 'I', targetId: 'e' }));
    expect(unit(r.state, 'e')?.hp).toBe(2);
    expect(r.state.turn.attackedUnitIds).toEqual(['I']);
    expect(r.state.turn.hadProgressThisTurn).toBe(true);
    expectPaid(s, r.state, 'ASSAULT', 1);
    expect(types(r.events)).toEqual([
      'CARD_PLAYED',
      'AP_SPENT',
      'UNIT_ATTACKED',
      'DAMAGE_RESOLVED',
    ]);
    const dmg = r.events.find((e) => e.type === 'DAMAGE_RESOLVED');
    expect(dmg).toMatchObject({ cardBonus: 1, hpLoss: 2 });
  });

  it('HEAVY_STRIKE: +2 damage, 2 AP; insufficient AP rejected', () => {
    const s = cardBattle(
      [U('I', 0, 'INFANTRY', 3, 2), U('e', 1, 'INFANTRY', 3, 3)],
      ['HEAVY_STRIKE'],
    );
    const r = ok(
      s,
      playCard(s, 0, 'HEAVY_STRIKE', 'EXCLUSIVE', { attackerId: 'I', targetId: 'e' }),
    );
    expect(unit(r.state, 'e')?.hp).toBe(1);
    expectPaid(s, r.state, 'HEAVY_STRIKE', 2);
    const low = cardBattle(
      [U('I', 0, 'INFANTRY', 3, 2), U('e', 1, 'INFANTRY', 3, 3)],
      ['HEAVY_STRIKE'],
      {
        actionPoints: 1,
      },
    );
    rejects(
      low,
      playCard(low, 0, 'HEAVY_STRIKE', 'EXCLUSIVE', { attackerId: 'I', targetId: 'e' }),
      'INSUFFICIENT_AP',
    );
  });

  it('kill through ASSAULT removes the unit; an already-attacked unit cannot use it', () => {
    const s = cardBattle([U('I', 0, 'INFANTRY', 3, 2), U('a', 1, 'ARCHER', 3, 3)], ['ASSAULT']);
    const r = ok(s, playCard(s, 0, 'ASSAULT', 'EXCLUSIVE', { attackerId: 'I', targetId: 'a' }));
    expect(unit(r.state, 'a')).toBeUndefined();
    expect(types(r.events)).toContain('UNIT_REMOVED');
    const used = cardBattle([U('I', 0, 'INFANTRY', 3, 2), U('a', 1, 'ARCHER', 3, 3)], ['ASSAULT'], {
      attackedUnitIds: ['I'],
    });
    rejects(
      used,
      playCard(used, 0, 'ASSAULT', 'EXCLUSIVE', { attackerId: 'I', targetId: 'a' }),
      'ALREADY_ATTACKED',
    );
  });

  it('ASSAULT has no GENERIC mode', () => {
    const s = cardBattle([U('I', 0, 'INFANTRY', 3, 2), U('e', 1, 'INFANTRY', 3, 3)], ['ASSAULT']);
    rejects(
      s,
      playCard(s, 0, 'ASSAULT', 'GENERIC', { attackerId: 'I', targetId: 'e' }),
      'INVALID_CARD_MODE',
    );
  });
});

describe('PINCER', () => {
  const units = [
    U('C', 0, 'CAVALRY', 2, 3),
    U('I', 0, 'INFANTRY', 3, 2),
    U('t', 1, 'INFANTRY', 3, 3),
  ];
  it('two different attackers hit the same target in order, 1 AP total', () => {
    const s = cardBattle(units, ['PINCER']);
    const r = ok(
      s,
      playCard(s, 0, 'PINCER', 'EXCLUSIVE', { attackerIds: ['C', 'I'], targetId: 't' }),
    );
    expect(unit(r.state, 't')?.hp).toBe(2);
    expect(r.state.turn.attackedUnitIds).toEqual(['C', 'I']);
    expectPaid(s, r.state, 'PINCER', 1);
    expect(types(r.events).filter((t) => t === 'UNIT_ATTACKED')).toHaveLength(2);
  });
  it('the second attack is cancelled when the first kills; its attacker keeps its attack', () => {
    const s = cardBattle(
      [U('C', 0, 'CAVALRY', 2, 3), U('I', 0, 'INFANTRY', 3, 2), U('a', 1, 'ARCHER', 3, 3)],
      ['PINCER'],
    );
    const r = ok(
      s,
      playCard(s, 0, 'PINCER', 'EXCLUSIVE', { attackerIds: ['C', 'I'], targetId: 'a' }),
    );
    expect(unit(r.state, 'a')).toBeUndefined();
    expect(r.state.turn.attackedUnitIds).toEqual(['C']);
    expect(types(r.events).filter((t) => t === 'UNIT_ATTACKED')).toHaveLength(1);
  });
  it('same attacker twice / an attacker out of range → whole card rejected', () => {
    const s = cardBattle(units, ['PINCER']);
    rejects(
      s,
      playCard(s, 0, 'PINCER', 'EXCLUSIVE', { attackerIds: ['C', 'C'], targetId: 't' }),
      'DUPLICATE_UNIT',
    );
    const far = cardBattle([...units, U('J', 0, 'INFANTRY', 0, 1)], ['PINCER']);
    rejects(
      far,
      playCard(far, 0, 'PINCER', 'EXCLUSIVE', { attackerIds: ['C', 'J'], targetId: 't' }),
      'TARGET_OUT_OF_RANGE',
    );
  });
});

describe('movement cards', () => {
  it('MOBILIZE: Normal Move (cavalry line 3) for 1 AP', () => {
    const s = cardBattle([U('C', 0, 'CAVALRY', 0, 2)], ['MOBILIZE']);
    const r = ok(s, playCard(s, 0, 'MOBILIZE', 'EXCLUSIVE', { unitId: 'C', destination: P(0, 5) }));
    expect(unit(r.state, 'C')?.position).toEqual(P(0, 5));
    expect(r.state.turn.movedUnitIds).toEqual(['C']);
    expectPaid(s, r.state, 'MOBILIZE', 1);
    expect(types(r.events)).toEqual(['CARD_PLAYED', 'AP_SPENT', 'UNIT_MOVED']);
    rejects(
      s,
      playCard(s, 0, 'MOBILIZE', 'EXCLUSIVE', { unitId: 'C', destination: P(0, 6) }),
      'ILLEGAL_DESTINATION',
    );
  });

  it('MARCH exclusive: up to two different infantry, one orthogonal step each', () => {
    const s = cardBattle([U('I1', 0, 'INFANTRY', 1, 1), U('I2', 0, 'INFANTRY', 2, 1)], ['MARCH']);
    const r = ok(
      s,
      playCard(s, 0, 'MARCH', 'EXCLUSIVE', {
        moves: [
          { unitId: 'I1', destination: P(1, 2) },
          { unitId: 'I2', destination: P(2, 2) },
        ],
      }),
    );
    expect(r.state.turn.movedUnitIds).toEqual(['I1', 'I2']);
    expect(r.state.turn.actionPoints).toBe(1);
    // single unit is fine
    ok(
      s,
      playCard(s, 0, 'MARCH', 'EXCLUSIVE', { moves: [{ unitId: 'I1', destination: P(1, 2) }] }),
    );
    // same unit twice, non-infantry, 3 moves, empty
    rejects(
      s,
      playCard(s, 0, 'MARCH', 'EXCLUSIVE', {
        moves: [
          { unitId: 'I1', destination: P(1, 2) },
          { unitId: 'I1', destination: P(1, 3) },
        ],
      }),
      'DUPLICATE_UNIT',
    );
    rejects(
      s,
      playCard(s, 0, 'MARCH', 'EXCLUSIVE', { moves: [{ unitId: 'K0', destination: P(1, 0) }] }),
      'INVALID_CARD_TARGET',
    );
    rejects(s, playCard(s, 0, 'MARCH', 'EXCLUSIVE', { moves: [] }), 'INVALID_CARD_PARAMS');
  });

  it('MARCH: the second step sees the board after the first (sequential resolution)', () => {
    const s = cardBattle([U('I1', 0, 'INFANTRY', 1, 1), U('I2', 0, 'INFANTRY', 1, 2)], ['MARCH']);
    // I2 frees (1,2) first, then I1 moves into it.
    ok(
      s,
      playCard(s, 0, 'MARCH', 'EXCLUSIVE', {
        moves: [
          { unitId: 'I2', destination: P(1, 3) },
          { unitId: 'I1', destination: P(1, 2) },
        ],
      }),
    );
    // Reverse order: I1 into an occupied cell → whole card rejected.
    rejects(
      s,
      playCard(s, 0, 'MARCH', 'EXCLUSIVE', {
        moves: [
          { unitId: 'I1', destination: P(1, 2) },
          { unitId: 'I2', destination: P(1, 3) },
        ],
      }),
      'DESTINATION_OCCUPIED',
    );
  });

  it('GALLOP exclusive: cavalry line up to 4; generic = Normal Move of any unit', () => {
    const s = cardBattle(
      [U('C', 0, 'CAVALRY', 0, 1), U('I', 0, 'INFANTRY', 2, 1)],
      ['GALLOP', 'GALLOP'],
    );
    ok(s, playCard(s, 0, 'GALLOP', 'EXCLUSIVE', { unitId: 'C', destination: P(0, 5) }));
    rejects(
      s,
      playCard(s, 0, 'GALLOP', 'EXCLUSIVE', { unitId: 'I', destination: P(2, 2) }),
      'INVALID_CARD_TARGET',
    );
    ok(s, playCard(s, 0, 'GALLOP', 'GENERIC', { unitId: 'I', destination: P(2, 2) }));
    rejects(
      s,
      playCard(s, 0, 'GALLOP', 'GENERIC', { unitId: 'C', destination: P(0, 5) }),
      'ILLEGAL_DESTINATION',
    );
  });

  it('REPOSITION exclusive: 1–2 archers, 8-direction step; generic = Normal Move', () => {
    const s = cardBattle(
      [U('A1', 0, 'ARCHER', 1, 1), U('A2', 0, 'ARCHER', 4, 1)],
      ['REPOSITION', 'REPOSITION'],
    );
    const r = ok(
      s,
      playCard(s, 0, 'REPOSITION', 'EXCLUSIVE', {
        moves: [
          { unitId: 'A1', destination: P(1, 2) },
          { unitId: 'A2', destination: P(5, 2) },
        ],
      }),
    );
    expect(unit(r.state, 'A1')?.position).toEqual(P(1, 2));
    // orthogonal step is NOT a normal archer move
    rejects(
      s,
      playCard(s, 0, 'REPOSITION', 'GENERIC', { unitId: 'A1', destination: P(1, 2) }),
      'ILLEGAL_DESTINATION',
    );
    ok(s, playCard(s, 0, 'REPOSITION', 'GENERIC', { unitId: 'A1', destination: P(2, 2) }));
  });

  it('MARCH generic moves a non-infantry unit (Normal Move)', () => {
    const s = cardBattle([U('C', 0, 'CAVALRY', 0, 1)], ['MARCH']);
    ok(s, playCard(s, 0, 'MARCH', 'GENERIC', { unitId: 'C', destination: P(0, 4) }));
  });
});

describe('ARROW_VOLLEY', () => {
  const units = [
    U('A1', 0, 'ARCHER', 1, 1),
    U('A2', 0, 'ARCHER', 3, 1),
    U('t', 1, 'INFANTRY', 1, 3),
    U('u', 1, 'CAVALRY', 3, 4),
  ];
  it('1–2 different archers each attack once (counter applies), 1 AP', () => {
    const s = cardBattle(units, ['ARROW_VOLLEY']);
    const r = ok(
      s,
      playCard(s, 0, 'ARROW_VOLLEY', 'EXCLUSIVE', {
        attacks: [
          { attackerId: 'A1', targetId: 't' },
          { attackerId: 'A2', targetId: 'u' },
        ],
      }),
    );
    expect(unit(r.state, 't')?.hp).toBe(2);
    expect(unit(r.state, 'u')?.hp).toBe(2);
    expect(r.state.turn.attackedUnitIds).toEqual(['A1', 'A2']);
    expectPaid(s, r.state, 'ARROW_VOLLEY', 1);
  });
  it('focus fire on one target; a non-archer is rejected; GENERIC via PLAY_CARD is invalid', () => {
    const s = cardBattle(
      [...units, U('I', 0, 'INFANTRY', 1, 2), U('A3', 0, 'ARCHER', 1, 0)],
      ['ARROW_VOLLEY'],
    );
    const focus = ok(
      s,
      playCard(s, 0, 'ARROW_VOLLEY', 'EXCLUSIVE', {
        attacks: [
          { attackerId: 'A1', targetId: 't' },
          { attackerId: 'A3', targetId: 't' },
        ],
      }),
    );
    expect(unit(focus.state, 't')).toBeUndefined();
    rejects(
      s,
      playCard(s, 0, 'ARROW_VOLLEY', 'EXCLUSIVE', {
        attacks: [{ attackerId: 'I', targetId: 't' }],
      }),
      'INVALID_CARD_TARGET',
    );
    rejects(
      s,
      playCard(s, 0, 'ARROW_VOLLEY', 'GENERIC', { attacks: [{ attackerId: 'A1', targetId: 't' }] }),
      'INVALID_CARD_MODE',
    );
  });
});

describe('CAVALRY_CHARGE', () => {
  it('Normal Move then attack from the new cell, 1 AP; uses both move and attack', () => {
    const s = cardBattle(
      [U('C', 0, 'CAVALRY', 2, 1), U('a', 1, 'ARCHER', 2, 5)],
      ['CAVALRY_CHARGE'],
    );
    const r = ok(
      s,
      playCard(s, 0, 'CAVALRY_CHARGE', 'EXCLUSIVE', {
        unitId: 'C',
        destination: P(2, 4),
        targetId: 'a',
      }),
    );
    expect(unit(r.state, 'a')).toBeUndefined();
    expect(r.state.turn.movedUnitIds).toEqual(['C']);
    expect(r.state.turn.attackedUnitIds).toEqual(['C']);
    expect(types(r.events)).toEqual([
      'CARD_PLAYED',
      'AP_SPENT',
      'UNIT_MOVED',
      'UNIT_ATTACKED',
      'DAMAGE_RESOLVED',
      'UNIT_REMOVED',
    ]);
  });
  it('target required unless the charge ends on the enemy base (then no target allowed)', () => {
    const s = cardBattle(
      [U('C', 0, 'CAVALRY', 2, 1), U('a', 1, 'ARCHER', 2, 5)],
      ['CAVALRY_CHARGE'],
    );
    rejects(
      s,
      playCard(s, 0, 'CAVALRY_CHARGE', 'EXCLUSIVE', {
        unitId: 'C',
        destination: P(2, 4),
        targetId: null,
      }),
      'CHARGE_TARGET_REQUIRED',
    );
    rejects(
      s,
      playCard(s, 0, 'CAVALRY_CHARGE', 'EXCLUSIVE', {
        unitId: 'C',
        destination: P(2, 3),
        targetId: 'a',
      }),
      'TARGET_OUT_OF_RANGE',
    );
    const capture = cardBattle([U('C', 0, 'CAVALRY', 5, 3)], ['CAVALRY_CHARGE'], {
      bases: [P(0, 0), P(5, 6)],
    });
    const charge = (targetId: string | null) =>
      playCard(capture, 0, 'CAVALRY_CHARGE', 'EXCLUSIVE', {
        unitId: 'C',
        destination: P(5, 6),
        targetId,
      });
    const won = ok(capture, charge(null));
    expect(won.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
    expect(won.state.turn.attackedUnitIds).toEqual([]);
    expect(types(won.events)).toEqual(['CARD_PLAYED', 'AP_SPENT', 'UNIT_MOVED', 'GAME_FINISHED']);
    rejects(capture, charge('K1'), 'INVALID_CARD_PARAMS');
  });
  it('cannot charge with a unit that already moved or attacked', () => {
    const mk = (extra: object) =>
      cardBattle(
        [U('C', 0, 'CAVALRY', 2, 1), U('a', 1, 'ARCHER', 2, 5)],
        ['CAVALRY_CHARGE'],
        extra,
      );
    const moved = mk({ movedUnitIds: ['C'] });
    rejects(
      moved,
      playCard(moved, 0, 'CAVALRY_CHARGE', 'EXCLUSIVE', {
        unitId: 'C',
        destination: P(2, 4),
        targetId: 'a',
      }),
      'ALREADY_MOVED',
    );
    const attacked = mk({ attackedUnitIds: ['C'] });
    rejects(
      attacked,
      playCard(attacked, 0, 'CAVALRY_CHARGE', 'EXCLUSIVE', {
        unitId: 'C',
        destination: P(2, 4),
        targetId: 'a',
      }),
      'ALREADY_ATTACKED',
    );
  });
});

describe('FORTIFY', () => {
  it('exclusive: infantry shield 2; generic: any own unit shield 1; no stacking (max)', () => {
    const s = cardBattle(
      [U('I', 0, 'INFANTRY', 3, 1), U('A', 0, 'ARCHER', 4, 1)],
      ['FORTIFY', 'FORTIFY', 'FORTIFY'],
    );
    const r = ok(s, playCard(s, 0, 'FORTIFY', 'EXCLUSIVE', { unitId: 'I' }));
    expect(unit(r.state, 'I')?.shield).toBe(2);
    expect(r.events.at(-1)).toEqual({
      type: 'SHIELD_GRANTED',
      unitId: 'I',
      previousShield: 0,
      shield: 2,
    });
    rejects(s, playCard(s, 0, 'FORTIFY', 'EXCLUSIVE', { unitId: 'A' }), 'INVALID_CARD_TARGET');
    const g = ok(s, playCard(s, 0, 'FORTIFY', 'GENERIC', { unitId: 'A' }));
    expect(unit(g.state, 'A')?.shield).toBe(1);
    // generic on top of an exclusive shield keeps 2
    const again = ok(r.state, playCard(r.state, 0, 'FORTIFY', 'GENERIC', { unitId: 'I' }));
    expect(unit(again.state, 'I')?.shield).toBe(2);
    // never on an enemy unit
    rejects(s, playCard(s, 0, 'FORTIFY', 'GENERIC', { unitId: 'K1' }), 'UNIT_NOT_OWNED');
    // shield is not HP progress
    expect(g.state.turn.hadProgressThisTurn).toBe(false);
  });
});

describe('PLAY_CARD validation order', () => {
  const units = [U('I', 0, 'INFANTRY', 3, 2), U('e', 1, 'INFANTRY', 3, 3)];
  it('CARD_NOT_IN_HAND → INVALID_CARD_MODE → INVALID_CARD_PARAMS → INSUFFICIENT_AP → effect', () => {
    const s = cardBattle(units, ['ASSAULT', 'HEAVY_STRIKE'], { actionPoints: 1 });
    const foreign = must(s.players[1].deck[0]).id;
    rejects(
      s,
      { type: 'PLAY_CARD', seat: 0, cardInstanceId: foreign, mode: 'GENERIC', params: {} },
      'CARD_NOT_IN_HAND',
    );
    const deckCard = must(s.players[0].deck[0]).id;
    rejects(
      s,
      { type: 'PLAY_CARD', seat: 0, cardInstanceId: deckCard, mode: 'EXCLUSIVE', params: {} },
      'CARD_NOT_IN_HAND',
    );
    rejects(s, playCard(s, 0, 'ASSAULT', 'GENERIC', { bogus: 1 }), 'INVALID_CARD_MODE');
    rejects(s, playCard(s, 0, 'ASSAULT', 'EXCLUSIVE', { attackerId: 'I' }), 'INVALID_CARD_PARAMS');
    rejects(
      s,
      playCard(s, 0, 'ASSAULT', 'EXCLUSIVE', { attackerId: 'I', targetId: 'e', bonus: 5 }),
      'INVALID_CARD_PARAMS',
    );
    rejects(
      s,
      playCard(s, 0, 'HEAVY_STRIKE', 'EXCLUSIVE', { attackerId: 'nope', targetId: 'e' }),
      'INSUFFICIENT_AP',
    );
    rejects(
      s,
      playCard(s, 0, 'ASSAULT', 'EXCLUSIVE', { attackerId: 'nope', targetId: 'e' }),
      'UNIT_NOT_FOUND',
    );
    rejects(
      s,
      playCard(s, 0, 'ASSAULT', 'EXCLUSIVE', { attackerId: 'e', targetId: 'I' }),
      'UNIT_NOT_OWNED',
    );
  });
  it('context errors come first (NOT_YOUR_TURN, MALFORMED outer shape)', () => {
    const s = cardBattle(units, ['ASSAULT']);
    rejects(s, { ...playCard(s, 0, 'ASSAULT', 'EXCLUSIVE', {}), seat: 1 }, 'NOT_YOUR_TURN');
    rejects(s, { ...playCard(s, 0, 'ASSAULT', 'EXCLUSIVE', {}), damage: 9 }, 'MALFORMED_ACTION');
    rejects(
      s,
      { ...playCard(s, 0, 'ASSAULT', 'EXCLUSIVE', {}), mode: 'SUPER' },
      'MALFORMED_ACTION',
    );
    rejects(s, { ...playCard(s, 0, 'ASSAULT', 'EXCLUSIVE', {}), params: [] }, 'MALFORMED_ACTION');
  });
});

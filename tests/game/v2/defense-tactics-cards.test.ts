import { describe, expect, it } from 'vitest';
import type { CardIdV2 } from '../../../src/game/v2/config/card-ids';
import { CARD_CATALOG_V2 } from '../../../src/game/v2/config/catalog';
import type { GameEventV2 } from '../../../src/game/v2/domain/event';
import type { GameStateV2 } from '../../../src/game/v2/domain/state';
import { applyActionV2, DECK_SIZE_V2 } from '../../../src/game/v2/engine/apply';
import { validateStateV2 } from '../../../src/game/v2/engine/validate';
import { legalPlaysOfCardV2 } from '../../../src/game/v2/legal/enumerate';
import { previewPlayV2 } from '../../../src/game/v2/legal/preview';
import {
  R,
  apply,
  arrange,
  at,
  defScene,
  handCard,
  hpOf,
  kingsAt,
  must,
  play,
  reject,
  unit,
  withHp,
  withShield,
} from './helpers';

const run = (s: GameStateV2, input: unknown): { state: GameStateV2; events: GameEventV2[] } => {
  const r = applyActionV2(s, R, input);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return { state: r.state, events: [...r.events] };
};
const types = (events: readonly GameEventV2[]) => events.map((e) => e.type);
const shieldOf = (s: GameStateV2, id: string) => s.units.find((u) => u.id === id)?.shield;
const stepsOf = (s: GameStateV2, input: unknown) => {
  const p = previewPlayV2(s, R, input);
  if (!p.ok || p.kind !== 'DETERMINISTIC') throw new Error('expected a deterministic preview');
  return p.steps.map((x) => `${x.effect}:${x.outcome}`);
};
function expectPaidOnce(before: GameStateV2, after: GameStateV2, kind: CardIdV2): void {
  const seat = before.turn.activeSeat;
  const b = before.players[seat];
  const a = after.players[seat];
  expect(b.currentAP - a.currentAP).toBe(CARD_CATALOG_V2[kind].ap);
  expect(a.discardPile.length).toBe(b.discardPile.length + 1);
  expect(a.discardPile.at(-1)?.definitionId).toBe(kind);
}
const endTurn = (s: GameStateV2) => run(s, { type: 'END_TURN', seat: s.turn.activeSeat });

describe('V2-C.2 defense cards', () => {
  const board = () => [
    ...kingsAt(),
    unit('I0', 0, 'INFANTRY', 3, 3, 1),
    unit('A0', 0, 'ARCHER', 1, 1),
    unit('C0', 0, 'CAVALRY', 5, 2, 2),
    unit('I1', 1, 'INFANTRY', 3, 4, 3),
  ];

  it('RESCUE (OD-14): up to 2 HP, capped at max HP; explicit UNIT_HEALED; not progress', () => {
    const s = defScene(board(), ['RESCUE']);
    const r = run(s, play(s, 0, 'RESCUE', { unitId: 'I0' }));
    expect(hpOf(r.state, 'I0')).toBe(3);
    expect(r.events.find((e) => e.type === 'UNIT_HEALED')).toEqual({
      type: 'UNIT_HEALED',
      unitId: 'I0',
      amount: 2,
      hp: 3,
    });
    expectPaidOnce(s, r.state, 'RESCUE');
    expect(r.state.turn.hadProgressThisTurn).toBe(false); // healing is not HP loss
    // capped: cavalry 2/3 → 3, amount 1 (preview shows the real amount)
    const capped = play(s, 0, 'RESCUE', { unitId: 'C0' });
    const p = previewPlayV2(s, R, capped);
    expect(
      p.ok && p.kind === 'DETERMINISTIC' && p.events.find((e) => e.type === 'UNIT_HEALED'),
    ).toMatchObject({ amount: 1, hp: 3 });
    expect(hpOf(apply(s, capped), 'C0')).toBe(3);
  });

  it('RESCUE: the king can be healed; full-HP, enemy and dead / unknown targets are rejected', () => {
    const k = defScene(
      [withHp(unit('K0', 0, 'KING', 3, 0), 2), unit('K1', 1, 'KING', 3, 6)],
      ['RESCUE'],
    );
    expect(hpOf(apply(k, play(k, 0, 'RESCUE', { unitId: 'K0' })), 'K0')).toBe(4);
    const s = defScene(board(), ['RESCUE']);
    expect(reject(s, play(s, 0, 'RESCUE', { unitId: 'A0' }))).toBe('TARGET_AT_FULL_HP');
    expect(reject(s, play(s, 0, 'RESCUE', { unitId: 'I1' }))).toBe('UNIT_NOT_OWNED');
    expect(reject(s, play(s, 0, 'RESCUE', { unitId: 'GONE' }))).toBe('UNIT_NOT_FOUND');
    expect(reject(s, play(s, 0, 'RESCUE', { unitId: 'I0', extra: 1 }))).toBe('INVALID_CARD_PARAMS');
    // the legal enumeration offers exactly the damaged own units
    const plays = legalPlaysOfCardV2(s, R, 0, handCard(s, 0, 'RESCUE'));
    expect(plays.map((x) => (x.action.params as { unitId: string }).unitId)).toEqual(['I0', 'C0']);
  });

  it('IRON_WALL: every living own unit max(shield, 1); never stacks; expires at own next turn', () => {
    const units = board().map((u) => (u.id === 'A0' ? withShield(u, 2) : u));
    const s = defScene(units, ['IRON_WALL']);
    const r = run(s, play(s, 0, 'IRON_WALL', {}));
    expect(['K0', 'I0', 'A0', 'C0'].map((id) => shieldOf(r.state, id))).toEqual([1, 1, 2, 1]);
    expect(shieldOf(r.state, 'I1')).toBe(0);
    expect(r.events.filter((e) => e.type === 'SHIELD_GAINED')).toHaveLength(4);
    expectPaidOnce(s, r.state, 'IRON_WALL');
    // the shields survive the opponent's turn and expire at seat 0's next TURN_START
    const t1 = endTurn(r.state);
    expect(shieldOf(t1.state, 'I0')).toBe(1);
    const t2 = endTurn(t1.state);
    expect(shieldOf(t2.state, 'I0')).toBe(0);
    expect(t2.events.find((e) => e.type === 'SHIELDS_EXPIRED')).toMatchObject({ seat: 0 });
  });

  it('STRONGHOLD: one non-king own unit gets shield 3 (max shield invariant = 3)', () => {
    const s = defScene(board(), ['STRONGHOLD']);
    const r = run(s, play(s, 0, 'STRONGHOLD', { unitId: 'A0' }));
    expect(shieldOf(r.state, 'A0')).toBe(3);
    expectPaidOnce(s, r.state, 'STRONGHOLD');
    for (const id of ['I0', 'C0']) {
      expect(shieldOf(apply(s, play(s, 0, 'STRONGHOLD', { unitId: id })), id)).toBe(3);
    }
    expect(reject(s, play(s, 0, 'STRONGHOLD', { unitId: 'K0' }))).toBe('WRONG_UNIT_TYPE');
    expect(validateStateV2(r.state, R, DECK_SIZE_V2)).toEqual([]);
    const four = {
      ...r.state,
      units: r.state.units.map((u) => (u.id === 'A0' ? withShield(u, 4) : u)),
    };
    expect(validateStateV2(four, R, DECK_SIZE_V2).join()).toContain('shield');
  });

  it('STRONGHOLD: auto-redrawn when only the king is left; one already in hand is kept', () => {
    let s = defScene([...kingsAt(), unit('I1', 1, 'INFANTRY', 3, 4)], ['STRONGHOLD']);
    s = arrange(s, 0, { hand: ['STRONGHOLD'], deckTop: ['STRONGHOLD', 'ATTACK', 'ATTACK'] });
    const t1 = endTurn(s);
    const t2 = endTurn(t1.state);
    const auto = t2.events.find((e) => e.type === 'CARD_AUTO_DISCARDED');
    expect(auto).toMatchObject({ seat: 0, reason: 'REQUIRED_UNIT_TYPE_MISSING' });
    expect(auto?.type === 'CARD_AUTO_DISCARDED' && auto.card.definitionId).toBe('STRONGHOLD');
    const hand = t2.state.players[0].hand.map((c) => c.definitionId);
    expect(hand.filter((k) => k === 'STRONGHOLD')).toHaveLength(1); // the old one, not replaced
    expect(hand.filter((k) => k === 'ATTACK').length).toBeGreaterThan(0);
    // the kept one has no legal declaration (no non-king unit)
    expect(legalPlaysOfCardV2(t2.state, R, 0, handCard(t2.state, 0, 'STRONGHOLD'))).toEqual([]);
  });
});

describe('V2-C.2 tactics cards', () => {
  it('HIT_AND_RUN: attack, then a standard move on the board after the attack', () => {
    const units = [...kingsAt(), unit('I0', 0, 'INFANTRY', 3, 3), unit('I1', 1, 'INFANTRY', 3, 4)];
    const s = defScene(units, ['HIT_AND_RUN']);
    const a = play(s, 0, 'HIT_AND_RUN', {
      unitId: 'I0',
      targetId: 'I1',
      destination: { x: 2, y: 3 },
    });
    const r = run(s, a);
    expect(types(r.events)).toEqual([
      'CARD_PLAYED',
      'UNIT_ATTACKED',
      'UNIT_MOVED',
      'CARD_RESOLVED',
    ]);
    expect([hpOf(r.state, 'I1'), at(r.state, 'I0')]).toEqual([3, { x: 2, y: 3 }]);
    expectPaidOnce(s, r.state, 'HIT_AND_RUN');
    // the move is any standard move, not only a retreat (sideways / forward allowed)
    expect(
      at(
        apply(
          s,
          play(s, 0, 'HIT_AND_RUN', { unitId: 'I0', targetId: 'I1', destination: { x: 4, y: 3 } }),
        ),
        'I0',
      ),
    ).toEqual({ x: 4, y: 3 });
    // the 2nd step is mandatory unless the attack wins, and must be legal (whole-card rollback)
    expect(
      reject(s, play(s, 0, 'HIT_AND_RUN', { unitId: 'I0', targetId: 'I1', destination: null })),
    ).toBe('INCOMPLETE_DECLARATION');
    expect(
      reject(
        s,
        play(s, 0, 'HIT_AND_RUN', { unitId: 'I0', targetId: 'I1', destination: { x: 4, y: 4 } }),
      ),
    ).toBe('ILLEGAL_DESTINATION');
    expect(
      reject(
        s,
        play(s, 0, 'HIT_AND_RUN', { unitId: 'I0', targetId: 'I1', destination: { x: 3, y: 4 } }),
      ),
    ).toBe(
      'DESTINATION_OCCUPIED', // I1 survived the hit
    );
    expect(
      reject(
        s,
        play(s, 0, 'HIT_AND_RUN', { unitId: 'I0', targetId: 'K1', destination: { x: 2, y: 3 } }),
      ),
    ).toBe('TARGET_OUT_OF_RANGE');
    expect(reject(s, play(s, 0, 'HIT_AND_RUN', { unitId: 'I0', targetId: 'I1' }))).toBe(
      'INVALID_CARD_PARAMS',
    );
  });

  it('HIT_AND_RUN: may enter the cell the killed target left; may capture the base', () => {
    const units = [
      ...kingsAt([3, 0], [0, 6]),
      unit('I0', 0, 'INFANTRY', 3, 3),
      unit('I1', 1, 'INFANTRY', 3, 4, 1),
    ];
    const s = defScene(units, ['HIT_AND_RUN']);
    const r = apply(
      s,
      play(s, 0, 'HIT_AND_RUN', { unitId: 'I0', targetId: 'I1', destination: { x: 3, y: 4 } }),
    );
    expect([hpOf(r, 'I1'), at(r, 'I0')]).toEqual([undefined, { x: 3, y: 4 }]);
    const b = defScene(
      [...kingsAt([3, 0], [0, 6]), unit('I0', 0, 'INFANTRY', 3, 5), unit('A1', 1, 'ARCHER', 4, 5)],
      ['HIT_AND_RUN'],
    );
    const won = apply(
      b,
      play(b, 0, 'HIT_AND_RUN', { unitId: 'I0', targetId: 'A1', destination: { x: 3, y: 6 } }),
    );
    expect(won.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
  });

  it('HIT_AND_RUN: a decapitating attack ends the card (destination must be null)', () => {
    const units = [
      unit('K0', 0, 'KING', 3, 0),
      withHp(unit('K1', 1, 'KING', 3, 4), 1),
      unit('I0', 0, 'INFANTRY', 3, 3),
    ];
    const s = defScene(units, ['HIT_AND_RUN']);
    expect(
      reject(
        s,
        play(s, 0, 'HIT_AND_RUN', { unitId: 'I0', targetId: 'K1', destination: { x: 2, y: 3 } }),
      ),
    ).toBe('TRAILING_AFTER_VICTORY');
    const won = apply(
      s,
      play(s, 0, 'HIT_AND_RUN', { unitId: 'I0', targetId: 'K1', destination: null }),
    );
    expect(won.result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
    expect(at(won, 'I0')).toEqual({ x: 3, y: 3 });
  });

  it('VALOR (OD-15): grants a public status; a unit that already has it cannot get it again', () => {
    const units = [...kingsAt(), unit('I0', 0, 'INFANTRY', 3, 3), unit('I1', 1, 'INFANTRY', 3, 4)];
    const s = defScene(units, ['VALOR', 'VALOR']);
    const r = run(s, play(s, 0, 'VALOR', { unitId: 'I0' }));
    expect(r.state.statuses).toEqual([
      { kind: 'VALOR', unitId: 'I0', seat: 0, grantedOnTurn: s.turn.turnNumber },
    ]);
    expect(r.events.filter((e) => e.type === 'VALOR_GAINED')).toEqual([
      { type: 'VALOR_GAINED', unitId: 'I0' },
    ]);
    expectPaidOnce(s, r.state, 'VALOR');
    expect(reject(r.state, play(r.state, 0, 'VALOR', { unitId: 'I0' }))).toBe(
      'STATUS_ALREADY_ACTIVE',
    );
    const k = apply(r.state, play(r.state, 0, 'VALOR', { unitId: 'K0' }));
    expect(k.statuses.map((x) => x.unitId)).toEqual(['I0', 'K0']);
    expect(reject(s, play(s, 0, 'VALOR', { unitId: 'I1' }))).toBe('UNIT_NOT_OWNED');
    // the enumeration never offers the unit that already has VALOR
    const left = legalPlaysOfCardV2(r.state, R, 0, handCard(r.state, 0, 'VALOR'));
    expect(left.map((x) => (x.action.params as { unitId: string }).unitId)).toEqual(['K0']);
  });

  it('CHAIN_ATTACK (OD-10): the same unit attacks twice, same or different targets', () => {
    const units = [
      ...kingsAt(),
      unit('I0', 0, 'INFANTRY', 3, 3),
      unit('I1', 1, 'INFANTRY', 3, 4),
      unit('A1', 1, 'ARCHER', 4, 3),
    ];
    const s = defScene(units, ['CHAIN_ATTACK']);
    const same = run(s, play(s, 0, 'CHAIN_ATTACK', { unitId: 'I0', targetIds: ['I1', 'I1'] }));
    expect(hpOf(same.state, 'I1')).toBe(2);
    expect(types(same.events).filter((t) => t === 'UNIT_ATTACKED')).toHaveLength(2);
    expectPaidOnce(s, same.state, 'CHAIN_ATTACK');
    const diff = apply(s, play(s, 0, 'CHAIN_ATTACK', { unitId: 'I0', targetIds: ['I1', 'A1'] }));
    expect([hpOf(diff, 'I1'), hpOf(diff, 'A1')]).toEqual([3, 1]);
    expect(reject(s, play(s, 0, 'CHAIN_ATTACK', { unitId: 'I0', targetIds: ['I1'] }))).toBe(
      'INCOMPLETE_DECLARATION',
    );
    expect(reject(s, play(s, 0, 'CHAIN_ATTACK', { unitId: 'I0', targetIds: ['I1', 'K1'] }))).toBe(
      'TARGET_OUT_OF_RANGE',
    );
    for (const targetIds of [[], ['I1', 'I1', 'I1'], 'I1', ['I1', 7]]) {
      expect(reject(s, play(s, 0, 'CHAIN_ATTACK', { unitId: 'I0', targetIds }))).toBe(
        'INVALID_CARD_PARAMS',
      );
    }
  });

  it('CHAIN_ATTACK: the first hit affects the second; a dead 2nd target cancels; decapitation stops', () => {
    // first hit is fully absorbed by the shield, the second reaches HP
    const sh = defScene(
      [
        ...kingsAt(),
        unit('I0', 0, 'INFANTRY', 3, 3),
        withShield(unit('I1', 1, 'INFANTRY', 3, 4), 1),
      ],
      ['CHAIN_ATTACK'],
    );
    const r = run(sh, play(sh, 0, 'CHAIN_ATTACK', { unitId: 'I0', targetIds: ['I1', 'I1'] }));
    expect(r.events.flatMap((e) => (e.type === 'UNIT_ATTACKED' ? [e.hpLoss] : []))).toEqual([0, 1]);
    // the target dies on hit 1 → hit 2 on it is cancelled (B) — another target is still hit
    const units = [
      ...kingsAt(),
      unit('I0', 0, 'INFANTRY', 3, 3),
      unit('I1', 1, 'INFANTRY', 3, 4, 1),
      unit('A1', 1, 'ARCHER', 4, 3),
    ];
    const s = defScene(units, ['CHAIN_ATTACK']);
    const ghost = play(s, 0, 'CHAIN_ATTACK', { unitId: 'I0', targetIds: ['I1', 'I1'] });
    expect(stepsOf(s, ghost)).toEqual(['ATTACK:EXECUTED', 'ATTACK:CANCELLED']);
    expect(types(run(s, ghost).events)).toContain('ATTACK_CANCELLED');
    expect(
      hpOf(apply(s, play(s, 0, 'CHAIN_ATTACK', { unitId: 'I0', targetIds: ['I1', 'A1'] })), 'A1'),
    ).toBe(1);
    const k = defScene(
      [
        unit('K0', 0, 'KING', 3, 0),
        withHp(unit('K1', 1, 'KING', 3, 4), 1),
        unit('I0', 0, 'INFANTRY', 3, 3),
        unit('A1', 1, 'ARCHER', 4, 3),
      ],
      ['CHAIN_ATTACK'],
    );
    expect(reject(k, play(k, 0, 'CHAIN_ATTACK', { unitId: 'I0', targetIds: ['K1', 'A1'] }))).toBe(
      'TRAILING_AFTER_VICTORY',
    );
    const won = apply(k, play(k, 0, 'CHAIN_ATTACK', { unitId: 'I0', targetIds: ['K1'] }));
    expect([won.result?.kind, hpOf(won, 'A1')]).toEqual(['WIN', 2]);
    // the king may chain-attack too
    const kk = defScene(
      [unit('K0', 0, 'KING', 3, 3), unit('K1', 1, 'KING', 3, 6), unit('I1', 1, 'INFANTRY', 3, 4)],
      ['CHAIN_ATTACK'],
    );
    expect(
      hpOf(apply(kk, play(kk, 0, 'CHAIN_ATTACK', { unitId: 'K0', targetIds: ['I1', 'I1'] })), 'I1'),
    ).toBe(2);
    expect(must(won.result)).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
  });
});

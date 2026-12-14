import { describe, expect, it } from 'vitest';
import {
  CARD_IDS_V2,
  IMPLEMENTED_CARD_IDS_V2,
  type CardIdV2,
} from '../../../src/game/v2/config/card-ids';
import { getCardDefinitionV2 } from '../../../src/game/v2/cards/registry';
import type { GameStateV2 } from '../../../src/game/v2/domain/state';
import { applyActionV2, applyTimeoutV2 } from '../../../src/game/v2/engine/apply';
import { enumerateLegalPlaysV2 } from '../../../src/game/v2/legal/enumerate';
import {
  R,
  apply,
  arrange,
  at,
  battle,
  endTurn,
  hpOf,
  play,
  reject,
  unit,
  withAP,
  withUnits,
  must,
} from './helpers';

/** Seat 0 to move with `ap` AP and the given hand on a custom board. */
function scene(units: ReturnType<typeof unit>[], hand: CardIdV2[], ap = 10): GameStateV2 {
  let s = withUnits(battle(), units);
  s = arrange(s, 0, { hand });
  return withAP(s, 0, ap, Math.max(ap, 1));
}
const kings = [unit('K0', 0, 'KING', 3, 0), unit('K1', 1, 'KING', 3, 6)];

describe('V2-B core cards', () => {
  it('registry: exactly the 31 implemented cards have definitions; the other 5 do not', () => {
    const defined = CARD_IDS_V2.filter((id) => getCardDefinitionV2(id) !== null);
    expect(defined).toEqual(
      [...IMPLEMENTED_CARD_IDS_V2].sort((a, b) => CARD_IDS_V2.indexOf(a) - CARD_IDS_V2.indexOf(b)),
    );
    expect(CARD_IDS_V2).toHaveLength(36);
    expect(defined).toHaveLength(31);
  });

  it('MOBILIZE: standard move; the same unit can act again through another card', () => {
    let s = scene(
      [...kings, unit('I0', 0, 'INFANTRY', 3, 2), unit('C0', 0, 'CAVALRY', 0, 2)],
      ['MOBILIZE', 'MOBILIZE', 'MOBILIZE'],
    );
    s = apply(s, play(s, 0, 'MOBILIZE', { unitId: 'I0', destination: { x: 3, y: 3 } }));
    s = apply(s, play(s, 0, 'MOBILIZE', { unitId: 'I0', destination: { x: 3, y: 4 } }));
    expect(at(s, 'I0')).toEqual({ x: 3, y: 4 });
    expect(
      reject(s, play(s, 0, 'MOBILIZE', { unitId: 'I0', destination: { x: 3.5, y: 5 } })),
    ).not.toBe('');
    expect(reject(s, play(s, 0, 'MOBILIZE', { unitId: 'I0', destination: { x: 4, y: 5 } }))).toBe(
      'ILLEGAL_DESTINATION',
    );
    s = apply(s, play(s, 0, 'MOBILIZE', { unitId: 'C0', destination: { x: 0, y: 4 } })); // cavalry 1–2
    expect(at(s, 'C0')).toEqual({ x: 0, y: 4 });
  });

  it('GALLOP: cavalry straight 1–4, stops at the first enemy ZoC cell; other units refused', () => {
    const s = scene(
      [
        ...kings,
        unit('C0', 0, 'CAVALRY', 0, 1),
        unit('I0', 0, 'INFANTRY', 4, 1),
        unit('I1', 1, 'INFANTRY', 1, 4),
      ],
      ['GALLOP'],
    );
    expect(reject(s, play(s, 0, 'GALLOP', { unitId: 'C0', destination: { x: 0, y: 5 } }))).toBe(
      'ZOC_VIOLATION',
    );
    const ok = apply(s, play(s, 0, 'GALLOP', { unitId: 'C0', destination: { x: 0, y: 4 } }));
    expect(at(ok, 'C0')).toEqual({ x: 0, y: 4 });
    expect(reject(s, play(s, 0, 'GALLOP', { unitId: 'I0', destination: { x: 4, y: 2 } }))).toBe(
      'WRONG_UNIT_TYPE',
    );
  });

  it('RETREAT (OD-01): any adjacent cell (8 directions) that gets closer to the own base', () => {
    const s = scene([...kings, unit('A0', 0, 'ARCHER', 5, 3)], ['RETREAT']);
    // an archer may retreat orthogonally (not its standard diagonal move)
    expect(
      at(apply(s, play(s, 0, 'RETREAT', { unitId: 'A0', destination: { x: 5, y: 2 } })), 'A0'),
    ).toEqual({ x: 5, y: 2 });
    expect(
      at(apply(s, play(s, 0, 'RETREAT', { unitId: 'A0', destination: { x: 4, y: 2 } })), 'A0'),
    ).toEqual({ x: 4, y: 2 });
    expect(reject(s, play(s, 0, 'RETREAT', { unitId: 'A0', destination: { x: 6, y: 3 } }))).toBe(
      'NOT_CLOSER_TO_BASE',
    );
    expect(reject(s, play(s, 0, 'RETREAT', { unitId: 'A0', destination: { x: 5, y: 1 } }))).toBe(
      'NOT_ADJACENT',
    );
  });

  it('ATTACK / ASSAULT: base damage + counter + card bonus; range, ownership and AP checks', () => {
    const s = scene(
      [
        ...kings,
        unit('A0', 0, 'ARCHER', 3, 2),
        unit('I1', 1, 'INFANTRY', 3, 4),
        unit('I0', 0, 'INFANTRY', 0, 1),
      ],
      ['ATTACK', 'ASSAULT'],
      2,
    );
    expect(hpOf(apply(s, play(s, 0, 'ATTACK', { attackerId: 'A0', targetId: 'I1' })), 'I1')).toBe(
      2,
    ); // 1 + counter
    expect(hpOf(apply(s, play(s, 0, 'ASSAULT', { attackerId: 'A0', targetId: 'I1' })), 'I1')).toBe(
      1,
    ); // + card bonus
    expect(reject(s, play(s, 0, 'ATTACK', { attackerId: 'I0', targetId: 'I1' }))).toBe(
      'TARGET_OUT_OF_RANGE',
    );
    expect(reject(s, play(s, 0, 'ATTACK', { attackerId: 'A0', targetId: 'I0' }))).toBe(
      'FRIENDLY_TARGET',
    );
    expect(reject(s, play(s, 0, 'ATTACK', { attackerId: 'I1', targetId: 'A0' }))).toBe(
      'UNIT_NOT_OWNED',
    );
    const low = withAP(s, 0, 1, 1);
    expect(reject(low, play(low, 0, 'ASSAULT', { attackerId: 'A0', targetId: 'I1' }))).toBe(
      'INSUFFICIENT_AP',
    );
  });

  describe('PINCER', () => {
    const board = (targetHp: number, targetType: 'INFANTRY' | 'KING' = 'INFANTRY') =>
      scene(
        [
          unit('K0', 0, 'KING', 0, 0),
          targetType === 'KING'
            ? unit('K1', 1, 'KING', 3, 4, targetHp)
            : unit('K1', 1, 'KING', 6, 6),
          unit('I0', 0, 'INFANTRY', 3, 3),
          unit('A0', 0, 'ARCHER', 1, 4),
          unit('X0', 0, 'INFANTRY', 6, 1),
          ...(targetType === 'KING' ? [] : [unit('T1', 1, 'INFANTRY', 3, 4, targetHp)]),
        ],
        ['PINCER'],
      );
    const T = (k: 'KING' | 'INFANTRY') => (k === 'KING' ? 'K1' : 'T1');

    it('A: two attacks on the same target', () => {
      const s = board(4);
      const r = apply(s, play(s, 0, 'PINCER', { attackerIds: ['I0', 'A0'], targetId: 'T1' }));
      expect(hpOf(r, 'T1')).toBe(1); // 1 + archer→infantry 2
    });

    it('B: an early kill cancels the second blow after ghost-target validation', () => {
      const s = board(1);
      const r = applyActionV2(
        s,
        R,
        play(s, 0, 'PINCER', { attackerIds: ['I0', 'A0'], targetId: 'T1' }),
      );
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(hpOf(r.state, 'T1')).toBeUndefined();
      expect(r.events.filter((e) => e.type === 'UNIT_ATTACKED')).toHaveLength(1);
      expect(r.events.some((e) => e.type === 'ATTACK_CANCELLED')).toBe(true);
      // the cancelled attacker must still have been able to hit the target
      expect(reject(s, play(s, 0, 'PINCER', { attackerIds: ['I0', 'X0'], targetId: 'T1' }))).toBe(
        'TARGET_OUT_OF_RANGE',
      );
    });

    it('C: a first blow that kills the king is a terminal prefix [a1]', () => {
      const s = board(1, 'KING');
      const r = apply(s, play(s, 0, 'PINCER', { attackerIds: ['I0'], targetId: T('KING') }));
      expect(r.result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
      expect(reject(s, play(s, 0, 'PINCER', { attackerIds: ['I0', 'A0'], targetId: 'K1' }))).toBe(
        'TRAILING_AFTER_VICTORY',
      );
      const t = board(4);
      expect(reject(t, play(t, 0, 'PINCER', { attackerIds: ['I0'], targetId: 'T1' }))).toBe(
        'INCOMPLETE_DECLARATION',
      );
      expect(reject(t, play(t, 0, 'PINCER', { attackerIds: ['I0', 'I0'], targetId: 'T1' }))).toBe(
        'DUPLICATE_UNIT',
      );
    });
  });

  describe('FIRST_STRIKE', () => {
    const s = scene(
      [
        unit('K0', 0, 'KING', 3, 0),
        unit('K1', 1, 'KING', 0, 6),
        unit('C0', 0, 'CAVALRY', 3, 4),
        unit('I0', 0, 'INFANTRY', 5, 2),
        unit('C1', 1, 'CAVALRY', 5, 4),
      ],
      ['FIRST_STRIKE'],
    );
    // enemy base stays at (3,6) (the battle's base), now empty
    it('A: move then attack', () => {
      const r = apply(
        s,
        play(s, 0, 'FIRST_STRIKE', { unitId: 'I0', destination: { x: 5, y: 3 }, targetId: 'C1' }),
      );
      expect(at(r, 'I0')).toEqual({ x: 5, y: 3 });
      expect(hpOf(r, 'C1')).toBe(1); // infantry→cavalry counter
    });
    it('C: a move that captures the base needs targetId null and plays no attack', () => {
      const r = applyActionV2(
        s,
        R,
        play(s, 0, 'FIRST_STRIKE', { unitId: 'C0', destination: { x: 3, y: 6 }, targetId: null }),
      );
      expect(r.ok && r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
      expect(r.ok && r.events.some((e) => e.type === 'UNIT_ATTACKED')).toBe(false);
      expect(
        reject(
          s,
          play(s, 0, 'FIRST_STRIKE', { unitId: 'C0', destination: { x: 3, y: 6 }, targetId: 'C1' }),
        ),
      ).toBe('TRAILING_AFTER_VICTORY');
    });
    it('null / missing target without a victory is refused', () => {
      expect(
        reject(
          s,
          play(s, 0, 'FIRST_STRIKE', { unitId: 'I0', destination: { x: 5, y: 3 }, targetId: null }),
        ),
      ).toBe('INCOMPLETE_DECLARATION');
      expect(
        reject(s, play(s, 0, 'FIRST_STRIKE', { unitId: 'I0', destination: { x: 5, y: 3 } })),
      ).toBe('INVALID_CARD_PARAMS');
      expect(
        reject(
          s,
          play(s, 0, 'FIRST_STRIKE', { unitId: 'I0', destination: { x: 4, y: 2 }, targetId: 'C1' }),
        ),
      ).toBe('TARGET_OUT_OF_RANGE');
    });
  });

  it("FORTIFY / PROTECT_KING: non-stacking shields that expire at the owner's next turn start", () => {
    let s = scene(
      [
        ...kings,
        unit('I0', 0, 'INFANTRY', 3, 3),
        unit('A0', 0, 'ARCHER', 1, 1),
        unit('A1', 1, 'ARCHER', 3, 5),
      ],
      ['FORTIFY', 'PROTECT_KING'],
    );
    expect(reject(s, play(s, 0, 'FORTIFY', { unitId: 'A0' }))).toBe('WRONG_UNIT_TYPE');
    s = apply(s, play(s, 0, 'FORTIFY', { unitId: 'I0' }));
    s = apply(s, play(s, 0, 'PROTECT_KING', {}));
    expect(s.units.find((u) => u.id === 'I0')?.shield).toBe(2);
    expect(s.units.find((u) => u.id === 'K0')?.shield).toBe(2);
    s = endTurn(s); // seat 1's turn: shields still up
    expect(s.units.find((u) => u.id === 'I0')?.shield).toBe(2);
    s = endTurn(s); // seat 0's turn starts: expired
    expect(s.units.find((u) => u.id === 'I0')?.shield).toBe(0);
  });

  it('a shield absorbs before HP', () => {
    let s = scene(
      [...kings, unit('I0', 0, 'INFANTRY', 3, 3), unit('I1', 1, 'INFANTRY', 3, 4)],
      ['FORTIFY'],
    );
    s = endTurn(apply(s, play(s, 0, 'FORTIFY', { unitId: 'I0' })));
    s = arrange(s, 1, { hand: ['ASSAULT'] });
    s = withAP(s, 1, 2, 2);
    s = apply(s, play(s, 1, 'ASSAULT', { attackerId: 'I1', targetId: 'I0' }));
    expect(s.units.find((u) => u.id === 'I0')).toMatchObject({ hp: 4, shield: 0 });
  });
});

describe('V2-B rules around cards', () => {
  it('free movement / attack / V1 actions do not exist in v2.0', () => {
    const s = battle();
    expect(
      reject(s, { type: 'BASIC_MOVE', seat: 0, unitId: 'I0', destination: { x: 3, y: 2 } }),
    ).toBe('ACTION_NOT_IN_RULESET');
    expect(reject(s, { type: 'BASIC_ATTACK', seat: 0, unitId: 'I0', targetId: 'I1' })).toBe(
      'ACTION_NOT_IN_RULESET',
    );
    expect(reject(s, { type: 'TACTICAL_CONVERSION', seat: 0, cardInstanceId: 'x' })).toBe(
      'ACTION_NOT_IN_RULESET',
    );
    // a V1-shaped PLAY_CARD (with `mode`) is malformed in V2
    const c = must(s.players[0].hand[0]);
    expect(
      reject(s, {
        type: 'PLAY_CARD',
        seat: 0,
        cardInstanceId: c.id,
        mode: 'EXCLUSIVE',
        params: {},
      }),
    ).toBe('MALFORMED_ACTION');
  });

  it('a rejected play rolls back everything (AP, cards, RNG, version, AFK, events)', () => {
    let s = scene([...kings, unit('I0', 0, 'INFANTRY', 3, 3)], ['ATTACK', 'MILITARY_ORDER']);
    s = { ...s, players: [{ ...s.players[0], consecutiveAfkTimeouts: 2 }, s.players[1]] };
    const r = applyActionV2(s, R, play(s, 0, 'ATTACK', { attackerId: 'I0', targetId: 'K1' }));
    expect(r.ok).toBe(false);
    expect(s.players[0]).toMatchObject({ consecutiveAfkTimeouts: 2, currentAP: 10 });
    expect(s.players[0].hand).toHaveLength(2);
    // and a successful one resets AFK and bumps the version once
    const ok = apply(s, play(s, 0, 'MILITARY_ORDER', {}));
    expect(ok.players[0].consecutiveAfkTimeouts).toBe(0);
    expect(ok.stateVersion).toBe(s.stateVersion + 1);
  });

  it('unimplemented cards: CARD_NOT_IMPLEMENTED and never enumerated', () => {
    let s = scene([...kings, unit('I0', 0, 'INFANTRY', 3, 3)], ['ATTACK']);
    const p = s.players[0];
    const forged = { id: must(p.hand[0]).id, definitionId: 'LIGHTNING' as const };
    s = { ...s, players: [{ ...p, hand: [forged] }, s.players[1]] };
    expect(
      reject(s, {
        type: 'PLAY_CARD',
        seat: 0,
        cardInstanceId: forged.id,
        params: { unitId: 'I0' },
      }),
    ).toBe('CARD_NOT_IMPLEMENTED');
    expect(enumerateLegalPlaysV2(s, R, 0)).toEqual([]);
  });

  it('F12: stale turn, wrong player, gone card, stale version, finished game', () => {
    let s = scene([...kings, unit('I0', 0, 'INFANTRY', 3, 3)], ['MOBILIZE', 'MOBILIZE']);
    const a = play(s, 0, 'MOBILIZE', { unitId: 'I0', destination: { x: 3, y: 4 } });
    expect(reject(s, { ...a, seat: 1 })).toBe('NOT_YOUR_TURN');
    expect(reject(s, { ...a, expectedStateVersion: s.stateVersion + 1 })).toBe(
      'STALE_STATE_VERSION',
    );
    const next = apply(s, { ...a, expectedStateVersion: s.stateVersion });
    expect(reject(next, a)).toBe('CARD_NOT_IN_HAND'); // that instance was played
    const old = { type: 'TIMEOUT', matchId: s.matchId, turnNumber: s.turn.turnNumber - 1, seat: 1 };
    const t = applyTimeoutV2(next, R, old);
    expect(t.ok ? null : t.error.code).toBe('STALE_TIMEOUT');
    s = apply(next, { type: 'SURRENDER', seat: 1 }); // the non-active seat may surrender
    expect(s.result).toEqual({ kind: 'WIN', winner: 0, reason: 'SURRENDER' });
    expect(reject(s, { type: 'END_TURN', seat: 0 })).toBe('GAME_FINISHED');
  });

  it('AFK: three idle timeouts lose; an action resets the count', () => {
    let s = battle();
    for (let i = 0; i < 5; i += 1) {
      const r = applyTimeoutV2(s, R, {
        type: 'TIMEOUT',
        matchId: s.matchId,
        turnNumber: s.turn.turnNumber,
        seat: s.turn.activeSeat,
      });
      if (!r.ok) throw new Error(r.error.code);
      s = r.state;
    }
    expect(s.result).toEqual({ kind: 'WIN', winner: 1, reason: 'AFK' });
    expect(applyTimeoutV2(s, R, { type: 'TIMEOUT' }).ok).toBe(false);
  });

  it('draws: 20 turns without progress (OD-23)', () => {
    let s = battle();
    for (let i = 0; i < 25 && s.result === null; i += 1) s = endTurn(s);
    expect(s.result).toEqual({ kind: 'DRAW', reason: 'DRAW_NO_PROGRESS' });
    expect(s.turn.turnNumber).toBe(20);
  });

  it('lone king (OD-21): killing the last non-king unit starts a 5-own-turn countdown', () => {
    let s = scene(
      [...kings, unit('A0', 0, 'ARCHER', 3, 2), unit('I1', 1, 'INFANTRY', 3, 4, 1)],
      ['ATTACK'],
    );
    s = apply(s, play(s, 0, 'ATTACK', { attackerId: 'A0', targetId: 'I1' }));
    expect(s.loneKing.deadline[1]).toBe(2 + 2 * 4);
    for (let i = 0; i < 12 && s.result === null; i += 1) s = endTurn(s);
    expect(s.result).toEqual({ kind: 'WIN', winner: 0, reason: 'LONE_KING_TIMEOUT' });
  });
});

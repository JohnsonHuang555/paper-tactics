import { describe, it, expect } from 'vitest';
import type { Unit } from '../../../src/game/domain/unit';
import type { CardIdV2 } from '../../../src/game/v2/config/card-ids';
import { CARD_CATALOG_V2 } from '../../../src/game/v2/config/catalog';
import { V2_BALANCED, deckCardIds } from '../../../src/game/v2/config/decks';
import type { GameStateV2 } from '../../../src/game/v2/domain/state';
import { projectEventV2 } from '../../../src/game/v2/domain/event';
import { applyActionV2, applyTimeoutV2, createBattleV2 } from '../../../src/game/v2/engine/apply';
import { validateStateV2, cardConservationIssues } from '../../../src/game/v2/engine/validate';
import { legalPlaysOfCardV2, enumerateLegalPlaysV2 } from '../../../src/game/v2/legal/enumerate';
import { nextChoicesV2 } from '../../../src/game/v2/legal/next-choices';
import { previewPlayV2 } from '../../../src/game/v2/legal/preview';
import {
  R,
  apply,
  arrange,
  checkQueryTree,
  endTurn,
  handCard,
  hpOf,
  kingsAt,
  must,
  play,
  reject,
  standardSetup,
  unit,
  withAP,
  withHp,
  withShield,
  withUnits,
} from './helpers';

const disasters: CardIdV2[] = ['LIGHTNING', 'HEAVENLY_FIRE', 'EARTHQUAKE', 'FOG', 'FROST'];
const a = unit('A', 1, 'ARCHER', 0, 0);
const i = unit('I', 0, 'INFANTRY', 0, 1);
const b = unit('B', 1, 'INFANTRY', 1, 0);
function scene(units: Unit[], hand: CardIdV2[] = disasters, reply: CardIdV2[] = []) {
  const cards: Partial<Record<CardIdV2, number>> = {};
  for (const k of [...hand, ...reply]) cards[k] = (cards[k] ?? 0) + 1;
  cards.ATTACK = (cards.ATTACK ?? 0) + 30 - hand.length - reply.length;
  const r = createBattleV2(R, standardSetup(), { deck: { id: 'DISASTER_TEST', cards } });
  if (!r.ok) throw new Error(r.error.message);
  const s = arrange(arrange(withUnits(r.state, units), 0, { hand }), 1, { hand: reply });
  return withAP(s, 0, 10);
}
const cast = (s: GameStateV2, k: CardIdV2, p: unknown) =>
  apply(s, play(s, s.turn.activeSeat, k, p));
const moves = (s: GameStateV2, k: CardIdV2) =>
  legalPlaysOfCardV2(s, R, s.turn.activeSeat, handCard(s, s.turn.activeSeat, k));
const timeout = (s: GameStateV2) => {
  const r = applyTimeoutV2(s, R, {
    type: 'TIMEOUT',
    seat: s.turn.activeSeat,
    matchId: s.matchId,
    turnNumber: s.turn.turnNumber,
  });
  if (!r.ok) throw new Error(r.error.message);
  return r;
};

describe('V2-C.3c disasters', () => {
  it('uses all five exact AP costs, deterministic public previews, complete prefixes and conserved cards', () => {
    const s = scene([...kingsAt(), b, i, a]);
    for (const [k, ap, count] of [
      ['LIGHTNING', 3, 2],
      ['HEAVENLY_FIRE', 5, 5],
      ['EARTHQUAKE', 6, 3],
      ['FOG', 2, 1],
      ['FROST', 3, 4],
    ] as const) {
      const plays = moves(s, k);
      expect(plays).toHaveLength(count);
      checkQueryTree(s, plays, handCard(s, 0, k).id);
      expect(moves(withAP(s, 0, ap - 1), k)).toEqual([]);
      for (const { action } of plays) {
        const preview = previewPlayV2(s, R, action);
        const r = applyActionV2(s, R, action);
        if (!r.ok || !preview.ok || preview.kind !== 'DETERMINISTIC') throw new Error(k);
        expect(preview.apAfter).toBe(10 - ap);
        expect(r.state.players[0].currentAP).toBe(10 - ap);
        expect(cardConservationIssues(s, r.state)).toEqual([]);
        expect(r.state.players[0].rngState).toEqual(s.players[0].rngState);
        const effects = r.events.filter((x) =>
          ['FIXED_DAMAGE', 'FOG_APPLIED', 'FROST_APPLIED'].includes(x.type),
        );
        expect(effects.length).toBeGreaterThan(0);
        for (const e of effects) {
          expect(preview.events).toContainEqual(e);
          expect(projectEventV2(e, 1)).toEqual(e);
        }
      }
    }
  });
  it('simultaneously removes both armies, sorts events by y/x, and skips the caster turn', () => {
    const s = scene([...kingsAt(), withHp(i, 1), a]);
    const r = applyActionV2(s, R, play(s, 0, 'HEAVENLY_FIRE', { center: { x: 0, y: 0 } }));
    if (!r.ok) throw new Error(r.error.message);
    expect(r.events.flatMap((e) => (e.type === 'FIXED_DAMAGE' ? [e.targetId] : []))).toEqual([
      'A',
      'I',
    ]);
    expect(r.state.units).toEqual(kingsAt());
    expect(r.state.loneKing.deadline).toEqual([11, 10]);
    let t = r.state;
    for (let n = 0; n < 9; n++) t = endTurn(t);
    expect(t.result).toBeNull();
    expect(endTurn(t).result).toMatchObject({ winner: 0, reason: 'LONE_KING_TIMEOUT' });
  });
  it('ignores kings and their shields, counts only friendly HP loss as progress when enemy shields hold', () => {
    const king = withShield(unit('K0', 0, 'KING', 3, 0), 3);
    const s = scene([king, must(kingsAt()[1]), withShield(a, 3), unit('F', 0, 'INFANTRY', 2, 0)]);
    const hit = cast(s, 'LIGHTNING', { unitId: 'A' });
    expect(hit.turn.hadProgressThisTurn).toBe(false);
    expect(hit.units.find((u) => u.id === 'A')?.shield).toBe(1);
    const quake = cast(s, 'EARTHQUAKE', { axis: 'ROW', index: 0 });
    expect(quake.turn.hadProgressThisTurn).toBe(true);
    expect(quake.units.find((u) => u.id === 'K0')).toEqual(king);
    expect(hpOf(quake, 'F')).toBe(2);
    expect(hpOf(quake, 'A')).toBe(2);
  });
  it('keeps VALOR, clears dead FROST holders and preserves initial lone-king exemption', () => {
    let s = scene([...kingsAt(), a], ['VALOR', 'FROST', 'LIGHTNING']);
    s = cast(s, 'VALOR', { unitId: 'K0' });
    s = cast(s, 'FROST', { unitIds: ['A'] });
    s = cast(s, 'LIGHTNING', { unitId: 'A' });
    expect(s.statuses.map((x) => x.kind)).toEqual(['VALOR']);
    expect(s.loneKing.deadline).toEqual([null, 10]);
  });
  it('rejects invalid declarations without spending AP or mutating state', () => {
    const s = scene([...kingsAt(), a, i]);
    for (const [k, p] of [
      ['LIGHTNING', { unitId: 'K1' }],
      ['LIGHTNING', { unitId: 'I' }],
      ['LIGHTNING', { unitId: 'missing' }],
      ['HEAVENLY_FIRE', { center: { x: -1, y: 0 } }],
      ['HEAVENLY_FIRE', { center: { x: 0, y: 2 } }],
      ['EARTHQUAKE', { axis: 'ROW', index: 1 }],
      ['EARTHQUAKE', { axis: 'ROW', index: 7 }],
      ['EARTHQUAKE', { axis: 'X', index: 0 }],
      ['FOG', { extra: 1 }],
      ['FROST', { unitIds: [] }],
      ['FROST', { unitIds: ['A', 'A'] }],
      ['FROST', { unitIds: ['K1'] }],
      ['FROST', { unitIds: ['A', 'I'] }],
      ['FROST', { unitIds: ['A', 'B', 'C'] }],
    ] as const)
      expect(['INVALID_CARD_TARGET', 'INVALID_CARD_PARAMS']).toContain(reject(s, play(s, 0, k, p)));
  });
  it('rejects a second fog and a partially overlapping frost atomically', () => {
    let s = scene([...kingsAt(), a, b], ['FOG', 'FOG', 'FROST', 'FROST']);
    s = cast(cast(s, 'FOG', {}), 'FROST', { unitIds: ['B'] });
    expect(reject(s, play(s, 0, 'FOG', {}))).toBe('STATUS_ALREADY_ACTIVE');
    expect(reject(s, play(s, 0, 'FROST', { unitIds: ['A', 'B'] }))).toBe('STATUS_ALREADY_ACTIVE');
    expect(moves(s, 'FROST').map((x) => x.action.params)).toEqual([{ unitIds: ['A'] }]);
    expect(
      validateStateV2({ ...s, statuses: [...s.statuses, ...s.statuses] }, R, 30).join(),
    ).toContain('duplicate');
    expect(
      validateStateV2(
        { ...s, statuses: [{ kind: 'FROST', seat: 1, unitId: 'K1', grantedOnTurn: 1 }] },
        R,
        30,
      ).join(),
    ).toContain('king');
    expect(
      validateStateV2(
        { ...s, statuses: [{ kind: 'FOG', seat: 1, grantedOnTurn: 2 }] },
        R,
        30,
      ).join(),
    ).toContain('stale');
  });
  it('limits archer attacks to distance 2 including cancelled ghost attacks, then expires', () => {
    const near = unit('N', 0, 'INFANTRY', 0, 2),
      far = withHp(unit('F', 0, 'INFANTRY', 0, 3), 1);
    const s = scene(
      [...kingsAt(), a, near, far, unit('C', 1, 'CAVALRY', 1, 3)],
      ['FOG'],
      ['PRECISE_SHOT', 'ARROW_VOLLEY', 'PINCER', 'ATTACK'],
    );
    const t = withAP(endTurn(cast(s, 'FOG', {})), 1, 10);
    for (const k of ['PRECISE_SHOT', 'ATTACK'] as const) {
      expect(reject(t, play(t, 1, k, { attackerId: 'A', targetId: 'F' }))).toBe(
        'TARGET_OUT_OF_RANGE',
      );
      expect(hpOf(cast(t, k, { attackerId: 'A', targetId: 'N' }), 'N')).toBe(2);
    }
    expect(moves(t, 'ARROW_VOLLEY').map((x) => x.action.params)).toEqual([
      { attacks: [{ attackerId: 'A', targetId: 'N' }] },
    ]);
    expect(reject(t, play(t, 1, 'PINCER', { attackerIds: ['C', 'A'], targetId: 'F' }))).toBe(
      'TARGET_OUT_OF_RANGE',
    );
    const clear = withAP(endTurn(endTurn(t)), 1, 10);
    expect(clear.statuses).toEqual([]);
    expect(hpOf(cast(clear, 'ATTACK', { attackerId: 'A', targetId: 'F' }), 'F')).toBeUndefined();
  });
  it('blocks movement, swaps in either order and mandatory follow-ups but allows attacks, shields and healing', () => {
    const s = scene(
      [...kingsAt(), a, withHp(b, 2), unit('I', 0, 'INFANTRY', 1, 1)],
      ['FROST'],
      ['MOBILIZE', 'SWAP_POSITIONS', 'FIRST_STRIKE', 'HIT_AND_RUN', 'ATTACK', 'FORTIFY', 'RESCUE'],
    );
    const t = withAP(endTurn(cast(s, 'FROST', { unitIds: ['A', 'B'] })), 1, 10);
    for (const unitIds of [
      ['A', 'B'],
      ['B', 'A'],
    ])
      expect(reject(t, play(t, 1, 'SWAP_POSITIONS', { unitIds }))).toBe('UNIT_FROZEN');
    expect(reject(t, play(t, 1, 'MOBILIZE', { unitId: 'B', destination: { x: 2, y: 0 } }))).toBe(
      'UNIT_FROZEN',
    );
    expect(
      reject(
        t,
        play(t, 1, 'HIT_AND_RUN', { unitId: 'B', targetId: 'I', destination: { x: 2, y: 0 } }),
      ),
    ).toBe('UNIT_FROZEN');
    expect(moves(t, 'HIT_AND_RUN')).toEqual([]);
    expect(
      moves(t, 'FIRST_STRIKE').some((x) =>
        x.choices.some((c) => c.kind === 'UNIT' && c.unitId === 'B'),
      ),
    ).toBe(false);
    expect(hpOf(cast(t, 'ATTACK', { attackerId: 'B', targetId: 'I' }), 'I')).toBe(3);
    expect(hpOf(cast(t, 'RESCUE', { unitId: 'B' }), 'B')).toBeGreaterThan(2);
    expect(
      cast(t, 'FORTIFY', { unitId: 'B' }).units.find((u) => u.id === 'B')?.shield,
    ).toBeGreaterThan(0);
  });
  it('prevents frozen cavalry movement even in multi-step cards and restores it after turn end', () => {
    const c = unit('C', 1, 'CAVALRY', 1, 2);
    const s = scene(
      [...kingsAt(), c, unit('F', 0, 'INFANTRY', 3, 2)],
      ['FROST'],
      ['GALLOP', 'CAVALRY_CHARGE', 'FORCED_MARCH', 'FULL_ADVANCE'],
    );
    const t = withAP(endTurn(cast(s, 'FROST', { unitIds: ['C'] })), 1, 10);
    const clear = withAP(endTurn(endTurn(t)), 1, 10);
    for (const k of ['GALLOP', 'CAVALRY_CHARGE', 'FORCED_MARCH', 'FULL_ADVANCE'] as const) {
      const partial = [{ kind: 'UNIT', unitId: 'C' }] as const;
      const query = (state: GameStateV2) =>
        nextChoicesV2(state, R, { seat: 1, cardInstanceId: handCard(state, 1, k).id, partial });
      expect(query(t).partialValid).toBe(false);
      expect(query(clear).partialValid).toBe(true);
    }
    const action = play(t, 1, 'CAVALRY_CHARGE', {
      unitId: 'C',
      destination: { x: 2, y: 2 },
      targetId: 'F',
    });
    expect(reject(t, action)).toBe('UNIT_FROZEN');
    expect(previewPlayV2(t, R, action).ok).toBe(false);
  });
  it('accepts exactly the winning frozen HIT_AND_RUN prefix without a move or turn end', () => {
    const s = scene(
      [withHp(unit('K0', 0, 'KING', 2, 0), 1), must(kingsAt()[1]), b],
      ['FROST'],
      ['HIT_AND_RUN'],
    );
    const t = withAP(endTurn(cast(s, 'FROST', { unitIds: ['B'] })), 1, 10);
    const win = { unitId: 'B', targetId: 'K0', destination: null };
    const p = must(moves(t, 'HIT_AND_RUN').find((x) => x.terminalVictory));
    expect(p.action.params).toEqual(win);
    expect(
      nextChoicesV2(t, R, { seat: 1, cardInstanceId: p.action.cardInstanceId, partial: p.choices }),
    ).toMatchObject({ canFinish: true, terminalVictory: true, declaration: win });
    expect(reject(t, play(t, 1, 'HIT_AND_RUN', { ...win, destination: { x: 1, y: 1 } }))).toBe(
      'TRAILING_AFTER_VICTORY',
    );
    const done = apply(t, p.action);
    expect(done.result).toMatchObject({ winner: 1 });
    expect(done.statuses).toEqual(t.statuses);
  });
  it('expires both statuses on AFK and SCOUT timeouts', () => {
    const s = scene([...kingsAt(), a], ['FOG', 'FROST'], ['SCOUT']);
    const t = endTurn(cast(cast(s, 'FOG', {}), 'FROST', { unitIds: ['A'] }));
    for (const state of [t, cast(t, 'SCOUT', {})]) {
      const r = timeout(state);
      expect(r.state.statuses).toEqual([]);
      expect(r.events.map((e) => e.type)).toEqual(
        expect.arrayContaining(['FOG_EXPIRED', 'FROST_EXPIRED']),
      );
    }
  });
  it('reproduces default deck games for fixed seeds and retains 30 cards at 1.80 AP', () => {
    const ids = deckCardIds(V2_BALANCED);
    expect(ids).toHaveLength(30);
    expect(ids.reduce((n, k) => n + CARD_CATALOG_V2[k].ap, 0)).toBe(54);
    const run = (seed: number) => {
      const r = createBattleV2(R, standardSetup(seed));
      if (!r.ok) throw new Error(r.error.message);
      let s = r.state;
      for (let n = 0; n < 8 && s.result === null; n++) {
        const action = enumerateLegalPlaysV2(s, R, s.turn.activeSeat).find(
          (x) => x.choices.length > 0,
        )?.action;
        if (action) s = apply(s, action);
        if (s.result === null) s = endTurn(s);
        expect(cardConservationIssues(r.state, s)).toEqual([]);
      }
      return s;
    };
    for (const seed of [7, 42]) expect(run(seed)).toEqual(run(seed));
  });
});

import { describe, expect, it } from 'vitest';
import { parseDiscards } from '../../../src/game/v2/cards/params';
import { projectEventV2 } from '../../../src/game/v2/domain/event';
import type { CardInstanceV2, GameStateV2 } from '../../../src/game/v2/domain/state';
import { applyActionV2, applyTimeoutV2, createBattleV2 } from '../../../src/game/v2/engine/apply';
import {
  cardConservationIssues,
  validateStateV2,
} from '../../../src/game/v2/engine/validate';
import {
  enumerateLegalPlaysV2,
  legalPlaysOfCardV2,
} from '../../../src/game/v2/legal/enumerate';
import { nextChoicesV2 } from '../../../src/game/v2/legal/next-choices';
import { previewPlayV2 } from '../../../src/game/v2/legal/preview';
import {
  R,
  arrange,
  handCard,
  kingsAt,
  must,
  play,
  reject,
  standardSetup,
  withAP,
  withUnits,
} from './helpers';

function scene(): GameStateV2 {
  const r = createBattleV2(R, standardSetup(), {
    deck: { id: 'REGROUP_TEST', cards: { REGROUP: 3, GALLOP: 2, ATTACK: 25 } },
  });
  if (!r.ok) throw new Error(r.error.message);
  return withAP(
    arrange(r.state, 0, { hand: ['REGROUP', 'ATTACK', 'ATTACK'], deckTop: ['ATTACK', 'ATTACK'] }),
    3,
  );
}

describe('V2-C.3a REGROUP', () => {
  it('parses only one or two distinct physical card IDs', () => {
    expect(parseDiscards({ cardInstanceIds: ['a', 'b'] })).toEqual({
      cardInstanceIds: ['a', 'b'],
    });
    for (const p of [
      { cardInstanceIds: [] },
      { cardInstanceIds: ['a', 'a'] },
      { cardInstanceIds: ['a', 'b', 'c'] },
      { cardInstanceIds: ['a', 1] },
      { cardInstanceIds: ['a'], extra: true },
    ]) {
      expect(parseDiscards(p)).toBeNull();
    }
  });

  it('preserves declared discard order and prevents source or discarded cards from being drawn', () => {
    const s = scene();
    const source = handCard(s, 0, 'REGROUP');
    const a = must(s.players[0].hand[1]);
    const b = must(s.players[0].hand[2]);
    const action = play(s, 0, 'REGROUP', { cardInstanceIds: [b.id, a.id] });
    const r = applyActionV2(s, R, action);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.players[0].currentAP).toBe(2);
    expect(r.state.players[0].hand).toEqual(s.players[0].deck.slice(0, 2));
    expect(r.state.players[0].discardPile.slice(-3)).toEqual([b, a, source]);
    expect(cardConservationIssues(s, r.state)).toEqual([]);
    expect(validateStateV2(r.state, R, 30)).toEqual([]);
    const event = must(r.events.find((e) => e.type === 'CARDS_DISCARDED'));
    expect(projectEventV2(event, 1)).toEqual({
      type: 'CARDS_DISCARDED',
      seat: 0,
      definitionIds: ['ATTACK', 'ATTACK'],
    });
    expect(projectEventV2(event, 'SPECTATOR')).toEqual(projectEventV2(event, 1));
    expect(projectEventV2(event, 0)).toMatchObject({ cards: [b, a] });
  });

  it('isolates invalid draws, manual discards and the source across reshuffling', () => {
    const s = withUnits(
      arrange(scene(), 0, {
        hand: ['REGROUP', 'ATTACK', 'ATTACK'],
        deckOnly: ['GALLOP'],
      }),
      kingsAt(),
    );
    const source = handCard(s, 0, 'REGROUP');
    const a = must(s.players[0].hand[1]);
    const b = must(s.players[0].hand[2]);
    const invalid = must(s.players[0].deck[0]);
    const action = play(s, 0, 'REGROUP', { cardInstanceIds: [a.id, b.id] });
    const r = applyActionV2(s, R, action);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.players[0].discardPile.slice(0, 3)).toEqual([a, b, invalid]);
    expect(r.state.players[0].discardPile.at(-1)).toEqual(source);
    expect(r.state.players[0].hand).toHaveLength(2);
    expect(r.state.players[0].hand.every((c) => ![a.id, b.id, source.id].includes(c.id))).toBe(
      true,
    );
    expect(r.events.filter((e) => e.type === 'DECK_SHUFFLED')).toHaveLength(1);
    expect(cardConservationIssues(s, r.state)).toEqual([]);
    expect(applyActionV2(s, R, action)).toEqual(r);
  });

  it('rejects self, duplicate and foreign IDs without mutation and with matching preview errors', () => {
    const s = scene();
    const source = handCard(s, 0, 'REGROUP');
    const a = must(s.players[0].hand[1]);
    const foreign = must(s.players[1].hand[0]);
    for (const ids of [[source.id], [a.id, a.id], [foreign.id], ['missing']]) {
      const action = play(s, 0, 'REGROUP', { cardInstanceIds: ids });
      const code = reject(s, action);
      const pv = previewPlayV2(s, R, action);
      expect(pv.ok ? null : pv.error.code).toBe(code);
    }
  });

  it('enumerates distinct instances and ordered pairs, including another REGROUP copy', () => {
    const s = arrange(scene(), 0, { hand: ['REGROUP', 'REGROUP', 'ATTACK', 'ATTACK'] });
    const source = handCard(s, 0, 'REGROUP');
    const other = must(s.players[0].hand[1]);
    const plays = legalPlaysOfCardV2(s, R, 0, source);
    expect(plays).toHaveLength(9);
    expect(
      enumerateLegalPlaysV2(s, R, 0).filter((p) => p.action.cardInstanceId === other.id),
    ).toHaveLength(9);
    const q = nextChoicesV2(s, R, {
      seat: 0,
      cardInstanceId: source.id,
      partial: [{ kind: 'HAND_CARD', cardInstanceId: other.id }],
    });
    expect(q.canFinish).toBe(true);
    expect(q.declaration).toEqual({ cardInstanceIds: [other.id] });
    expect(q.nextOptions).toHaveLength(2);
    for (const p of plays) {
      expect(applyActionV2(s, R, p.action).ok).toBe(true);
    }
  });

  it('hidden queries never read deck contents, opponent hand or RNG; summary includes discards', () => {
    const base = scene();
    const poison = (cards: readonly CardInstanceV2[]): readonly CardInstanceV2[] =>
      new Proxy(cards, {
        get(target, key) {
          if (key === 'length') return target.length;
          throw new Error('hidden card read');
        },
      });
    const p0 = Object.defineProperty(
      { ...base.players[0], deck: poison(base.players[0].deck) },
      'rngState',
      {
        get() {
          throw new Error('hidden RNG read');
        },
      },
    );
    const s: GameStateV2 = {
      ...base,
      players: [p0, { ...base.players[1], hand: poison(base.players[1].hand) }],
    };
    const source = handCard(s, 0, 'REGROUP');
    const a = must(s.players[0].hand[1]);
    const b = must(s.players[0].hand[2]);
    expect(legalPlaysOfCardV2(s, R, 0, source)).toHaveLength(4);
    expect(nextChoicesV2(s, R, { seat: 0, cardInstanceId: source.id, partial: [] }).canFinish).toBe(
      false,
    );
    const action = play(s, 0, 'REGROUP', { cardInstanceIds: [a.id, b.id] });
    expect(previewPlayV2(s, R, action)).toMatchObject({
      ok: true,
      kind: 'HIDDEN',
      drawCount: 2,
      handDelta: { min: -3, max: -1 },
    });
  });

  it('allows a batch with no valid replacement cards and retains conservation', () => {
    const s = withUnits(
      arrange(scene(), 0, { hand: ['REGROUP', 'ATTACK'], deckOnly: [] }),
      kingsAt(),
    );
    const player = s.players[0];
    // A separate fixture has only invalid cards available for the draw batch.
    const pool = player.discardPile.map((c) => ({ ...c, definitionId: 'GALLOP' as const }));
    const empty: GameStateV2 = {
      ...s,
      players: [{ ...player, discardPile: pool }, s.players[1]],
    };
    const a = must(empty.players[0].hand[1]);
    const r = applyActionV2(empty, R, play(empty, 0, 'REGROUP', { cardInstanceIds: [a.id] }));
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.players[0].hand).toEqual([]);
    expect(r.state.players[0].discardPile[0]).toEqual(a);
    expect(cardConservationIssues(empty, r.state)).toEqual([]);
  });
});

describe('V2-C.3a AFK turn end lifecycle', () => {
  it('expires turn-limited statuses before the AFK game-finished event', () => {
    const s = scene();
    // Force the terminal timeout branch to exercise cleanup even with a turn-local status.
    const holder = must(s.units.find((u) => u.owner === 0));
    const fixture: GameStateV2 = {
      ...s,
      statuses: [{ kind: 'VALOR', unitId: holder.id, seat: 0, grantedOnTurn: s.turn.turnNumber }],
      players: [
        { ...s.players[0], consecutiveAfkTimeouts: R.afk.consecutiveAfkTimeoutLimit - 1 },
        s.players[1],
      ],
    };
    const r = applyTimeoutV2(fixture, R, {
      type: 'TIMEOUT',
      matchId: fixture.matchId,
      seat: 0,
      turnNumber: fixture.turn.turnNumber,
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 1, reason: 'AFK' });
    expect(r.state.statuses).toEqual([]);
    expect(r.events.map((e) => e.type)).toEqual([
      'TURN_ENDED',
      'VALOR_EXPIRED',
      'GAME_FINISHED',
    ]);
  });
});

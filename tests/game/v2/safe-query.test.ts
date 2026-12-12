import { describe, expect, it, vi } from 'vitest';

// Count every real draw batch: legal queries must never run one (V2-B.1 F02).
const draws = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../../src/game/v2/deck/draw', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/game/v2/deck/draw')>();
  return {
    ...real,
    drawBatchV2: (...args: Parameters<typeof real.drawBatchV2>) => {
      draws.count += 1;
      return real.drawBatchV2(...args);
    },
  };
});

import type { GameStateV2, PlayerStateV2 } from '../../../src/game/v2/domain/state';
import { applyActionV2 } from '../../../src/game/v2/engine/apply';
import { enumerateLegalPlaysV2 } from '../../../src/game/v2/legal/enumerate';
import { nextChoicesV2 } from '../../../src/game/v2/legal/next-choices';
import { previewPlayV2 } from '../../../src/game/v2/legal/preview';
import { R, apply, arrange, battle, endTurn, must, play, withAP, withUnits } from './helpers';

/** Hidden zones that throw on ANY element / iteration access (length stays public). */
function poison<T>(arr: readonly T[], label: string): readonly T[] {
  return new Proxy(arr as T[], {
    get(target, prop) {
      if (prop === 'length') return target.length;
      throw new Error(`hidden ${label} was read (${String(prop)})`);
    },
  });
}

function resourceHand(): GameStateV2 {
  let s = arrange(battle(), 0, { hand: ['MILITARY_ORDER', 'SUPPLY'] });
  s = withAP(s, 0, 4, 4);
  return s;
}

function poisoned(s: GameStateV2): GameStateV2 {
  const p0 = s.players[0];
  const p1 = s.players[1];
  const hidden0: PlayerStateV2 = Object.defineProperty(
    { ...p0, deck: poison(p0.deck, 'deck 0') },
    'rngState',
    {
      get() {
        throw new Error('hidden RNG 0 was read');
      },
      enumerable: true,
    },
  );
  const hidden1: PlayerStateV2 = {
    ...p1,
    deck: poison(p1.deck, 'deck 1'),
    hand: poison(p1.hand, 'hand 1'),
  };
  return { ...s, players: [hidden0, hidden1] };
}

describe('V2-B.1 F02: information-safe legal queries', () => {
  it('queries of drawing cards run no draw batch and touch no hidden deck, hand or RNG', () => {
    const s = poisoned(resourceHand());
    draws.count = 0;
    const plays = enumerateLegalPlaysV2(s, R, 0);
    expect(
      plays.map(
        (p) => must(s.players[0].hand.find((c) => c.id === p.action.cardInstanceId)).definitionId,
      ),
    ).toEqual(['MILITARY_ORDER', 'SUPPLY']);
    for (const c of s.players[0].hand) {
      expect(nextChoicesV2(s, R, { seat: 0, cardInstanceId: c.id, partial: [] }).canFinish).toBe(
        true,
      );
      const pv = previewPlayV2(s, R, {
        type: 'PLAY_CARD',
        seat: 0,
        cardInstanceId: c.id,
        params: {},
      });
      expect(pv.ok && pv.kind).toBe('HIDDEN');
    }
    expect(draws.count).toBe(0);
  });

  it('deterministic cards may resolve on a copy but still never draw', () => {
    let s = arrange(battle(), 0, { hand: ['MOBILIZE', 'ATTACK', 'LAST_STAND', 'MILITARY_ORDER'] });
    s = withAP(s, 0, 3, 3);
    draws.count = 0;
    expect(enumerateLegalPlaysV2(s, R, 0).length).toBeGreaterThan(3);
    expect(draws.count).toBe(0);
  });

  it('empty deck / discard of invalid cards: still legal (OD-08); the real play still resolves', () => {
    // empty deck: all 28 other cards in the discard pile
    let s = arrange(battle(), 0, { hand: ['MILITARY_ORDER', 'SUPPLY'], deckOnly: [] });
    s = withAP(s, 0, 4, 4);
    expect(enumerateLegalPlaysV2(s, R, 0)).toHaveLength(2);
    draws.count = 0;
    const done = apply(s, play(s, 0, 'MILITARY_ORDER', {}));
    expect(draws.count).toBe(1);
    expect(done.players[0].hand).toHaveLength(3);
    // nothing valid anywhere: king-only seat 0, deck and discard only cavalry / infantry cards
    let k = withUnits(
      battle(),
      battle().units.filter((u) => u.owner === 1 || u.type === 'KING'),
    );
    k = arrange(k, 0, {
      hand: [
        'MILITARY_ORDER',
        'SUPPLY',
        'ATTACK',
        'ATTACK',
        'ATTACK',
        'ATTACK',
        'ASSAULT',
        'ASSAULT',
      ],
      deckOnly: ['GALLOP', 'GALLOP', 'GALLOP', 'FORTIFY', 'FORTIFY'],
    });
    k = withAP(k, 0, 4, 4);
    expect(
      enumerateLegalPlaysV2(k, R, 0).some(
        (p) => p.action.cardInstanceId === k.players[0].hand[0]?.id,
      ),
    ).toBe(true);
  });

  it('identical answers when only the hidden deck order and RNG differ', () => {
    const s = resourceHand();
    const p0 = s.players[0];
    const t: GameStateV2 = {
      ...s,
      players: [
        { ...p0, deck: [...p0.deck].reverse(), rngState: (p0.rngState + 7) >>> 0 },
        s.players[1],
      ],
    };
    expect(JSON.stringify(enumerateLegalPlaysV2(t, R, 0))).toBe(
      JSON.stringify(enumerateLegalPlaysV2(s, R, 0)),
    );
    for (const c of s.players[0].hand) {
      const a = { type: 'PLAY_CARD', seat: 0, cardInstanceId: c.id, params: {} };
      expect(JSON.stringify(previewPlayV2(t, R, a))).toBe(JSON.stringify(previewPlayV2(s, R, a)));
    }
  });
});

describe('V2-B.1 F03: conservative mayReshuffle', () => {
  it('a deck of exactly n invalid cards may still reshuffle (and really does)', () => {
    let s = withUnits(
      battle(),
      battle().units.filter((u) => u.id !== 'C0'),
    );
    s = arrange(s, 0, { hand: ['MILITARY_ORDER'], deckOnly: ['GALLOP', 'GALLOP'] }); // n = 2, both invalid
    s = withAP(s, 0, 2, 2);
    const pv = previewPlayV2(s, R, play(s, 0, 'MILITARY_ORDER', {}));
    expect(pv).toMatchObject({ ok: true, kind: 'HIDDEN', mayReshuffle: true });
    const r = applyActionV2(s, R, play(s, 0, 'MILITARY_ORDER', {}));
    expect(
      r.ok && r.events.some((e) => e.type === 'DECK_SHUFFLED' && e.reason === 'RESHUFFLE'),
    ).toBe(true);
  });

  it('false only when the deck surely holds n valid cards; never needs the deck contents', () => {
    // full army: no V2_CORE_TEST card is invalid, the deck has ≥ 2 cards
    let s = arrange(battle(), 0, { hand: ['MILITARY_ORDER'] });
    s = withAP(s, 0, 2, 2);
    const discardSome = {
      ...s,
      players: [
        {
          ...s.players[0],
          deck: s.players[0].deck.slice(2),
          discardPile: s.players[0].deck.slice(0, 2),
        },
        s.players[1],
      ] as const,
    };
    expect(previewPlayV2(discardSome, R, play(discardSome, 0, 'MILITARY_ORDER', {}))).toMatchObject(
      { mayReshuffle: false },
    );
    // without cavalry the definition holds 3 invalid copies: deck ≥ 2 + 3 needed for "no"
    const noCav = withUnits(
      discardSome,
      discardSome.units.filter((u) => u.id !== 'C0'),
    );
    const few = {
      ...noCav,
      players: [
        {
          ...noCav.players[0],
          deck: noCav.players[0].deck.slice(0, 4),
          discardPile: [...noCav.players[0].discardPile, ...noCav.players[0].deck.slice(4)],
        },
        noCav.players[1],
      ] as const,
    };
    expect(previewPlayV2(few, R, play(few, 0, 'MILITARY_ORDER', {}))).toMatchObject({
      mayReshuffle: true,
    });
    expect(previewPlayV2(noCav, R, play(noCav, 0, 'MILITARY_ORDER', {}))).toMatchObject({
      mayReshuffle: false,
    });
    // empty discard pile: a reshuffle is impossible
    const noDiscard = arrange(battle(), 0, { hand: ['MILITARY_ORDER'] });
    expect(
      previewPlayV2(withAP(noDiscard, 0, 2, 2), R, play(noDiscard, 0, 'MILITARY_ORDER', {})),
    ).toMatchObject({ mayReshuffle: false });
  });
});

describe('V2-B.1 F04: legal actions carry their state version', () => {
  it('a legal declaration commits at its version and is STALE afterwards, changing nothing', () => {
    let s = arrange(battle(), 0, { hand: ['MOBILIZE', 'MOBILIZE'] });
    s = withAP(s, 0, 2, 2);
    const plays = enumerateLegalPlaysV2(s, R, 0);
    expect(plays.every((p) => p.action.expectedStateVersion === s.stateVersion)).toBe(true);
    const first = must(plays[0]);
    const next = apply(s, first.action);
    // a declaration for the other MOBILIZE built at the old version is stale now
    const other = must(next.players[0].hand.find((c) => c.definitionId === 'MOBILIZE'));
    const old = { ...first.action, cardInstanceId: other.id };
    const before = JSON.stringify(next);
    const r = applyActionV2(next, R, old);
    expect(r.ok ? null : r.error.code).toBe('STALE_STATE_VERSION');
    expect(JSON.stringify(next)).toBe(before); // no AP, card, RNG or version change
    expect(
      nextChoicesV2(next, R, { seat: 0, cardInstanceId: other.id, partial: [] }).stateVersion,
    ).toBe(next.stateVersion);
    const fresh = must(enumerateLegalPlaysV2(next, R, 0)[0]);
    expect(fresh.action.expectedStateVersion).toBe(next.stateVersion);
    const pv = previewPlayV2(next, R, fresh.action);
    expect(pv.ok && pv.stateVersion).toBe(next.stateVersion);
    expect(endTurn(next).stateVersion).toBe(next.stateVersion + 1);
  });
});

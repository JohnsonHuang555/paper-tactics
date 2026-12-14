import { describe, expect, it } from 'vitest';
import { createV2Adapter, V2_ADAPTER } from '../../../src/game/engine-adapter';
import { V2_CORE_TEST } from '../../../src/game/v2/config/decks';
import type { GameStateV2 } from '../../../src/game/v2/domain/state';
import { applyActionV2, DECK_SIZE_V2 } from '../../../src/game/v2/engine/apply';
import { cardConservationIssues, validateStateV2 } from '../../../src/game/v2/engine/validate';
import {
  enumerateLegalPlaysV2,
  type LegalQueryStatsV2,
} from '../../../src/game/v2/legal/enumerate';
import {
  R,
  arrange,
  battle,
  bruteForce,
  must,
  play,
  sevenVsSeven,
  standardSetup,
  withAP,
} from './helpers';

const v = (s: GameStateV2) => validateStateV2(s, R, DECK_SIZE_V2).join(' | ');
const p0 = (s: GameStateV2, patch: object): GameStateV2 => ({
  ...s,
  players: [{ ...s.players[0], ...patch }, s.players[1]],
});

describe('V2-B.1 F05: state invariants', () => {
  it('AP / turn / version must be non-negative integers (no NaN, Infinity, fractions)', () => {
    const s = battle();
    expect(v(s)).toBe('');
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 0.5, -1]) {
      expect(v(p0(s, { currentAP: bad }))).toContain('non-negative integers');
    }
    expect(v(p0(s, { ownTurnNumber: 1.5 }))).toContain('non-negative integers');
    expect(v({ ...s, stateVersion: Number.NaN })).toContain('stateVersion');
    expect(v({ ...s, turn: { ...s.turn, turnNumber: 0 } })).toContain('turnNumber');
  });

  it('cards: unknown or unimplemented kinds are rejected in a V2 state', () => {
    const s = battle();
    const h = s.players[0].hand;
    expect(
      v(p0(s, { hand: [{ ...must(h[0]), definitionId: 'LIGHTNING' }, ...h.slice(1)] })),
    ).toContain('not implemented');
    expect(v(p0(s, { hand: [{ ...must(h[0]), definitionId: 'NOPE' }, ...h.slice(1)] }))).toContain(
      'unknown kind',
    );
  });

  it('kings, phase / result and lone-king consistency', () => {
    const s = battle();
    expect(v({ ...s, units: s.units.filter((u) => u.id !== 'K1') })).toContain(
      'seat 1 has 0 kings, expected 1 during BATTLE',
    );
    expect(v({ ...s, phase: 'FINISHED' })).toContain('FINISHED state has no result');
    expect(v({ ...s, result: { kind: 'DRAW', reason: 'DRAW_TURN_LIMIT' } })).toContain(
      'BATTLE state carries a result',
    );
    const lone = { ...s, units: s.units.filter((u) => u.owner === 0 || u.type === 'KING') };
    expect(v(lone)).toContain('lone king without a countdown');
    expect(v({ ...s, loneKing: { exempt: [true, false], deadline: [5, null] } })).toContain(
      'exempt seat 0 has a deadline',
    );
    expect(v({ ...s, loneKing: { exempt: [false, false], deadline: [5, null] } })).toContain(
      'deadline without a lone king',
    );
    expect(
      v({ ...s, units: s.units.map((u) => (u.id === 'I0' ? { ...u, shield: 9 } : u)) }),
    ).toContain('hp/shield');
    expect(
      v({
        ...s,
        units: s.units.map((u) => (u.id === 'I0' ? { ...u, position: { x: 9, y: 1 } } : u)),
      }),
    ).toContain('off the board');
  });

  it('conservation compares card instances (id + kind), not just counts', () => {
    const s = battle();
    const h = s.players[0].hand;
    const swapped = p0(s, {
      hand: [
        { ...must(h[0]), definitionId: h[0]?.definitionId === 'ATTACK' ? 'ASSAULT' : 'ATTACK' },
        ...h.slice(1),
      ],
    });
    expect(cardConservationIssues(s, swapped)).toEqual([
      'seat 0 card instances changed during the transaction',
    ]);
    expect(cardConservationIssues(s, s)).toEqual([]);
  });

  it('commit checks the fixed deck size, not the count found in the state', () => {
    let s = arrange(battle(), 0, { hand: ['MOBILIZE'] });
    s = withAP(s, 0, 1, 1);
    const short = p0(s, { deck: s.players[0].deck.slice(1) }); // 29 cards
    const r = applyActionV2(
      short,
      R,
      play(short, 0, 'MOBILIZE', { unitId: 'I0', destination: { x: 3, y: 2 } }),
    );
    expect(r.ok ? null : r.error.code).toBe('INVALID_STATE');
  });
});

describe('V2-B.1 F06: adapter', () => {
  it('the controlled dev adapter starts V2_CORE_TEST matches; the default adapter still cannot', () => {
    const dev = createV2Adapter({ deck: V2_CORE_TEST });
    const r = dev.createBattle(R, standardSetup());
    expect(r.ok && r.state.deckId).toBe('V2_CORE_TEST');
    const d = V2_ADAPTER.createBattle(R, standardSetup());
    expect(d.ok ? null : d.error.code).toBe('DECK_HAS_UNIMPLEMENTED_CARD');
    expect(R.defaultDeck.id).toBe('V2_BALANCED'); // V2_CORE_TEST is never the player default
  });
});

describe('V2-B.1 F07: pruned enumeration = brute force, with far fewer resolver calls', () => {
  it('identical legal set and order on a 7-vs-7 board and on the standard start', () => {
    for (const s of [
      sevenVsSeven(),
      withAP(
        arrange(battle(), 0, { hand: ['MOBILIZE', 'GALLOP', 'FORTIFY', 'SUPPLY', 'LAST_STAND'] }),
        0,
        4,
        4,
      ),
    ]) {
      const stats: LegalQueryStatsV2 = {
        candidates: 0,
        resolverCalls: 0,
        precheckCalls: 0,
        stepCalls: 0,
      };
      const fast = enumerateLegalPlaysV2(s, R, 0, stats).map((p) => JSON.stringify(p.action));
      const ref = bruteForce(s, 0);
      expect(fast).toEqual(ref.plays);
      expect(stats.resolverCalls + stats.precheckCalls).toBeLessThan(ref.calls / 5);
    }
  });

  it('no candidates when AP is short; required actor types prune the rest', () => {
    const s = withAP(sevenVsSeven(), 0, 1, 10);
    const stats: LegalQueryStatsV2 = {
      candidates: 0,
      resolverCalls: 0,
      precheckCalls: 0,
      stepCalls: 0,
    };
    const plays = enumerateLegalPlaysV2(s, R, 0, stats);
    const kinds = new Set(
      plays.map(
        (p) => s.players[0].hand.find((c) => c.id === p.action.cardInstanceId)?.definitionId,
      ),
    );
    expect([...kinds].sort()).toEqual(['ATTACK', 'GALLOP', 'MOBILIZE', 'RETREAT']);
    expect(stats.precheckCalls).toBe(0); // MILITARY_ORDER (2 AP) produced no candidate
  });
});

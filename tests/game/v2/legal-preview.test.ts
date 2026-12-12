import { describe, expect, it } from 'vitest';
import type { Seat } from '../../../src/game/domain/unit';
import { projectEventV2 } from '../../../src/game/v2/domain/event';
import type { GameStateV2 } from '../../../src/game/v2/domain/state';
import { applyActionV2 } from '../../../src/game/v2/engine/apply';
import { enumerateLegalPlaysV2, type CardChoiceV2 } from '../../../src/game/v2/legal/enumerate';
import { nextChoicesV2 } from '../../../src/game/v2/legal/next-choices';
import { previewPlayV2 } from '../../../src/game/v2/legal/preview';
import { R, apply, arrange, battle, endTurn, play, unit, withAP, withUnits, must } from './helpers';

/** Mid-game board: contact, an empty enemy base reachable by a first strike, a 1-HP target. */
function midgame(): GameStateV2 {
  let s = withUnits(battle(), [
    unit('K0', 0, 'KING', 3, 0),
    unit('K1', 1, 'KING', 0, 6),
    unit('I0', 0, 'INFANTRY', 3, 3),
    unit('A0', 0, 'ARCHER', 0, 3),
    unit('C0', 0, 'CAVALRY', 3, 4),
    unit('T1', 1, 'INFANTRY', 2, 3, 1),
    unit('C1', 1, 'CAVALRY', 5, 4),
  ]);
  s = arrange(s, 0, {
    hand: [
      'PINCER',
      'FIRST_STRIKE',
      'MILITARY_ORDER',
      'SUPPLY',
      'LAST_STAND',
      'FORTIFY',
      'RETREAT',
    ],
  });
  return withAP(s, 0, 6, 6);
}

describe('V2-B legal enumeration', () => {
  it('every enumerated declaration applies; canonical terminal prefixes are produced', () => {
    const s = midgame();
    const plays = enumerateLegalPlaysV2(s, R, 0);
    expect(plays.length).toBeGreaterThan(15);
    for (const p of plays) expect(applyActionV2(s, R, p.action).ok).toBe(true);
    const capture = plays.find((p) => p.terminalVictory && 'destination' in p.action.params);
    expect(capture?.action.params).toMatchObject({
      unitId: 'C0',
      destination: { x: 3, y: 6 },
      targetId: null,
    });
    // a winning FIRST_STRIKE never appears with a trailing target, nor a non-winning one with null
    expect(
      plays.filter(
        (p) =>
          'targetId' in p.action.params && p.action.params.targetId === null && !p.terminalVictory,
      ),
    ).toEqual([]);
    expect(plays.some((p) => p.cancelsLaterStep)).toBe(true); // pincer on the 1-HP T1
    expect(enumerateLegalPlaysV2(s, R, 1)).toEqual([]); // not seat 1's turn
  });
});

describe('V2-B NextChoicesQueryV2', () => {
  it('every option extends to a legal declaration; every finishable declaration executes', () => {
    const s = midgame();
    let checked = 0;
    const walk = (cardInstanceId: string, partial: CardChoiceV2[]) => {
      const r = nextChoicesV2(s, R, { seat: 0, cardInstanceId, partial });
      expect(r.partialValid).toBe(true);
      expect(r.stateVersion).toBe(s.stateVersion);
      expect(r.needsMoreChoices).toBe(!r.canFinish);
      if (r.canFinish) {
        const ok = applyActionV2(s, R, {
          type: 'PLAY_CARD',
          seat: 0,
          cardInstanceId,
          params: r.declaration,
        });
        expect(ok.ok).toBe(true);
        checked += 1;
        if (r.terminalVictory) expect(r.nextOptions).toEqual([]);
      }
      for (const o of r.nextOptions) {
        const deeper = nextChoicesV2(s, R, {
          seat: 0,
          cardInstanceId,
          partial: [...partial, o.choice],
        });
        expect(deeper.canFinish).toBe(o.completesDeclaration);
        if (o.terminalVictory) expect(deeper.terminalVictory).toBe(true);
        walk(cardInstanceId, [...partial, o.choice]);
      }
    };
    for (const c of s.players[0].hand) walk(c.id, []);
    expect(checked).toBe(enumerateLegalPlaysV2(s, R, 0).length);
  });

  it('flags: terminal victory option, cancel hint, invalid partial, unknown card', () => {
    const s = midgame();
    const fs = must(s.players[0].hand.find((c) => c.definitionId === 'FIRST_STRIKE'));
    const afterUnit = nextChoicesV2(s, R, {
      seat: 0,
      cardInstanceId: fs.id,
      partial: [{ kind: 'UNIT', unitId: 'C0' }],
    });
    const base = afterUnit.nextOptions.find(
      (o) => o.choice.kind === 'CELL' && o.choice.position.y === 6,
    );
    expect(base).toMatchObject({ completesDeclaration: true, terminalVictory: true });
    const pin = must(s.players[0].hand.find((c) => c.definitionId === 'PINCER'));
    const t = nextChoicesV2(s, R, {
      seat: 0,
      cardInstanceId: pin.id,
      partial: [{ kind: 'UNIT', unitId: 'I0' }],
    });
    expect(
      t.nextOptions.find((o) => o.choice.kind === 'TARGET' && o.choice.unitId === 'T1')
        ?.cancelsLaterStep,
    ).toBe(true);
    const bad = nextChoicesV2(s, R, {
      seat: 0,
      cardInstanceId: pin.id,
      partial: [{ kind: 'UNIT', unitId: 'C1' }],
    });
    expect(bad).toMatchObject({ partialValid: false, canFinish: false, nextOptions: [] });
    const none = nextChoicesV2(s, R, { seat: 0, cardInstanceId: 'nope', partial: [] });
    expect(none.partialValid).toBe(false);
    // NONE-schema cards finish immediately
    const mo = must(s.players[0].hand.find((c) => c.definitionId === 'MILITARY_ORDER'));
    expect(nextChoicesV2(s, R, { seat: 0, cardInstanceId: mo.id, partial: [] })).toMatchObject({
      canFinish: true,
      declaration: {},
    });
  });
});

describe('V2-B preview', () => {
  it('deterministic preview = the committed public events; no state / RNG change', () => {
    const s = midgame();
    const before = JSON.stringify(s);
    for (const p of enumerateLegalPlaysV2(s, R, 0)) {
      const pv = previewPlayV2(s, R, p.action);
      const done = applyActionV2(s, R, p.action);
      if (!pv.ok || !done.ok) throw new Error('preview / apply failed');
      if (pv.kind === 'DETERMINISTIC') {
        expect(pv.events).toEqual(done.events.map((e) => projectEventV2(e, 0)));
        expect(pv.apAfter).toBe(done.state.players[0].currentAP);
      } else {
        expect(pv.drawCount).toBeGreaterThan(0);
        const delta = done.state.players[0].hand.length - s.players[0].hand.length;
        expect(delta).toBeGreaterThanOrEqual(pv.handDelta.min);
        expect(delta).toBeLessThanOrEqual(pv.handDelta.max);
      }
    }
    expect(JSON.stringify(s)).toBe(before);
  });

  it('errors equal applyActionV2 errors', () => {
    const s = midgame();
    const bad: unknown[] = [
      play(s, 0, 'PINCER', { attackerIds: ['I0'], targetId: 'C1' }),
      play(s, 0, 'FIRST_STRIKE', { unitId: 'I0', destination: { x: 3, y: 2 } }),
      { type: 'PLAY_CARD', seat: 0, cardInstanceId: 'nope', params: {} },
      { ...play(s, 0, 'SUPPLY', {}), seat: 1 },
      'junk',
    ];
    for (const b of bad) {
      const pv = previewPlayV2(s, R, b);
      const ap = applyActionV2(s, R, b);
      expect(pv.ok).toBe(false);
      expect(ap.ok).toBe(false);
      if (!pv.ok && !ap.ok) expect(pv.error.code).toBe(ap.error.code);
    }
  });

  it('hidden preview: counts only (draw count, hand range, reshuffle)', () => {
    let s = midgame();
    s = arrange(s, 0, {
      hand: ['SUPPLY', 'ATTACK', 'ATTACK', 'ATTACK', 'ATTACK', 'ASSAULT', 'ASSAULT'],
      deckOnly: ['MOBILIZE'],
    });
    s = withAP(s, 0, 4, 4);
    const pv = previewPlayV2(s, R, play(s, 0, 'SUPPLY', {}));
    expect(pv).toMatchObject({
      ok: true,
      kind: 'HIDDEN',
      drawCount: 3,
      mayReshuffle: true,
      handDelta: { min: -1, max: 1 },
    });
  });
});

/** Two authority states that differ ONLY in information hidden from seat 0. */
function hiddenTwin(s: GameStateV2): GameStateV2 {
  const p0 = s.players[0];
  const p1 = s.players[1];
  const pool1 = [...p1.hand, ...p1.deck];
  const hand1 = [...pool1].reverse().slice(0, p1.hand.length);
  const deck1 = pool1.filter((c) => !hand1.includes(c));
  return {
    ...s,
    players: [
      { ...p0, deck: [...p0.deck].reverse(), rngState: (p0.rngState ^ 0x5a5a5a5a) >>> 0 },
      { ...p1, hand: hand1, deck: deck1, rngState: (p1.rngState + 1) >>> 0 },
    ],
  };
}

describe('V2-B hidden-state noninterference', () => {
  it('every query of seat 0 is identical for states differing only in hidden information', () => {
    const s = midgame();
    const t = hiddenTwin(s);
    expect(t.players[1].hand.map((c) => c.definitionId)).not.toEqual(
      s.players[1].hand.map((c) => c.definitionId),
    );
    const viewer: Seat = 0;
    const plays = enumerateLegalPlaysV2(s, R, viewer);
    expect(JSON.stringify(enumerateLegalPlaysV2(t, R, viewer))).toBe(JSON.stringify(plays));
    for (const p of plays) {
      expect(JSON.stringify(previewPlayV2(t, R, p.action))).toBe(
        JSON.stringify(previewPlayV2(s, R, p.action)),
      );
    }
    for (const c of s.players[0].hand) {
      const q = { seat: viewer, cardInstanceId: c.id, partial: [] };
      expect(JSON.stringify(nextChoicesV2(t, R, q))).toBe(JSON.stringify(nextChoicesV2(s, R, q)));
    }
    const enemyCard = must(s.players[1].hand[0]);
    for (const input of [
      { type: 'PLAY_CARD', seat: 0, cardInstanceId: enemyCard.id, params: {} },
      { type: 'PLAY_CARD', seat: 0, cardInstanceId: 'zz', params: {} },
    ]) {
      const a = applyActionV2(s, R, input);
      const b = applyActionV2(t, R, input);
      expect(JSON.stringify(b.ok ? null : b.error)).toBe(JSON.stringify(a.ok ? null : a.error));
    }
  });

  it('the opponent never receives card ids or drawn card kinds', () => {
    const s = midgame();
    const r = applyActionV2(s, R, play(s, 0, 'MILITARY_ORDER', {}));
    if (!r.ok) throw new Error(r.error.code);
    const seen = r.events.map((e) => projectEventV2(e, 1));
    expect(JSON.stringify(seen)).not.toMatch(/s0-[0-9a-f]{8}/);
    const drawn = seen.find((e) => e.type === 'CARDS_DRAWN');
    expect(drawn).toEqual({ type: 'CARDS_DRAWN', seat: 0, count: 2 });
    expect(JSON.stringify(r.events.map((e) => projectEventV2(e, 'SPECTATOR')))).not.toMatch(
      /s0-[0-9a-f]{8}/,
    );
  });
});

describe('V2-B determinism', () => {
  const playout = (seed: number): string => {
    let s = battle();
    let rng = seed;
    const next = () => {
      rng = (Math.imul(rng, 1103515245) + 12345) >>> 0;
      return rng;
    };
    for (let i = 0; i < 60 && s.result === null; i += 1) {
      const plays = enumerateLegalPlaysV2(s, R, s.turn.activeSeat);
      const pick = plays.length === 0 || next() % 4 === 0 ? null : plays[next() % plays.length];
      s = pick === null || pick === undefined ? endTurn(s) : apply(s, pick.action);
    }
    return JSON.stringify(s);
  };

  it('the same seed and inputs give the same final state', () => {
    expect(playout(3)).toBe(playout(3));
    expect(playout(3)).not.toBe(playout(4));
  });
});

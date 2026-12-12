import { describe, expect, it } from 'vitest';
import type { CardIdV2 } from '../../../src/game/v2/config/card-ids';
import { V2_BALANCED } from '../../../src/game/v2/config/decks';
import type { MultiMoveParams } from '../../../src/game/v2/domain/action';
import type { GameStateV2 } from '../../../src/game/v2/domain/state';
import { applyActionV2, createBattleV2 } from '../../../src/game/v2/engine/apply';
import { choiceKey, type CardChoiceV2 } from '../../../src/game/v2/legal/choices';
import {
  enumerateLegalPlaysV2,
  legalPlaysOfCardV2,
  type LegalPlayV2,
  type LegalQueryStatsV2,
} from '../../../src/game/v2/legal/enumerate';
import { nextChoicesV2 } from '../../../src/game/v2/legal/next-choices';
import {
  R,
  advScene,
  bruteForce,
  bruteSequence,
  handCard,
  kingsAt,
  must,
  reject,
  standardSetup,
  thaw,
  unit,
} from './helpers';

const stats = (): LegalQueryStatsV2 => ({
  candidates: 0,
  resolverCalls: 0,
  precheckCalls: 0,
  stepCalls: 0,
});

/** A crowded board where every V2-C.1 card has several legal declarations. */
function crowded(hand: CardIdV2[], ap = 10): GameStateV2 {
  return advScene(
    [
      unit('K0', 0, 'KING', 3, 1),
      unit('I0', 0, 'INFANTRY', 3, 3),
      unit('I2', 0, 'INFANTRY', 2, 2),
      unit('A0', 0, 'ARCHER', 1, 1),
      unit('A2', 0, 'ARCHER', 5, 1),
      unit('C0', 0, 'CAVALRY', 4, 3),
      unit('K1', 1, 'KING', 3, 6, 1),
      unit('I1', 1, 'INFANTRY', 3, 4, 2),
      unit('A1', 1, 'ARCHER', 1, 4),
      unit('C1', 1, 'CAVALRY', 5, 4),
      unit('I3', 1, 'INFANTRY', 2, 5),
    ],
    hand,
    ap,
  );
}

const SEQUENCE_CARDS: CardIdV2[] = [
  'MARCH',
  'REPOSITION',
  'FORCED_MARCH',
  'ARROW_VOLLEY',
  'DECISIVE_BATTLE',
];

/**
 * Tree check of the step-by-step query against the complete enumeration: for every prefix of
 * every legal declaration, the prefix-driven answer equals the answer filtered from the full
 * listing (next choice keys, canFinish, terminalVictory, declaration).
 */
function checkQueryTree(s: GameStateV2, plays: readonly LegalPlayV2[], cardId: string): number {
  const prefixes = new Map<string, CardChoiceV2[]>([['', []]]);
  for (const p of plays) {
    for (let i = 1; i <= p.choices.length; i += 1) {
      const pre = p.choices.slice(0, i);
      prefixes.set(pre.map(choiceKey).join('|'), pre);
    }
  }
  for (const [key, partial] of prefixes) {
    const got = nextChoicesV2(s, R, { seat: 0, cardInstanceId: cardId, partial });
    const through = plays.filter(
      (p) => p.choices.slice(0, partial.length).map(choiceKey).join('|') === key,
    );
    const exact = through.find((p) => p.choices.length === partial.length);
    const nextKeys = [
      ...new Set(
        through
          .filter((p) => p.choices.length > partial.length)
          .map((p) => choiceKey(must(p.choices[partial.length]))),
      ),
    ].sort();
    expect(got.partialValid).toBe(through.length > 0);
    expect(got.canFinish).toBe(exact !== undefined);
    expect(got.terminalVictory).toBe(exact?.terminalVictory ?? false);
    expect(got.declaration).toEqual(exact?.action.params ?? null);
    expect(got.needsMoreChoices).toBe(got.partialValid && !got.canFinish);
    expect(got.nextOptions.map((o) => choiceKey(o.choice)).sort()).toEqual(nextKeys);
    for (const o of got.nextOptions) {
      const ext = [...partial, o.choice];
      const completes = through.some(
        (p) =>
          p.choices.length === ext.length &&
          p.choices.map(choiceKey).join('|') === ext.map(choiceKey).join('|'),
      );
      expect(o.completesDeclaration).toBe(completes);
    }
  }
  return prefixes.size;
}

describe('V2-C.1 prefix-driven legal enumeration', () => {
  it('sequence cards: identical legal set AND order as the brute-force full-resolver reference', () => {
    for (const kind of SEQUENCE_CARDS) {
      const s = crowded([kind]);
      const card = handCard(s, 0, kind);
      const st = stats();
      const fast = legalPlaysOfCardV2(s, R, 0, card, st).map((p) => JSON.stringify(p.action));
      const ref = bruteSequence(s, 0, card);
      expect(fast, kind).toEqual(ref.plays);
      expect(fast.length, kind).toBeGreaterThan(0);
      expect(st.resolverCalls, kind).toBe(0); // the shared step rule, never the full resolver
      expect(st.stepCalls, kind).toBeLessThan(ref.calls);
    }
  });

  it('FULL_ADVANCE: 1-, 2- and 3-unit declarations equal the reference on a small board', () => {
    const s = advScene(
      [
        ...kingsAt([3, 0], [0, 6]),
        unit('I0', 0, 'INFANTRY', 3, 4),
        unit('A0', 0, 'ARCHER', 2, 2),
        unit('I1', 1, 'INFANTRY', 5, 5),
      ],
      ['FULL_ADVANCE'],
    );
    const card = handCard(s, 0, 'FULL_ADVANCE');
    const plays = legalPlaysOfCardV2(s, R, 0, card);
    expect(plays.map((p) => JSON.stringify(p.action))).toEqual(bruteSequence(s, 0, card).plays);
    const lengths = new Set(
      plays.map((p) => (p.action.params as { moves: unknown[] }).moves.length),
    );
    expect([...lengths].sort()).toEqual([1, 2, 3]);
    // I0 (3,4) → (3,5) → … : a winning step is always the last one
    for (const p of plays) {
      const { moves } = p.action.params as MultiMoveParams;
      const win = moves.findIndex((m) => m.destination.x === 3 && m.destination.y === 6);
      if (win >= 0) {
        expect(win).toBe(moves.length - 1);
        expect(p.terminalVictory).toBe(true);
      }
    }
  });

  it('single-step V2-C.1 cards equal the brute-force reference (pruned candidates)', () => {
    const s = crowded([
      'HEAVY_STRIKE',
      'PRECISE_SHOT',
      'CAVALRY_CHARGE',
      'SWAP_POSITIONS',
      'SWEEP',
    ]);
    const plays = enumerateLegalPlaysV2(s, R, 0);
    const fast = plays.map((p) => JSON.stringify(p.action));
    const kinds = new Set(plays.map((p) => p.action.cardInstanceId));
    expect(kinds.size).toBe(5);
    // brute force for these schemas: every own × own / own × cell × enemy / own candidate
    const ref: string[] = [];
    for (const c of s.players[0].hand) {
      const own = s.units.filter((u) => u.owner === 0).map((u) => u.id);
      const enemy = s.units.filter((u) => u.owner === 1).map((u) => u.id);
      const params: unknown[] = [];
      if (c.definitionId === 'SWAP_POSITIONS')
        for (const a of own) for (const b of own) if (a !== b) params.push({ unitIds: [a, b] });
      if (c.definitionId === 'SWEEP') for (const u of own) params.push({ unitId: u });
      if (c.definitionId === 'HEAVY_STRIKE' || c.definitionId === 'PRECISE_SHOT')
        for (const a of own) for (const t of enemy) params.push({ attackerId: a, targetId: t });
      if (c.definitionId === 'CAVALRY_CHARGE')
        for (const u of own)
          for (let y = 0; y < 7; y += 1)
            for (let x = 0; x < 7; x += 1) {
              params.push({ unitId: u, destination: { x, y }, targetId: null });
              for (const t of enemy) params.push({ unitId: u, destination: { x, y }, targetId: t });
            }
      for (const p of params) {
        const a = {
          type: 'PLAY_CARD',
          seat: 0,
          cardInstanceId: c.id,
          params: p,
          expectedStateVersion: s.stateVersion,
        };
        if (applyActionV2(s, R, a).ok) ref.push(JSON.stringify(a));
      }
    }
    expect(fast).toEqual(ref);
  });

  it('the V2-B reference is unchanged for the 12 core cards (V2-C.1 did not touch them)', () => {
    const s = crowded(['MOBILIZE', 'ATTACK', 'MILITARY_ORDER', 'LAST_STAND']);
    expect(enumerateLegalPlaysV2(s, R, 0).map((p) => JSON.stringify(p.action))).toEqual(
      bruteForce(s, 0).plays,
    );
  });

  it('every enumerated declaration executes; flags match the committed result', () => {
    for (const kind of [...SEQUENCE_CARDS, 'SWEEP', 'CAVALRY_CHARGE'] as CardIdV2[]) {
      const s = crowded([kind]);
      for (const p of legalPlaysOfCardV2(s, R, 0, handCard(s, 0, kind))) {
        const r = applyActionV2(s, R, p.action);
        expect(r.ok, `${kind} ${JSON.stringify(p.action.params)}`).toBe(true);
        if (!r.ok) continue;
        expect(r.state.result !== null).toBe(p.terminalVictory);
        expect(r.events.some((e) => e.type === 'ATTACK_CANCELLED')).toBe(p.cancelsLaterStep);
      }
    }
  });

  it('deterministic order: the same answer twice and from an independent copy of the state', () => {
    const s = crowded(['FULL_ADVANCE', 'DECISIVE_BATTLE', 'FORCED_MARCH', 'ARROW_VOLLEY']);
    const a = enumerateLegalPlaysV2(s, R, 0);
    expect(enumerateLegalPlaysV2(thaw(s), R, 0)).toEqual(a);
    expect(enumerateLegalPlaysV2(s, R, 0)).toEqual(a);
  });

  it('AP short → no declaration and no candidate work; unimplemented cards never appear', () => {
    const s = crowded(['FULL_ADVANCE', 'DECISIVE_BATTLE'], 4);
    const st = stats();
    expect(enumerateLegalPlaysV2(s, R, 0, st)).toEqual([]);
    expect(st).toEqual(stats());
    const p = s.players[0];
    const forged = { id: must(p.hand[0]).id, definitionId: 'VALOR' as const };
    const f = { ...s, players: [{ ...p, hand: [forged] }, s.players[1]] as const };
    expect(enumerateLegalPlaysV2(f, R, 0)).toEqual([]);
    expect(
      reject(f, {
        type: 'PLAY_CARD',
        seat: 0,
        cardInstanceId: forged.id,
        params: { unitId: 'I0' },
      }),
    ).toBe('CARD_NOT_IMPLEMENTED');
    const balanced = createBattleV2(R, standardSetup(), { deck: V2_BALANCED });
    expect(balanced.ok ? null : balanced.error.code).toBe('DECK_HAS_UNIMPLEMENTED_CARD');
  });
});

describe('V2-C.1 step-by-step query (prefix-driven)', () => {
  it('equals the answer filtered from the complete enumeration, for every prefix', () => {
    for (const kind of [
      ...SEQUENCE_CARDS,
      'SWAP_POSITIONS',
      'SWEEP',
      'CAVALRY_CHARGE',
    ] as CardIdV2[]) {
      const s = crowded([kind]);
      const card = handCard(s, 0, kind);
      const n = checkQueryTree(s, legalPlaysOfCardV2(s, R, 0, card), card.id);
      expect(n).toBeGreaterThan(1);
    }
  });

  it('a 1..N card can finish after one step and still offer more; mandatory steps cannot', () => {
    const s = crowded(['FULL_ADVANCE', 'FORCED_MARCH']);
    const fa = handCard(s, 0, 'FULL_ADVANCE').id;
    const one = nextChoicesV2(s, R, {
      seat: 0,
      cardInstanceId: fa,
      partial: [
        { kind: 'UNIT', unitId: 'I2' },
        { kind: 'CELL', position: { x: 2, y: 3 } },
      ],
    });
    expect([one.canFinish, one.needsMoreChoices, one.nextOptions.length > 0]).toEqual([
      true,
      false,
      true,
    ]);
    expect(one.declaration).toEqual({ moves: [{ unitId: 'I2', destination: { x: 2, y: 3 } }] });
    const fm = handCard(s, 0, 'FORCED_MARCH').id;
    const half = nextChoicesV2(s, R, {
      seat: 0,
      cardInstanceId: fm,
      partial: [
        { kind: 'UNIT', unitId: 'I2' },
        { kind: 'CELL', position: { x: 2, y: 3 } },
      ],
    });
    expect([half.canFinish, half.needsMoreChoices]).toEqual([false, true]);
    expect(half.nextOptions.every((o) => o.choice.kind === 'CELL' && o.completesDeclaration)).toBe(
      true,
    );
  });

  it('terminal victory: the winning choice completes the declaration; nothing follows', () => {
    const s = advScene(
      [
        ...kingsAt([3, 0], [0, 6]),
        unit('I0', 0, 'INFANTRY', 3, 5),
        unit('I2', 0, 'INFANTRY', 1, 1),
      ],
      ['FORCED_MARCH'],
    );
    const id = handCard(s, 0, 'FORCED_MARCH').id;
    const r = nextChoicesV2(s, R, {
      seat: 0,
      cardInstanceId: id,
      partial: [{ kind: 'UNIT', unitId: 'I0' }],
    });
    const win = must(
      r.nextOptions.find((o) => o.choice.kind === 'CELL' && o.choice.position.y === 6),
    );
    expect([win.terminalVictory, win.completesDeclaration]).toEqual([true, true]);
    const after = nextChoicesV2(s, R, {
      seat: 0,
      cardInstanceId: id,
      partial: [{ kind: 'UNIT', unitId: 'I0' }, win.choice],
    });
    expect([after.canFinish, after.terminalVictory, after.nextOptions]).toEqual([true, true, []]);
    expect(after.declaration).toEqual({ unitId: 'I0', path: [{ x: 3, y: 6 }] });
  });

  it('ghost targets: the cancelled follow-up is offered and flagged', () => {
    const s = advScene(
      [
        ...kingsAt(),
        unit('A0', 0, 'ARCHER', 1, 1),
        unit('A2', 0, 'ARCHER', 5, 1),
        unit('I1', 1, 'INFANTRY', 3, 2, 2), // 2 HP: one arrow (with the counter) kills it
      ],
      ['ARROW_VOLLEY'],
    );
    const id = handCard(s, 0, 'ARROW_VOLLEY').id;
    const r = nextChoicesV2(s, R, {
      seat: 0,
      cardInstanceId: id,
      partial: [
        { kind: 'UNIT', unitId: 'A0' },
        { kind: 'TARGET', unitId: 'I1' },
        { kind: 'UNIT', unitId: 'A2' },
      ],
    });
    const ghost = r.nextOptions.find((o) => o.choice.kind === 'TARGET' && o.choice.unitId === 'I1');
    expect([ghost?.cancelsLaterStep, ghost?.completesDeclaration]).toEqual([true, true]);
    const n = checkQueryTree(s, legalPlaysOfCardV2(s, R, 0, handCard(s, 0, 'ARROW_VOLLEY')), id);
    expect(n).toBeGreaterThan(3);
  });

  it('invalid prefixes, a stale version and a card out of hand answer nothing', () => {
    const s = crowded(['MARCH']);
    const id = handCard(s, 0, 'MARCH').id;
    const q = (partial: CardChoiceV2[], extra: object = {}) =>
      nextChoicesV2(s, R, { seat: 0, cardInstanceId: id, partial, ...extra });
    expect(q([{ kind: 'UNIT', unitId: 'A0' }]).partialValid).toBe(false); // not infantry
    expect(q([{ kind: 'CELL', position: { x: 0, y: 0 } }]).partialValid).toBe(false);
    expect(
      q([
        { kind: 'UNIT', unitId: 'I0' },
        { kind: 'CELL', position: { x: 6, y: 6 } },
      ]).partialValid,
    ).toBe(false);
    const stale = q([], { expectedStateVersion: s.stateVersion + 1 });
    expect([stale.stale, stale.partialValid, stale.nextOptions]).toEqual([true, false, []]);
    expect(q([], { expectedStateVersion: s.stateVersion }).stale).toBe(false);
    expect(nextChoicesV2(s, R, { seat: 0, cardInstanceId: 'nope', partial: [] }).partialValid).toBe(
      false,
    );
    expect(nextChoicesV2(s, R, { seat: 1, cardInstanceId: id, partial: [] }).partialValid).toBe(
      false,
    );
    const poor = crowded(['MARCH'], 1);
    expect(
      nextChoicesV2(poor, R, {
        seat: 0,
        cardInstanceId: handCard(poor, 0, 'MARCH').id,
        partial: [],
      }).partialValid,
    ).toBe(false);
  });

  it('a legal declaration goes stale once the state changes (expectedStateVersion)', () => {
    const s = crowded(['MARCH', 'MOBILIZE']);
    const p = must(legalPlaysOfCardV2(s, R, 0, handCard(s, 0, 'MARCH'))[0]);
    const moved = applyActionV2(s, R, {
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: handCard(s, 0, 'MOBILIZE').id,
      params: { unitId: 'A2', destination: { x: 6, y: 2 } },
    });
    expect(moved.ok).toBe(true);
    if (moved.ok) expect(reject(moved.state, p.action)).toBe('STALE_STATE_VERSION');
  });

  it('hidden information never changes the answers (opponent hand, own deck order, RNG)', () => {
    const s = crowded(['FULL_ADVANCE', 'ARROW_VOLLEY', 'SWEEP', 'FORCED_MARCH']);
    const p0 = s.players[0];
    const p1 = s.players[1];
    const other: GameStateV2 = {
      ...s,
      players: [
        { ...p0, deck: [...p0.deck].reverse(), rngState: (p0.rngState + 7) >>> 0 },
        {
          ...p1,
          hand: [...p1.deck.slice(0, 3)],
          deck: [...p1.hand, ...p1.deck.slice(3)],
          rngState: 1,
        },
      ],
    };
    expect(enumerateLegalPlaysV2(other, R, 0)).toEqual(enumerateLegalPlaysV2(s, R, 0));
    for (const kind of ['FULL_ADVANCE', 'ARROW_VOLLEY'] as CardIdV2[]) {
      const q = { seat: 0 as const, cardInstanceId: handCard(s, 0, kind).id, partial: [] };
      expect(nextChoicesV2(other, R, q)).toEqual(nextChoicesV2(s, R, q));
    }
  });
});

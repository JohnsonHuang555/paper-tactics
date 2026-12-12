import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CardIdV2 } from '../../../src/game/v2/config/card-ids';
import {
  V2_ADVANCED_TEST,
  V2_CORE_TEST,
  V2_DEFENSE_TEST,
  type DeckDefinitionV2,
} from '../../../src/game/v2/config/decks';
import { projectEventV2 } from '../../../src/game/v2/domain/event';
import type { GameStateV2 } from '../../../src/game/v2/domain/state';
import { applyActionV2, createBattleV2 } from '../../../src/game/v2/engine/apply';
import {
  enumerateLegalPlaysV2,
  legalPlaysOfCardV2,
  type LegalQueryStatsV2,
} from '../../../src/game/v2/legal/enumerate';
import { nextChoicesV2 } from '../../../src/game/v2/legal/next-choices';
import { previewPlayV2 } from '../../../src/game/v2/legal/preview';
import {
  R,
  bruteForce,
  bruteSequence,
  checkQueryTree,
  defScene,
  handCard,
  must,
  standardSetup,
  thaw,
  unit,
  withHp,
  withShield,
} from './helpers';

const stats = (): LegalQueryStatsV2 => ({
  candidates: 0,
  resolverCalls: 0,
  precheckCalls: 0,
  stepCalls: 0,
});

/** A contact board: several attackers, damaged / shielded units, a killable target. */
function board(hand: CardIdV2[], valorOn: string[] = []): GameStateV2 {
  const s = defScene(
    [
      unit('K0', 0, 'KING', 3, 1),
      withHp(unit('I0', 0, 'INFANTRY', 3, 3), 2),
      unit('I2', 0, 'INFANTRY', 2, 4),
      unit('A0', 0, 'ARCHER', 1, 1),
      withHp(unit('C0', 0, 'CAVALRY', 4, 4), 1),
      unit('K1', 1, 'KING', 3, 6, 1),
      withShield(unit('I1', 1, 'INFANTRY', 3, 4, 2), 1),
      unit('A1', 1, 'ARCHER', 1, 4, 1),
      unit('C1', 1, 'CAVALRY', 4, 5),
      unit('I3', 1, 'INFANTRY', 2, 5),
    ],
    hand,
  );
  return {
    ...s,
    statuses: valorOn.map((unitId) => ({
      kind: 'VALOR',
      unitId,
      seat: 0,
      grantedOnTurn: s.turn.turnNumber,
    })),
  };
}

const NEW_SEQUENCE: CardIdV2[] = ['HIT_AND_RUN', 'CHAIN_ATTACK'];
const NEW_SINGLE: CardIdV2[] = ['RESCUE', 'IRON_WALL', 'STRONGHOLD', 'VALOR'];

describe('V2-C.2 legal enumeration and step-by-step query', () => {
  it('HIT_AND_RUN / CHAIN_ATTACK: identical set AND order as the full-resolver brute reference', () => {
    for (const valor of [[], ['I0', 'C0']]) {
      for (const kind of NEW_SEQUENCE) {
        const s = board([kind], valor);
        const card = handCard(s, 0, kind);
        const st = stats();
        const fast = legalPlaysOfCardV2(s, R, 0, card, st).map((p) => JSON.stringify(p.action));
        const ref = bruteSequence(s, 0, card);
        expect(fast, kind).toEqual(ref.plays);
        expect(fast.length, kind).toBeGreaterThan(3);
        expect(st.resolverCalls, kind).toBe(0);
        expect(st.stepCalls, kind).toBeLessThan(ref.calls);
      }
    }
  });

  it('the 4 single-step cards equal the brute reference; VALOR excludes current holders', () => {
    const s = board(NEW_SINGLE, ['I2']);
    expect(enumerateLegalPlaysV2(s, R, 0).map((p) => JSON.stringify(p.action))).toEqual(
      bruteForce(s, 0).plays,
    );
    const valorTargets = legalPlaysOfCardV2(s, R, 0, handCard(s, 0, 'VALOR')).map(
      (p) => (p.action.params as { unitId: string }).unitId,
    );
    expect(valorTargets).toEqual(['K0', 'I0', 'A0', 'C0']);
  });

  it('every prefix: the lazy query equals the answer filtered from the complete listing', () => {
    for (const kind of [...NEW_SEQUENCE, ...NEW_SINGLE]) {
      const s = board([kind], ['I0']);
      const card = handCard(s, 0, kind);
      const plays = legalPlaysOfCardV2(s, R, 0, card);
      expect(plays.length, kind).toBeGreaterThan(0);
      // IRON_WALL has no choices: its only prefix is the empty one
      const prefixes = checkQueryTree(s, plays, card.id);
      expect(prefixes, kind).toBeGreaterThanOrEqual(kind === 'IRON_WALL' ? 1 : 3);
    }
  });

  it('same-unit choice format: step 2 is a CELL (HIT_AND_RUN) or a TARGET (CHAIN_ATTACK) only', () => {
    const s = board(NEW_SEQUENCE);
    const har = nextChoicesV2(s, R, {
      seat: 0,
      cardInstanceId: handCard(s, 0, 'HIT_AND_RUN').id,
      partial: [
        { kind: 'UNIT', unitId: 'I0' },
        { kind: 'TARGET', unitId: 'I1' }, // shielded: survives, so the move is mandatory
      ],
    });
    expect(har.needsMoreChoices).toBe(true);
    expect(har.nextOptions.length).toBeGreaterThan(0);
    expect(har.nextOptions.every((o) => o.choice.kind === 'CELL' && o.completesDeclaration)).toBe(
      true,
    );
    const ch = nextChoicesV2(s, R, {
      seat: 0,
      cardInstanceId: handCard(s, 0, 'CHAIN_ATTACK').id,
      partial: [
        { kind: 'UNIT', unitId: 'C0' },
        { kind: 'TARGET', unitId: 'C1' },
      ],
    });
    // C0 (4,4) neighbours C1 and I1: the 2nd hit offers both targets, nothing else
    expect(ch.nextOptions.map((o) => o.choice)).toEqual([
      { kind: 'TARGET', unitId: 'C1' },
      { kind: 'TARGET', unitId: 'I1' },
    ]);
    // a decapitating first hit is a terminal option: nothing follows
    const k = nextChoicesV2(s, R, {
      seat: 0,
      cardInstanceId: handCard(s, 0, 'CHAIN_ATTACK').id,
      partial: [{ kind: 'UNIT', unitId: 'C0' }],
    });
    expect(
      k.nextOptions.find((o) => o.choice.kind === 'TARGET' && o.choice.unitId === 'K1'),
    ).toBeUndefined();
  });

  it('every enumerated declaration executes, and its preview equals the committed result', () => {
    for (const kind of [
      ...NEW_SEQUENCE,
      ...NEW_SINGLE,
      'SWEEP',
      'PINCER',
      'DECISIVE_BATTLE',
    ] as CardIdV2[]) {
      const s = board([kind], ['I0', 'C0']);
      for (const p of legalPlaysOfCardV2(s, R, 0, handCard(s, 0, kind))) {
        const r = applyActionV2(s, R, p.action);
        expect(r.ok, `${kind} ${JSON.stringify(p.action.params)}`).toBe(true);
        if (!r.ok) continue;
        const pv = previewPlayV2(s, R, p.action);
        if (!pv.ok || pv.kind !== 'DETERMINISTIC')
          throw new Error('deterministic preview expected');
        expect(pv.events).toEqual(r.events.map((e) => projectEventV2(e, 0)));
        expect(pv.apAfter).toBe(r.state.players[0].currentAP);
        expect(pv.terminalVictory).toBe(r.state.result !== null);
        expect(r.state.result !== null).toBe(p.terminalVictory);
      }
    }
  });

  it('VALOR never turns the lazy query into a full listing (cost is one step ahead)', () => {
    const s = board(['CHAIN_ATTACK', 'HIT_AND_RUN'], ['I0', 'I2', 'C0']);
    for (const kind of NEW_SEQUENCE) {
      const id = handCard(s, 0, kind).id;
      const full = stats();
      const plays = legalPlaysOfCardV2(s, R, 0, handCard(s, 0, kind), full);
      const lazy = stats();
      nextChoicesV2(s, R, { seat: 0, cardInstanceId: id, partial: [] }, lazy);
      expect(plays.length).toBeGreaterThan(0);
      expect(lazy.stepCalls).toBeLessThanOrEqual(full.stepCalls);
    }
  });

  it('hidden information never changes the answers (opponent hand, own deck order, RNG)', () => {
    const s = board([...NEW_SEQUENCE, ...NEW_SINGLE], ['I0']);
    const [p0, p1] = s.players;
    const other: GameStateV2 = {
      ...s,
      players: [
        { ...p0, deck: [...p0.deck].reverse(), rngState: (p0.rngState + 11) >>> 0 },
        { ...p1, hand: p1.deck.slice(0, 4), deck: [...p1.hand, ...p1.deck.slice(4)], rngState: 3 },
      ],
    };
    expect(enumerateLegalPlaysV2(other, R, 0)).toEqual(enumerateLegalPlaysV2(s, R, 0));
    for (const kind of NEW_SEQUENCE) {
      const q = { seat: 0 as const, cardInstanceId: handCard(s, 0, kind).id, partial: [] };
      expect(nextChoicesV2(other, R, q)).toEqual(nextChoicesV2(s, R, q));
    }
  });
});

describe('V2-C.2 F01 card instance identity', () => {
  it('a caller-supplied kind is never trusted: same id, other kind → nothing', () => {
    const s = board(['CHAIN_ATTACK', 'RESCUE', 'ATTACK']);
    for (const [real, claimed] of [
      ['CHAIN_ATTACK', 'ATTACK'], // sequence card claimed as a single-step card
      ['ATTACK', 'CHAIN_ATTACK'], // and the reverse
      ['RESCUE', 'VALOR'], // two UNIT-schema cards
    ] as const) {
      const card = handCard(s, 0, real);
      expect(legalPlaysOfCardV2(s, R, 0, { id: card.id, definitionId: claimed })).toEqual([]);
      expect(legalPlaysOfCardV2(s, R, 0, card).length, real).toBeGreaterThan(0);
    }
    // an id not in the hand (even with a real kind) answers nothing
    expect(legalPlaysOfCardV2(s, R, 0, { id: 'nope', definitionId: 'ATTACK' })).toEqual([]);
    const opp = must(s.players[1].hand[0]);
    expect(legalPlaysOfCardV2(s, R, 0, opp)).toEqual([]);
  });
});

describe('V2-C.2 F02 deck canonicalization', () => {
  const reordered = (d: DeckDefinitionV2): DeckDefinitionV2 => ({
    id: d.id,
    cards: Object.fromEntries(Object.entries(d.cards).reverse()),
  });

  it('a registered deck builds the same deck, hand, ids and RNG whatever the input key order', () => {
    for (const deck of [V2_CORE_TEST, V2_ADVANCED_TEST, V2_DEFENSE_TEST]) {
      for (const seed of [1, 0xdeadbeef]) {
        const setup = { ...standardSetup(), seed };
        const a = createBattleV2(R, setup, { deck });
        const b = createBattleV2(R, setup, { deck: reordered(deck) });
        expect(a.ok && b.ok).toBe(true);
        if (!a.ok || !b.ok) continue;
        expect(Object.keys(reordered(deck).cards)).not.toEqual(Object.keys(deck.cards));
        expect(b.state).toEqual(a.state);
        expect(b.events).toEqual(a.events);
      }
    }
  });

  it('registered decks keep their registry order (historical results unchanged)', () => {
    // passing the registry object itself is exactly the pre-F02 path: a reordered input must give
    // the same players as that path, i.e. canonicalization never re-sorts a registered deck
    for (const deck of [V2_CORE_TEST, V2_ADVANCED_TEST]) {
      const viaRegistry = createBattleV2(R, standardSetup(), { deck });
      const viaCopy = createBattleV2(R, standardSetup(), { deck: reordered(deck) });
      if (!viaRegistry.ok || !viaCopy.ok) throw new Error('battle expected');
      expect(viaCopy.state.players).toEqual(viaRegistry.state.players);
      const kinds = [...viaRegistry.state.players[0].hand, ...viaRegistry.state.players[0].deck];
      expect(kinds.map((c) => c.id)).toHaveLength(30);
    }
  });

  it('the state stays valid and conserves card instances through a V2-C.2 turn', () => {
    let s = board(['VALOR', 'CHAIN_ATTACK', 'RESCUE', 'IRON_WALL'], []);
    const ids = (x: GameStateV2) =>
      x.players.map((p) =>
        [...p.deck, ...p.hand, ...p.discardPile].map((c) => `${c.id}:${c.definitionId}`).sort(),
      );
    const before = ids(s);
    for (const kind of ['VALOR', 'CHAIN_ATTACK', 'RESCUE'] as CardIdV2[]) {
      const p = must(legalPlaysOfCardV2(s, R, 0, handCard(s, 0, kind))[0]);
      const r = applyActionV2(s, R, p.action);
      if (!r.ok) throw new Error(r.error.code);
      s = r.state;
    }
    expect(ids(s)).toEqual(before);
    expect(ids(thaw(s))).toEqual(before);
  });
});

describe('V2-C.2 F03 status-aware gates', () => {
  it('only engine/atomic.ts calls the raw movement / range rules (one gate each for statuses)', () => {
    const root = join(process.cwd(), 'src/game/v2');
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? files(join(dir, e.name))
          : e.name.endsWith('.ts')
            ? [join(dir, e.name)]
            : [],
      );
    const offenders = files(root)
      .filter((f) => !f.endsWith(join('engine', 'atomic.ts')))
      .filter((f) =>
        /\b(planMovement|isTargetInAttackRange|computeDamage)\b/.test(readFileSync(f, 'utf8')),
      );
    expect(offenders).toEqual([]);
  });
});

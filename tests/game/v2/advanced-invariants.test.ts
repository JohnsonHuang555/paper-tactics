import { describe, expect, it } from 'vitest';
import { IMPLEMENTED_CARD_IDS_V2 } from '../../../src/game/v2/config/card-ids';
import {
  KNOWN_DECKS_V2,
  V2_ADVANCED_TEST,
  V2_BALANCED,
  V2_CORE_TEST,
  deckIdentityIssue,
  validateDeckV2,
} from '../../../src/game/v2/config/decks';
import { stepIntegrityIssue } from '../../../src/game/v2/cards/work';
import type { GameStateV2 } from '../../../src/game/v2/domain/state';
import { applyActionV2, createBattleV2, DECK_SIZE_V2 } from '../../../src/game/v2/engine/apply';
import { validateStateV2 } from '../../../src/game/v2/engine/validate';
import { legalPlaysOfCardV2 } from '../../../src/game/v2/legal/enumerate';
import { hiddenDrawSummaryV2 } from '../../../src/game/v2/legal/preview';
import {
  R,
  advBattle,
  advScene,
  apply,
  handCard,
  kingsAt,
  must,
  play,
  standardSetup,
  unit,
  withAP,
} from './helpers';

const v = (s: GameStateV2) => validateStateV2(s, R, DECK_SIZE_V2).join(' | ');

describe('V2-C.1 F08 deck identity', () => {
  it('a registered deck id must carry exactly its registered contents', () => {
    const forged = { id: 'V2_CORE_TEST', cards: { ...V2_ADVANCED_TEST.cards } };
    expect(validateDeckV2(forged, 30)).toEqual([]); // a valid deck…
    const r = createBattleV2(R, standardSetup(), { deck: forged });
    expect(r.ok ? null : r.error.code).toBe('INVALID_DECK'); // …but not under that id
    expect(deckIdentityIssue(forged)).toContain('registered with different contents');
    // the same contents in another object (or another key order) are the same deck
    const copy = {
      id: 'V2_CORE_TEST',
      cards: Object.fromEntries(Object.entries(V2_CORE_TEST.cards).reverse()),
    };
    expect(deckIdentityIssue(copy)).toBeNull();
    expect(createBattleV2(R, standardSetup(), { deck: copy }).ok).toBe(true);
    // unregistered ids stay allowed (engine tests); the preview then stays conservative
    const custom = { id: 'MY_TEST', cards: { ...V2_ADVANCED_TEST.cards } };
    const c = createBattleV2(R, standardSetup(), { deck: custom });
    expect(c.ok).toBe(true);
    if (c.ok) {
      const p = c.state.players[0];
      const s = {
        ...c.state,
        players: [
          { ...p, discardPile: [must(p.deck[0])], deck: p.deck.slice(1) },
          c.state.players[1],
        ] as const,
      };
      expect(hiddenDrawSummaryV2(s, R, 0, 2).mayReshuffle).toBe(true);
    }
  });

  it('decks: V2_CORE_TEST unchanged, V2_ADVANCED_TEST valid (30, implemented only), V2_BALANCED rejected', () => {
    expect(V2_CORE_TEST.cards).toEqual({
      MOBILIZE: 4,
      GALLOP: 3,
      RETREAT: 2,
      ATTACK: 4,
      ASSAULT: 3,
      PINCER: 2,
      FIRST_STRIKE: 2,
      FORTIFY: 2,
      PROTECT_KING: 2,
      MILITARY_ORDER: 2,
      SUPPLY: 2,
      LAST_STAND: 2,
    });
    expect(validateDeckV2(V2_ADVANCED_TEST, 30)).toEqual([]);
    const advanced = Object.keys(V2_ADVANCED_TEST.cards);
    for (const id of [
      'MARCH',
      'REPOSITION',
      'FORCED_MARCH',
      'SWAP_POSITIONS',
      'FULL_ADVANCE',
      'HEAVY_STRIKE',
      'ARROW_VOLLEY',
      'CAVALRY_CHARGE',
      'PRECISE_SHOT',
      'SWEEP',
      'DECISIVE_BATTLE',
    ]) {
      expect(advanced).toContain(id);
    }
    expect(
      advanced.every((id) => (IMPLEMENTED_CARD_IDS_V2 as readonly string[]).includes(id)),
    ).toBe(true);
    expect(Object.keys(KNOWN_DECKS_V2).sort()).toEqual([
      'V2_ADVANCED_TEST',
      'V2_BALANCED',
      'V2_CORE_TEST',
      'V2_DEFENSE_TEST',
    ]);
    expect(advBattle().deckId).toBe('V2_ADVANCED_TEST');
    const b = createBattleV2(R, standardSetup(), { deck: V2_BALANCED });
    expect(b.ok ? null : b.error.code).toBe('DECK_HAS_UNIMPLEMENTED_CARD');
    // the player-facing default deck is still V2_BALANCED → a V2 match still cannot start
    const d = createBattleV2(R, standardSetup());
    expect(d.ok ? null : d.error.code).toBe('DECK_HAS_UNIMPLEMENTED_CARD');
  });
});

describe('V2-C.1 F09 state invariants', () => {
  it('exactly one king per seat during BATTLE', () => {
    const s = advBattle();
    expect(v(s)).toBe('');
    const twoKings = { ...s, units: [...s.units, unit('K9', 1, 'KING', 0, 3)] };
    expect(v(twoKings)).toContain('seat 1 has 2 kings, expected 1 during BATTLE');
    expect(v({ ...s, units: s.units.filter((u) => u.id !== 'K0') })).toContain(
      'seat 0 has 0 kings',
    );
  });

  it('terminal boards: KING_KILLED ⇒ only the loser’s king is gone; BASE_CAPTURED ⇒ unit on base', () => {
    const s = advBattle();
    const fin = (result: GameStateV2['result'], units = s.units): GameStateV2 => ({
      ...s,
      phase: 'FINISHED',
      result,
      units,
    });
    const killed = { kind: 'WIN', winner: 0, reason: 'KING_KILLED' } as const;
    expect(v(fin(killed))).toContain('seat 1 has 1 kings, expected 0 after KING_KILLED');
    expect(
      v(
        fin(
          killed,
          s.units.filter((u) => u.id !== 'K1'),
        ),
      ),
    ).toBe('');
    expect(
      v(
        fin(
          killed,
          s.units.filter((u) => u.type !== 'KING'),
        ),
      ),
    ).toContain('seat 0 has 0 kings');
    const captured = { kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' } as const;
    expect(v(fin(captured))).toContain('BASE_CAPTURED without a winner unit on the enemy base');
    const onBase = s.units.map((u) =>
      u.id === 'K1'
        ? { ...u, position: { x: 0, y: 6 } }
        : u.id === 'I0'
          ? { ...u, position: { x: 3, y: 6 } }
          : u,
    );
    expect(v(fin(captured, onBase))).toBe('');
    expect(v(fin({ kind: 'WIN', winner: 1, reason: 'SURRENDER' }))).toBe('');
    expect(
      v(
        fin(
          { kind: 'WIN', winner: 1, reason: 'SURRENDER' },
          s.units.filter((u) => u.id !== 'K0'),
        ),
      ),
    ).toContain('seat 0 has 0 kings');
  });

  it('multi-step integrity is checked after every atomic step', () => {
    const s = advBattle();
    expect(stepIntegrityIssue(s)).toBeNull();
    const k0 = must(s.units.find((u) => u.id === 'K0'));
    expect(
      stepIntegrityIssue({ ...s, units: [...s.units, { ...k0, id: 'X', type: 'INFANTRY' }] }),
    ).toContain('two units on');
    expect(
      stepIntegrityIssue({ ...s, units: [...s.units, { ...k0, position: { x: 0, y: 3 } }] }),
    ).toContain('duplicate unit');
    expect(
      stepIntegrityIssue({
        ...s,
        units: [...s.units, { ...k0, id: 'K9', position: { x: 0, y: 3 } }],
      }),
    ).toContain('more than one king');
  });

  it('every multi-step V2-C.1 play conserves card instances and passes the commit invariants', () => {
    let s = advScene(
      [
        ...kingsAt([3, 0], [6, 6]),
        unit('I0', 0, 'INFANTRY', 3, 3),
        unit('I2', 0, 'INFANTRY', 2, 2),
        unit('A0', 0, 'ARCHER', 1, 1),
        unit('C0', 0, 'CAVALRY', 4, 3),
        unit('I1', 1, 'INFANTRY', 3, 4, 2),
        unit('A1', 1, 'ARCHER', 1, 4),
      ],
      ['FULL_ADVANCE', 'DECISIVE_BATTLE'],
    );
    const ids = (x: GameStateV2) =>
      [0, 1].map((seat) => {
        const p = x.players[seat as 0 | 1];
        return [...p.deck, ...p.hand, ...p.discardPile]
          .map((c) => `${c.id}:${c.definitionId}`)
          .sort();
      });
    const before = ids(s);
    for (const kind of ['FULL_ADVANCE', 'DECISIVE_BATTLE'] as const) {
      s = withAP(s, 0, 10, 10);
      const plays = legalPlaysOfCardV2(s, R, 0, handCard(s, 0, kind));
      const last = must(plays.at(-1)); // the deepest declaration in preorder
      s = apply(s, last.action);
      expect(v(s)).toBe('');
      expect(ids(s)).toEqual(before);
    }
  });
});

describe('V2-C.1 replay determinism', () => {
  it('the same setup and the same accepted inputs give the same states and events', () => {
    const script = (s0: GameStateV2) => {
      let s = s0;
      const log: string[] = [];
      const step = (input: unknown) => {
        const r = applyActionV2(s, R, input);
        if (!r.ok) throw new Error(r.error.code);
        s = r.state;
        log.push(JSON.stringify(r.events));
      };
      step(
        play(s, 0, 'FULL_ADVANCE', {
          moves: [
            { unitId: 'I2', destination: { x: 2, y: 3 } },
            { unitId: 'C0', destination: { x: 4, y: 5 } },
          ],
        }),
      );
      step(play(s, 0, 'ARROW_VOLLEY', { attacks: [{ attackerId: 'A0', targetId: 'A1' }] }));
      step({ type: 'END_TURN', seat: 0 });
      return { s, log };
    };
    const fresh = () =>
      advScene(
        [
          ...kingsAt(),
          unit('I2', 0, 'INFANTRY', 2, 2),
          unit('A0', 0, 'ARCHER', 1, 1),
          unit('C0', 0, 'CAVALRY', 4, 3),
          unit('A1', 1, 'ARCHER', 1, 4),
          unit('I1', 1, 'INFANTRY', 5, 5),
        ],
        ['FULL_ADVANCE', 'ARROW_VOLLEY'],
      );
    const a = script(fresh());
    const b = script(fresh());
    expect(b.s).toEqual(a.s);
    expect(b.log).toEqual(a.log);
  });
});

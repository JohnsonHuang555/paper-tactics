/**
 * Phase 1D.1 §40 G (privacy / non-interference of DECISIONS) and canonical
 * actions (§20, §40 F). Decisions, scores, node counts and the AI random
 * stream must be identical for identical visible inputs.
 */
import { describe, expect, it } from 'vitest';
import {
  applyMatchAction,
  createAgentContext,
  validateMatchState,
  type MatchState,
} from '../../../src/game';
import { createAgentRandomState } from '../../../src/game/ai/agent-random';
import {
  dedupeForSearch,
  exactActionKey,
  searchEquivalenceKey,
  semanticOutcomeKey,
} from '../../../src/game/ai/canonical-action';
import { buildSyntheticBattle, sandboxApply } from '../../../src/game/ai/search/search-sandbox';
import { chooseAgentAction } from '../../../src/game/ai/strategy';
import { resolvePlayCard } from '../../../src/game/cards/card-resolution';
import { deepFreeze } from '../../../src/game/config/ruleset';
import type { GameAction } from '../../../src/game/domain/action';
import type { CardInstance } from '../../../src/game/domain/card';
import type { GameState } from '../../../src/game/domain/game-state';
import type { BattleMatchState } from '../../../src/game/domain/match';
import { RULES, snapshot } from '../helpers';
import { board, config, K0, K1, STRATEGIES } from './ai-helpers';
import { realBattle } from './fixtures';

/** Re-deal seat `s`'s hidden zones; `ownDeckOnly` permutes only the deck (hand unchanged). */
function rehide(m: BattleMatchState, s: 0 | 1, rot: number, ownDeckOnly = false): BattleMatchState {
  const p = m.battle.players[s];
  let hand = p.hand;
  let deck: CardInstance[];
  if (ownDeckOnly) {
    deck = p.deck.map((_, i) => p.deck[(i + rot) % p.deck.length] as CardInstance).reverse();
  } else {
    const pool = [...p.deck, ...p.hand];
    const r = pool.map((_, i) => pool[(i + rot) % pool.length] as CardInstance).reverse();
    hand = r.slice(0, p.hand.length);
    deck = r.slice(p.hand.length);
  }
  const players = m.battle.players.map((x, i) =>
    i === s ? { ...x, hand, deck } : x,
  ) as unknown as BattleMatchState['battle']['players'];
  const next = deepFreeze({ ...m, battle: { ...m.battle, players } });
  expect(validateMatchState(next, RULES)).toEqual([]);
  return next;
}

const decideFull = (s: MatchState, seat: 0 | 1, id: (typeof STRATEGIES)[number], seed = 4) => {
  const c = createAgentContext(s, RULES, seat);
  if (!c.ok) throw new Error('ctx');
  return chooseAgentAction({
    context: c.context,
    rules: RULES,
    randomState: createAgentRandomState(seed, seat),
    config: config(id),
  });
};

describe('G. decisions never depend on hidden information', { timeout: 120_000 }, () => {
  it('different enemy hands / deck orders → identical decisions, scores, node counts, AI stream', () => {
    for (const seed of [20261205, 8]) {
      const b = realBattle(seed);
      if (b.kind !== 'BATTLE') throw new Error('battle');
      const seat = b.battle.turn.activeSeat;
      const enemy = seat === 0 ? 1 : 0;
      for (const id of STRATEGIES) {
        const base = snapshot(decideFull(b, seat, id));
        for (const rot of [3, 11]) {
          expect(snapshot(decideFull(rehide(b, enemy, rot), seat, id))).toBe(base);
        }
      }
    }
  });

  it('the AI cannot see its OWN future draws: own deck order never changes a decision (conversions included)', () => {
    const b = board({
      units: [
        K0,
        K1,
        { id: 'C1', owner: 0, type: 'CAVALRY', x: 0, y: 1 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 6, y: 5 },
      ],
      hands: [['ARROW_VOLLEY', 'CAVALRY_CHARGE', 'ASSAULT'], []],
      actionPoints: 0,
      hadPlayerActionThisTurn: true,
    });
    for (const id of STRATEGIES) {
      const base = snapshot(decideFull(b, 0, id));
      for (const rot of [1, 7, 13])
        expect(snapshot(decideFull(rehide(b, 0, rot, true), 0, id))).toBe(base);
    }
  });

  it('the synthetic sandbox state is a function of the observation only', () => {
    const b = realBattle(77);
    if (b.kind !== 'BATTLE') throw new Error('battle');
    const seat = b.battle.turn.activeSeat;
    const view = (m: MatchState) => {
      const c = createAgentContext(m, RULES, seat);
      if (!c.ok || c.context.observation.phase !== 'BATTLE') throw new Error('ctx');
      return c.context.observation;
    };
    const a = buildSyntheticBattle(view(b), RULES, seat);
    const z = buildSyntheticBattle(view(rehide(b, seat === 0 ? 1 : 0, 5)), RULES, seat);
    expect(a).not.toBeNull();
    expect(snapshot(a)).toBe(snapshot(z));
    // never a real hidden id: opponent cards and own deck cards are synthetic placeholders
    const real = new Set(
      [
        ...b.battle.players[0].deck,
        ...b.battle.players[1].deck,
        ...b.battle.players[seat === 0 ? 1 : 0].hand,
      ].map((c) => c.id),
    );
    const st = a?.state as GameState;
    for (const p of st.players) for (const c of [...p.deck]) expect(real.has(c.id)).toBe(false);
    expect(st.players[0].rngState).not.toBe(b.battle.players[0].rngState);
  });

  it('decisions never touch the authoritative state (RNG, AP, version, cards)', () => {
    const b = realBattle(5);
    const before = snapshot(b);
    for (const id of STRATEGIES) for (const seat of [0, 1] as const) decideFull(b, seat, id);
    expect(snapshot(b)).toBe(before);
  });
});

describe('canonical actions', { timeout: 120_000 }, () => {
  const twoAssaults = board({
    units: [
      K0,
      K1,
      { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 3 },
      { id: 'e1', owner: 1, type: 'INFANTRY', x: 2, y: 4 },
      { id: 'e2', owner: 1, type: 'INFANTRY', x: 6, y: 6 },
    ],
    hands: [['ASSAULT', 'ASSAULT', 'MARCH'], []],
  });

  it('exact keys keep instances apart; search keys merge instances of one definition', () => {
    const c = createAgentContext(twoAssaults, RULES, 0);
    if (!c.ok || c.context.observation.phase !== 'BATTLE' || c.context.observation.own === null)
      throw new Error('ctx');
    const hand = c.context.observation.own.hand;
    const plays = c.context.legalActions.filter(
      (a) =>
        a.type === 'PLAY_CARD' &&
        hand.find((h) => h.id === a.cardInstanceId)?.definitionId === 'ASSAULT',
    );
    expect(new Set(plays.map(exactActionKey)).size).toBe(plays.length);
    const groups = new Set(plays.map((a) => searchEquivalenceKey(a, hand)));
    expect(groups.size).toBe(plays.length / 2);
    const { representatives, merged } = dedupeForSearch(c.context.legalActions, hand);
    expect(merged).toBe(plays.length / 2);
    for (const r of representatives) expect(applyMatchAction(twoAssaults, RULES, r).ok).toBe(true);
    // the representative is the EARLIEST-acquired instance
    const rep = representatives.find((a) => a.type === 'PLAY_CARD' && plays.includes(a));
    expect(rep?.type === 'PLAY_CARD' && rep.cardInstanceId).toBe(
      hand.find((h) => h.definitionId === 'ASSAULT')?.id,
    );
  });

  it('search-equivalent members produce the same board / AP / result (only instance identity differs)', () => {
    for (const s of [
      twoAssaults,
      realBattle(9),
      realBattle(10, 'ARCHER_PRESSURE', 'CAVALRY_RUSH'),
    ]) {
      if (s.kind !== 'BATTLE') continue;
      const seat = s.battle.turn.activeSeat;
      const c = createAgentContext(s, RULES, seat);
      if (!c.ok || c.context.observation.phase !== 'BATTLE' || c.context.observation.own === null)
        throw new Error('ctx');
      const sb = buildSyntheticBattle(c.context.observation, RULES, seat);
      if (sb === null) throw new Error('sandbox');
      const hand = c.context.observation.own.hand;
      const byKey = new Map<string, string>();
      for (const a of c.context.legalActions as GameAction[]) {
        const r = sandboxApply(sb.state, RULES, a);
        if (r.kind !== 'NEXT') continue;
        const norm = JSON.stringify({
          units: r.state.units,
          turn: { ...r.state.turn },
          result: r.state.result,
          hand: r.state.players[seat].hand.map((h) => h.definitionId).sort(),
        });
        const k = searchEquivalenceKey(a, hand);
        const prev = byKey.get(k);
        if (prev === undefined) byKey.set(k, norm);
        else expect(norm).toBe(prev);
      }
    }
  });

  it('semantic key: a volley whose first arrow wins equals the one-arrow volley; different outcomes differ', () => {
    const s = board({
      units: [
        K0,
        { ...K1, x: 3, y: 4, hp: 1 },
        { id: 'A1', owner: 0, type: 'ARCHER', x: 3, y: 1 },
        { id: 'A2', owner: 0, type: 'ARCHER', x: 1, y: 2 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 1, y: 4 },
      ],
      hands: [['ARROW_VOLLEY'], []],
    });
    const card = s.battle.players[0].hand[0]?.id as string;
    const volley = (attacks: { attackerId: string; targetId: string }[]) =>
      ({
        type: 'PLAY_CARD',
        seat: 0,
        cardInstanceId: card,
        mode: 'EXCLUSIVE',
        params: { attacks },
      }) as const;
    const key = (a: ReturnType<typeof volley>) => {
      const r = resolvePlayCard(s.battle, RULES, a);
      if (!r.ok) throw new Error(r.error.code);
      return semanticOutcomeKey(r.state, r.events);
    };
    const one = key(volley([{ attackerId: 'A1', targetId: 'K1' }]));
    const two = key(
      volley([
        { attackerId: 'A1', targetId: 'K1' },
        { attackerId: 'A2', targetId: 'e1' },
      ]),
    );
    const other = key(volley([{ attackerId: 'A2', targetId: 'e1' }]));
    expect(two).toBe(one);
    expect(other).not.toBe(one);
  });
});

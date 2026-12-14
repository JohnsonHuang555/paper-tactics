import { describe, it, expect } from 'vitest';
import {
  BEAM_V2,
  GREEDY_V2,
  decideV2,
  projectPlayerStateV2,
  CARD_IDS_V2,
  createBattleV2,
  legalPlaysOfCardV2,
  type CardIdV2,
  type GameStateV2,
} from '../../../src/game/v2';
import {
  V2_ADVANCED_TEST,
  V2_BALANCED,
  V2_DEFENSE_TEST,
  V2_CORE_TEST,
} from '../../../src/game/v2/config/decks';
import { iterateCardPlaysV2 } from '../../../src/game/v2/legal/enumerate';
import { previewBoard } from '../../../src/game/v2/ai/sandbox';
import { cardConservationIssues } from '../../../src/game/v2/engine/validate';
import {
  apply,
  arrange,
  handCard,
  kingsAt,
  must,
  play,
  R,
  reject,
  standardSetup,
  unit,
  withAP,
  withUnits,
  withHp,
} from './helpers';

const extra = {
  id: 'AI_DISASTERS',
  cards: { FOG: 1, FROST: 1, HEAVENLY_FIRE: 1, EARTHQUAKE: 1, ATTACK: 26 },
};
const board = [
  ...kingsAt(),
  withHp(unit('I', 0, 'INFANTRY', 2, 2), 2),
  unit('A', 0, 'ARCHER', 1, 1),
  unit('C', 0, 'CAVALRY', 4, 2),
  unit('E', 1, 'INFANTRY', 2, 3),
  unit('B', 1, 'ARCHER', 3, 2),
  unit('D', 1, 'CAVALRY', 4, 4),
];
function setup(hand: CardIdV2[], units = board) {
  const deck = must(
    [V2_BALANCED, V2_ADVANCED_TEST, V2_CORE_TEST, V2_DEFENSE_TEST, extra].find((d) =>
      hand.every((k) => Object.hasOwn(d.cards, k)),
    ),
  );
  const r = createBattleV2(R, standardSetup(), { deck });
  if (!r.ok) throw new Error(r.error.message);
  return withAP(withUnits(arrange(r.state, 0, { hand }), units), 0, 10);
}
const view = (s: GameStateV2) => projectPlayerStateV2(s, s.turn.activeSeat);
const decide = (s: GameStateV2, budget = BEAM_V2) => must(decideV2(view(s), budget));
describe('V2 AI decisions', () => {
  it.each(CARD_IDS_V2)('chooses and commits %s in a reachable tactical role', (kind) => {
    let s = setup([kind]);
    if (kind === 'MARCH' || kind === 'FULL_ADVANCE')
      s = setup([kind], [unit('I', 0, 'INFANTRY', 3, 4), ...kingsAt()]);
    if (kind === 'SWAP_POSITIONS')
      s = setup(
        [kind],
        [...kingsAt(), unit('I', 0, 'INFANTRY', 3, 4), unit('A', 0, 'ARCHER', 3, 5)],
      );
    if (kind === 'PINCER') s = setup([kind], [...board, unit('J', 0, 'INFANTRY', 1, 3)]);
    if (kind === 'REGROUP') s = setup([kind, 'GALLOP'], kingsAt());
    if (kind === 'LAST_STAND') s = withAP(setup([kind, 'ATTACK']), 0, 0, 1);
    const decision = decide(s);
    expect(decision.action).toMatchObject({
      type: 'PLAY_CARD',
      cardInstanceId: handCard(s, 0, kind).id,
      expectedStateVersion: s.stateVersion,
    });
    const next = apply(s, decision.action);
    expect(next.stateVersion).toBe(s.stateVersion + 1);
    expect(cardConservationIssues(s, next)).toEqual([]);
  });
  it('only beam sees a win through temporary AP, then replans from the committed version', () => {
    const s = withAP(
      setup(
        ['LAST_STAND', 'ATTACK'],
        [...kingsAt().map((u) => withHp(u, 1)), unit('I', 0, 'INFANTRY', 3, 5)],
      ),
      0,
      0,
      1,
    );
    expect(decide(s, GREEDY_V2).action.type).toBe('END_TURN');
    const first = decide(s);
    expect(first.depth).toBe(2);
    const t = apply(s, first.action);
    expect(reject(t, first.action)).toBe('STALE_STATE_VERSION');
    const done = apply(t, decide(t).action);
    expect(done.result).toMatchObject({ winner: 0 });
    expect(decideV2(view(done))).toBeNull();
  });
  it('projects counts, never hidden zones, instance ids or RNG, even on a hostile state', () => {
    const s = setup(['MILITARY_ORDER', 'SCOUT', 'REGROUP', 'SUPPLY', 'GALLOP']);
    const hidden = (n: number) =>
      new Proxy([], {
        get(_, key) {
          if (key === 'length') return n;
          throw new Error('read secret');
        },
      });
    const guard = (seat: 0 | 1) => {
      const p = s.players[seat];
      return {
        ...p,
        hand: seat === 0 ? p.hand : hidden(p.hand.length),
        deck: hidden(p.deck.length),
        get rngState(): number {
          throw new Error('RNG');
        },
      };
    };
    const protectedState = { ...s, players: [guard(0), guard(1)] as const };
    const v = view(protectedState);
    expect(v).toEqual(view(s));
    expect(v.players[1]).not.toHaveProperty('hand');
    expect(JSON.stringify(v)).not.toContain('rngState');
    expect(JSON.stringify(v)).not.toContain(must(s.players[1].hand[0]).id);
    expect(() => previewBoard(v).players[0].deck[0]).toThrow('Hidden card');
    const changed = {
      ...s,
      players: [
        { ...s.players[0], deck: [...s.players[0].deck].reverse(), rngState: 555 },
        { ...s.players[1], hand: [...s.players[1].hand].reverse(), rngState: 123 },
      ] as const,
    };
    expect(decide(protectedState)).toEqual(decide(changed));
    expect(decide(s).hiddenLeaves).toBeGreaterThan(0);
    expect(decideV2(projectPlayerStateV2(s, 1))).toBeNull();
    expect(decideV2(projectPlayerStateV2(s, 'SPECTATOR'))).toBeNull();
  });
  it('stops at each hidden effect and handles private choices even on zero budget', () => {
    for (const kind of ['MILITARY_ORDER', 'SUPPLY', 'SCOUT', 'REGROUP'] as const) {
      const s = kind === 'REGROUP' ? setup([kind, 'GALLOP'], kingsAt()) : setup([kind]);
      expect(decide(s)).toMatchObject({ depth: 1, expanded: 1, hiddenLeaves: 1 });
    }
    const s = arrange(setup(['SCOUT'], kingsAt()), 0, {
      hand: ['SCOUT'],
      deckTop: ['GALLOP', 'SUPPLY', 'ATTACK'],
    });
    const t = apply(s, play(s, 0, 'SCOUT', {}));
    for (const observer of [1, 'SPECTATOR'] as const) {
      const v = projectPlayerStateV2(t, observer);
      expect(v.pendingChoice).toBeNull();
      for (const c of must(t.pendingChoice).options)
        expect(JSON.stringify(v)).not.toContain('"' + c.id + '"');
    }
    const choice = decide(t, { ...GREEDY_V2, maxExpandedNodes: 0 });
    expect(choice.action).toMatchObject({
      type: 'CHOOSE_CARD',
      cardInstanceId: must(t.pendingChoice).options[2]?.id,
    });
    expect(apply(t, choice.action).pendingChoice).toBeNull();
  });
  it('stops DFS on the first candidate, rotates across kinds and leaves full UI enumeration intact', () => {
    const s = setup(['FULL_ADVANCE', 'ATTACK', 'ATTACK']);
    const card = handCard(s, 0, 'FULL_ADVANCE');
    const stats = { candidates: 0, stepCalls: 0, resolverCalls: 0, precheckCalls: 0 };
    const stream = iterateCardPlaysV2(s, R, 0, card, stats);
    const first = stream.next().value;
    expect(stats.stepCalls).toBe(1);
    const all = legalPlaysOfCardV2(s, R, 0, card);
    expect(all.length).toBeGreaterThan(100);
    expect(first).toEqual(all[0]);
    expect(decide(s, { ...BEAM_V2, maxExpandedNodes: 2 })).toMatchObject({
      expanded: 2,
      action: { cardInstanceId: handCard(s, 0, 'ATTACK').id },
    });
    expect(decide(s, { ...GREEDY_V2, maxCandidatesPerStep: 1 }).expanded).toBe(1);
    expect(decide(s, { ...BEAM_V2, maxDepth: 0 }).action.type).toBe('END_TURN');
    expect(legalPlaysOfCardV2(s, R, 0, card)).toEqual(all);
  });
  it('replays fixed-seed decisions for both seats within the same node limits', () => {
    for (const seed of [42, 117]) {
      const r = createBattleV2(R, standardSetup(seed, seed === 42 ? 0 : 1));
      if (!r.ok) throw new Error(r.error.message);
      let s = r.state;
      const budget = { ...BEAM_V2, maxExpandedNodes: 32, maxDepth: 3 };
      for (let n = 0; n < 24 && s.phase === 'BATTLE'; n++) {
        const d = decide(s, budget);
        expect(d).toEqual(
          decideV2(JSON.parse(JSON.stringify(view(s))) as ReturnType<typeof view>, budget),
        );
        expect(d.expanded).toBeLessThanOrEqual(32);
        expect(d.depth).toBeLessThanOrEqual(3);
        s = apply(s, d.action);
        expect(cardConservationIssues(r.state, s)).toEqual([]);
      }
    }
  });
});

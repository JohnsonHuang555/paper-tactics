/** Phase 1D.1a F04: guaranteed immediate-win detection, independent of the heuristic budget. */
import { describe, expect, it } from 'vitest';
import { applyMatchAction, createAgentContext, type MatchState } from '../../../src/game';
import type { CardId } from '../../../src/game/config/ruleset';
import type { GameAction } from '../../../src/game/domain/action';
import { couldWinImmediately } from '../../../src/game/ai/search/immediate-win';
import { RULES } from '../helpers';
import { board, config, decide, SMART } from './ai-helpers';

type U = Parameters<typeof board>[0]['units'][number];
const K0: U = { id: 'K0', owner: 0, type: 'KING', x: 0, y: 0 };
const k1 = (x: number, y: number, hp = 4, shield = 0): U => ({
  id: 'K1',
  owner: 1,
  type: 'KING',
  x,
  y,
  hp,
  shield,
});
const u = (id: string, type: U['type'], x: number, y: number, owner: 0 | 1 = 0): U => ({
  id,
  owner,
  type,
  x,
  y,
});

const mk = (units: U[], hand: CardId[], actionPoints = 1) =>
  board({
    units: [K0, ...units],
    hands: [hand, []],
    actionPoints,
    turnNumber: 10,
    hadPlayerActionThisTurn: true,
  });

/** Formally winning root actions (engine, not the AI). */
function winning(s: MatchState): GameAction[] {
  const c = createAgentContext(s, RULES, 0);
  if (!c.ok) throw new Error('ctx');
  return (c.context.legalActions as GameAction[]).filter((a) => {
    const r = applyMatchAction(s, RULES, a);
    const res = r.ok && r.state.kind === 'FINISHED' ? r.state.battle.result : null;
    return res?.kind === 'WIN' && res.winner === 0;
  });
}
const tiny = {
  search: { maxEvaluatedCandidates: 1, maxExpandedNodes: 1, maxDepth: 1, beamWidth: 1 },
};

const CASES: readonly { name: string; card: CardId | null; s: MatchState }[] = [
  { name: 'basic attack', card: null, s: mk([k1(5, 5, 1), u('I1', 'INFANTRY', 5, 4)], []) },
  { name: 'basic move onto base', card: null, s: mk([k1(6, 6), u('I1', 'INFANTRY', 3, 5)], []) },
  {
    name: 'ASSAULT',
    card: 'ASSAULT',
    s: mk([k1(5, 5, 2), u('I1', 'INFANTRY', 5, 4)], ['ASSAULT']),
  },
  {
    name: 'HEAVY_STRIKE',
    card: 'HEAVY_STRIKE',
    s: mk([k1(5, 5, 3), u('I1', 'INFANTRY', 5, 4)], ['HEAVY_STRIKE'], 2),
  },
  {
    name: 'PINCER',
    card: 'PINCER',
    s: mk([k1(5, 5, 2), u('I1', 'INFANTRY', 5, 4), u('I2', 'INFANTRY', 4, 5)], ['PINCER']),
  },
  {
    name: 'PINCER early victory (first hit kills)',
    card: 'PINCER',
    s: mk([k1(5, 5, 1), u('I1', 'INFANTRY', 5, 4), u('I2', 'INFANTRY', 4, 5)], ['PINCER'], 1),
  },
  {
    name: 'ARROW_VOLLEY',
    card: 'ARROW_VOLLEY',
    s: mk([k1(5, 5, 2), u('A1', 'ARCHER', 5, 3), u('A2', 'ARCHER', 3, 5)], ['ARROW_VOLLEY']),
  },
  {
    name: 'CAVALRY_CHARGE',
    card: 'CAVALRY_CHARGE',
    s: mk([k1(5, 5, 1), u('C1', 'CAVALRY', 5, 1)], ['CAVALRY_CHARGE']),
  },
  {
    name: 'CAVALRY_CHARGE onto the base (no target)',
    card: 'CAVALRY_CHARGE',
    s: mk([k1(6, 6), u('C1', 'CAVALRY', 3, 3)], ['CAVALRY_CHARGE']),
  },
  { name: 'MOBILIZE', card: 'MOBILIZE', s: mk([k1(6, 6), u('C1', 'CAVALRY', 3, 3)], ['MOBILIZE']) },
  { name: 'GALLOP', card: 'GALLOP', s: mk([k1(6, 6), u('C1', 'CAVALRY', 3, 2)], ['GALLOP']) },
  { name: 'MARCH', card: 'MARCH', s: mk([k1(6, 6), u('I1', 'INFANTRY', 3, 5)], ['MARCH']) },
  {
    name: 'REPOSITION',
    card: 'REPOSITION',
    s: mk([k1(6, 6), u('A1', 'ARCHER', 3, 5)], ['REPOSITION']),
  },
];

describe('F04 immediate win', () => {
  it.each(CASES)(
    '$name: the engine confirms a win and every non-random strategy takes one, even with a 1-candidate budget',
    ({ card, s }) => {
      const wins = winning(s);
      expect(wins.length).toBeGreaterThan(0);
      if (card !== null) {
        const c = createAgentContext(s, RULES, 0);
        if (!c.ok || c.context.observation.phase !== 'BATTLE') throw new Error('ctx');
        const own = c.context.observation.own;
        const cardIds = new Set(own?.hand.filter((h) => h.definitionId === card).map((h) => h.id));
        expect(wins.some((a) => a.type === 'PLAY_CARD' && cardIds.has(a.cardInstanceId))).toBe(
          true,
        );
      }
      for (const id of SMART) {
        for (const extra of [{}, tiny]) {
          const r = decide(s, 0, config(id, extra));
          if (!r.ok) throw new Error(r.reason);
          const after = applyMatchAction(s, RULES, r.action);
          const res =
            after.ok && after.state.kind === 'FINISHED' ? after.state.battle.result : null;
          expect(res?.kind === 'WIN' && res.winner, id).toBe(0);
        }
        const d = decide(s, 0, config(id, { ...tiny, diagnostics: 'SUMMARY' }));
        expect(d.ok && d.diagnostics?.reason, id).toMatch(/IMMEDIATE_WIN/);
        expect(d.ok && d.diagnostics?.work?.immediateWinResolverCount).toBeGreaterThan(0);
      }
    },
  );

  it('non-lethal king attacks earlier in legal order do not hide the winning card', () => {
    const s = CASES.find((c) => c.name === 'ASSAULT')?.s as MatchState;
    const c = createAgentContext(s, RULES, 0);
    if (!c.ok) throw new Error('ctx');
    const legal = c.context.legalActions as GameAction[];
    const basic = legal.findIndex((a) => a.type === 'BASIC_ATTACK' && a.targetId === 'K1');
    const win = legal.findIndex((a) => a.type === 'PLAY_CARD');
    expect(basic).toBeGreaterThanOrEqual(0);
    expect(basic).toBeLessThan(win);
    const r = decide(s, 0, config('BALANCED', tiny));
    expect(r.ok && r.action.type).toBe('PLAY_CARD');
  });

  it('no false positives: shield absorbs, occupied base, illegal path', () => {
    const shielded = mk([k1(5, 5, 1, 1), u('I1', 'INFANTRY', 5, 4)], []);
    const occupied = mk([k1(6, 6), u('X', 'INFANTRY', 3, 6, 1), u('I1', 'INFANTRY', 3, 5)], []);
    const blocked = mk(
      [k1(6, 6), u('X', 'INFANTRY', 3, 4, 1), u('C1', 'CAVALRY', 3, 3)],
      ['MOBILIZE'],
    );
    for (const s of [shielded, occupied, blocked]) {
      expect(winning(s)).toEqual([]);
      for (const id of SMART) {
        const r = decide(s, 0, config(id, { diagnostics: 'SUMMARY' }));
        expect(r.ok && r.diagnostics?.reason).not.toMatch(/IMMEDIATE_WIN/);
      }
    }
  });

  it('prefilter is sound: every engine-confirmed win names the enemy king or base', () => {
    for (const { s } of CASES) {
      for (const a of winning(s)) expect(couldWinImmediately(a, 'K1', { x: 3, y: 6 })).toBe(true);
    }
  });

  it('RANDOM keeps its contract (no win detection) and decisions are reproducible', () => {
    const s = CASES[2]?.s as MatchState;
    const a = decide(s, 0, 'RANDOM', 4);
    const b = decide(s, 0, 'RANDOM', 4);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.ok && a.diagnostics?.reason).not.toBe('IMMEDIATE_WIN');
    const t1 = decide(s, 0, config('TACTICAL', { diagnostics: 'DETAILED' }));
    const t2 = decide(s, 0, config('TACTICAL', { diagnostics: 'DETAILED' }));
    expect(JSON.stringify(t1)).toBe(JSON.stringify(t2));
  });
});

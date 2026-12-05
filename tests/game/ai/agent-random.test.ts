/** Phase 1D.1 §40 B: AI randomness is independent, reproducible and never the engine RNG. */
import { describe, expect, it } from 'vitest';
import { createAgentRandomState, createStrategyConfig } from '../../../src/game';
import { agentRandomIndex, isAgentRandomState } from '../../../src/game/ai/agent-random';
import { randomPick } from '../../../src/game/ai/action-policy';
import { deriveSeatRngState } from '../../../src/game/random/prng';
import type { MatchAction } from '../../../src/game/domain/action';
import { snapshot } from '../helpers';
import { decide } from './ai-helpers';
import { realBattle } from './fixtures';

const draws = (seed: number, seat: 0 | 1, n = 20) => {
  let rs = createAgentRandomState(seed, seat);
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const r = agentRandomIndex(rs, 1000);
    out.push(r.index);
    rs = r.next;
  }
  return out;
};

describe('AI random streams', { timeout: 120_000 }, () => {
  it('fixed seed reproduces; seats and seeds give different streams', () => {
    expect(draws(5, 0)).toEqual(draws(5, 0));
    expect(draws(5, 0)).not.toEqual(draws(5, 1));
    expect(draws(5, 0)).not.toEqual(draws(6, 0));
  });

  it('is never the engine deck stream of the same number', () => {
    for (const seed of [0, 1, 12345, 0xffffffff]) {
      for (const seat of [0, 1] as const) {
        expect(createAgentRandomState(seed, seat).state).not.toBe(deriveSeatRngState(seed, seat));
      }
    }
  });

  it('inputs are not mutated; invalid seeds / states are rejected', () => {
    const rs = Object.freeze(createAgentRandomState(9, 0));
    const before = snapshot(rs);
    agentRandomIndex(rs, 10);
    expect(snapshot(rs)).toBe(before);
    expect(() => createAgentRandomState(-1, 0)).toThrow();
    expect(() => createAgentRandomState(1.5, 0)).toThrow();
    expect(isAgentRandomState({ kind: 'AGENT_RNG', state: 2 ** 32 })).toBe(false);
    expect(isAgentRandomState(null)).toBe(false);
  });

  it('documented draw order: RANDOM hierarchical = family → card → mode → concrete', () => {
    const s = realBattle();
    const seat = s.kind === 'BATTLE' ? s.battle.turn.activeSeat : 0;
    const r = decide(s, seat, 'RANDOM', 3);
    expect(r.ok && r.diagnostics?.randomDraws).toBeGreaterThanOrEqual(2);
    const cards: MatchAction[] = [
      { type: 'PLAY_CARD', seat: 0, cardInstanceId: 'b', mode: 'GENERIC', params: { unitId: 'x' } },
      {
        type: 'PLAY_CARD',
        seat: 0,
        cardInstanceId: 'a',
        mode: 'EXCLUSIVE',
        params: { unitId: 'x' },
      },
    ];
    const hand = [
      { id: 'a', definitionId: 'FORTIFY' as const },
      { id: 'b', definitionId: 'FORTIFY' as const },
    ];
    const p = randomPick(cards, hand, createAgentRandomState(1, 0), 'HIERARCHICAL');
    expect(p?.draws).toBe(4); // family, card, mode, concrete
    const u = randomPick(cards, hand, createAgentRandomState(1, 0), 'UNIFORM_ACTIONS');
    expect(u?.draws).toBe(1);
    expect(randomPick([], hand, createAgentRandomState(1, 0), 'HIERARCHICAL')).toBeNull();
  });

  it('HIERARCHICAL does not over-weight cards with many declarations (vs UNIFORM_ACTIONS)', () => {
    const s = realBattle(21, 'ARCHER_PRESSURE', 'BALANCED');
    const seat = s.kind === 'BATTLE' ? s.battle.turn.activeSeat : 0;
    const count = (sampling: 'HIERARCHICAL' | 'UNIFORM_ACTIONS') => {
      const cfg = createStrategyConfig({ strategyId: 'RANDOM', randomSampling: sampling });
      if (!cfg.ok) throw new Error('cfg');
      let endTurns = 0;
      for (let seed = 1; seed <= 200; seed += 1) {
        const r = decide(s, seat, cfg.config, seed);
        if (r.ok && r.action.type === 'END_TURN') endTurns += 1;
      }
      return endTurns;
    };
    expect(count('HIERARCHICAL')).toBeGreaterThan(count('UNIFORM_ACTIONS'));
  });
});

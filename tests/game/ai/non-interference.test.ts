/**
 * Phase 1C.1 hidden-information NON-INTERFERENCE for the agent context:
 * a seat's AgentContext (observation + legal actions) and its visible events
 * are a function of that seat's information only. Changing anything the seat
 * may not know must not change any of them.
 */
import { describe, expect, it } from 'vitest';
import {
  createAgentContext,
  projectPlayerState,
  validateMatchState,
  type MatchEvent,
  type MatchState,
} from '../../../src/game';
import { deepFreeze } from '../../../src/game/config/ruleset';
import type { CardInstance } from '../../../src/game/domain/card';
import type { BattleMatchState } from '../../../src/game/domain/match';
import {
  projectEventForPlayer,
  projectEventsForPlayer,
} from '../../../src/game/view/event-projection';
import { RULES } from '../helpers';
import { agentContext, lock, newMatch, place, preset, run } from '../match/match-helpers';
import { realBattle } from './fixtures';

const ctxJson = (s: MatchState, seat: 0 | 1) => JSON.stringify(agentContext(s, seat));

describe('deployment non-interference', () => {
  // Seat 0 does the same thing in every world; seat 1 differs in units, types,
  // king position, lock-free history (edits, removals, clears, presets).
  const own = [place(0, 'KING', 3, 0), place(0, 'INFANTRY', 0, 1), place(0, 'ARCHER', 5, 0)];
  const worlds: { actions: unknown[] }[] = [
    { actions: [] },
    { actions: [preset(1, 'DEFENSIVE')] },
    { actions: [place(1, 'KING', 0, 6), place(1, 'CAVALRY', 1, 5), place(1, 'CAVALRY', 2, 5)] },
    {
      actions: [
        preset(1, 'CAVALRY_RUSH'),
        { type: 'CLEAR_DEPLOYMENT', seat: 1 },
        place(1, 'ARCHER', 4, 5),
        { type: 'AUTO_COMPLETE_DEPLOYMENT', seat: 1 },
      ],
    },
  ];

  it('different enemy formations / histories → identical own context and visible events', () => {
    const results = worlds.map((w) => {
      const r = run(newMatch().state, [...w.actions, ...own]);
      const seen = projectEventsForPlayer(r.events, 0).filter(
        // Own edits are visible to the owner; nothing of seat 1's secret history may appear.
        (e) => !('seat' in e) || e.seat === 0,
      );
      return {
        ctx: ctxJson(r.state, 0),
        events: JSON.stringify(projectEventsForPlayer(r.events, 0)),
        filtered: JSON.stringify(seen),
      };
    });
    for (const r of results) {
      expect(r.ctx).toBe(results[0]?.ctx);
      expect(r.events).toBe(results[0]?.events);
      expect(r.events).toBe(r.filtered);
    }
  });

  it('only the lock status of the enemy is public', () => {
    const a = run(newMatch().state, [preset(1, 'DEFENSIVE'), ...own]).state;
    const b = run(newMatch().state, [preset(1, 'BALANCED'), lock(1), ...own]).state;
    const va = agentContext(a, 0).observation;
    const vb = agentContext(b, 0).observation;
    expect(va.phase === 'DEPLOYMENT' && va.locked).toEqual([false, false]);
    expect(vb.phase === 'DEPLOYMENT' && vb.locked).toEqual([false, true]);
    expect({ ...va, locked: null }).toEqual({ ...vb, locked: null });
    expect(agentContext(a, 0).legalActions).toEqual(agentContext(b, 0).legalActions);
  });
});

/** Re-deal seat `s`'s hidden zones (hand + deck): same count, other cards, other order. */
function reshuffleHidden(m: BattleMatchState, s: 0 | 1, rot: number): BattleMatchState {
  const p = m.battle.players[s];
  const pool: CardInstance[] = [...p.deck, ...p.hand];
  const k = pool.length;
  const rotated = pool.map((_, i) => pool[(i + rot) % k] as CardInstance).reverse();
  const hand = rotated.slice(0, p.hand.length);
  const deck = rotated.slice(p.hand.length);
  const players = m.battle.players.map((x, i) => (i === s ? { ...x, hand, deck } : x)) as [
    typeof p,
    typeof p,
  ];
  const next = deepFreeze({ ...m, battle: { ...m.battle, players } });
  expect(validateMatchState(next, RULES)).toEqual([]); // card conservation kept
  return next;
}

describe('battle non-interference', () => {
  it('opponent hidden hand types and deck order never change own context', () => {
    for (const seed of [20261205, 7, 99]) {
      const b = realBattle(seed);
      if (b.kind !== 'BATTLE') throw new Error('expected BATTLE');
      const base = ctxJson(b, 0);
      const base1 = ctxJson(b, 1);
      for (const rot of [1, 5, 13]) {
        const v1 = reshuffleHidden(b, 1, rot);
        expect(JSON.stringify(v1.battle.players[1].hand)).not.toBe(
          JSON.stringify(b.battle.players[1].hand),
        );
        expect(ctxJson(v1, 0)).toBe(base);
        const v0 = reshuffleHidden(b, 0, rot);
        expect(ctxJson(v0, 1)).toBe(base1);
      }
    }
  });

  it('the observation never carries opponent card ids, deck order, seed or RNG', () => {
    const b = realBattle();
    if (b.kind !== 'BATTLE') throw new Error('expected BATTLE');
    for (const seat of [0, 1] as const) {
      const json = JSON.stringify(createAgentContext(b, RULES, seat));
      const opp = b.battle.players[seat === 0 ? 1 : 0];
      for (const c of [...opp.hand, ...opp.deck]) expect(json).not.toContain(c.id);
      for (const c of b.battle.players[seat].deck) expect(json).not.toContain(c.id);
      expect(json).not.toContain(String(b.seed));
      expect(json).not.toContain('rngState');
    }
  });
});

describe('fail-closed viewers and events', () => {
  it('spectator / invalid viewer gets no private deployment data; invalid agent seat gets nothing', () => {
    const s = run(newMatch().state, [preset(0, 'BALANCED'), preset(1, 'DEFENSIVE')]).state;
    for (const viewer of ['SPECTATOR', 2, -1, null, '0', undefined]) {
      const v = projectPlayerState(s, RULES, viewer);
      expect(v.viewer).toBe('SPECTATOR');
      expect(v.phase === 'DEPLOYMENT' && v.own).toBeNull();
      const r = createAgentContext(s, RULES, viewer as 0);
      expect(r.ok).toBe(false);
      expect(JSON.stringify(r)).not.toContain('u0-');
      expect(JSON.stringify(r)).not.toContain('u1-');
    }
  });

  it('unknown events are never forwarded', () => {
    const e = { type: 'SECRET_THING', seat: 0, seed: 1 } as unknown as MatchEvent;
    for (const viewer of [0, 1, 'SPECTATOR'] as const) {
      expect(projectEventForPlayer(e, viewer)).toBeNull();
    }
  });
});

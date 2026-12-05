/** Phase 1D.1 §40 D: board evaluation and tactical features. */
import { describe, expect, it } from 'vitest';
import { createAgentContext } from '../../../src/game';
import { DEFAULT_WEIGHTS } from '../../../src/game/ai/ai-config';
import {
  evaluate,
  NON_TERMINAL_BOUND,
  TERMINAL_LOSS,
  TERMINAL_WIN,
} from '../../../src/game/ai/evaluation/board-evaluation';
import { aliveOf, cardUtility } from '../../../src/game/ai/evaluation/card-value';
import {
  computeReach,
  hpLoss,
  rawDamage,
  threatOn,
} from '../../../src/game/ai/evaluation/features';
import { probabilityHolds } from '../../../src/game/ai/search/belief';
import { deckDefinitions } from '../../../src/game/cards/deck-manager';
import type { GameState } from '../../../src/game/domain/game-state';
import { positionKey } from '../../../src/game/domain/position';
import { getLegalMoves } from '../../../src/game/movement/legal-moves';
import { createBattleState, type UnitSpec } from '../../../src/game/testing/fixtures';
import { RULES } from '../helpers';
import { K0, K1 } from './ai-helpers';
import { realBattle } from './fixtures';

const W = DEFAULT_WEIGHTS.TURN_END_1D1A.BALANCED;
const belief = { unseen: deckDefinitions(RULES), handCount: 0 };
const ev = (state: GameState, seat: 0 | 1 = 0) =>
  evaluate({
    state,
    rules: RULES,
    seat,
    weights: W,
    cardPreference: {},
    enemyBelief: belief,
    apSpent: 0,
  });
const st = (units: UnitSpec[], extra: Partial<Parameters<typeof createBattleState>[0]> = {}) =>
  createBattleState({
    units,
    bases: [
      { x: 3, y: 0 },
      { x: 3, y: 6 },
    ],
    hands: [[], []],
    ...extra,
  });
const E1: UnitSpec = { id: 'e1', owner: 1, type: 'INFANTRY', x: 5, y: 5 };

describe('evaluation features', { timeout: 120_000 }, () => {
  it('the king is valued (cost 0 does not mean worthless) and HP loss hurts', () => {
    const full = ev(st([K0, K1, E1])).breakdown;
    const hurt = ev(st([{ ...K0, hp: 1 }, K1, E1])).breakdown;
    expect(full.kingSafety).toBeGreaterThan(0);
    expect(hurt.kingSafety).toBeLessThan(full.kingSafety);
    expect(hurt.total).toBeLessThan(full.total);
  });

  it('non-king HP and shields move the score in the right direction', () => {
    const I: UnitSpec = { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 1 };
    const a = ev(st([K0, K1, E1, I])).breakdown;
    const b = ev(st([K0, K1, E1, { ...I, hp: 2 }])).breakdown;
    const c = ev(st([K0, K1, E1, { ...I, shield: 2 }])).breakdown;
    expect(b.damage).toBeLessThan(a.damage);
    expect(c.shield).toBeGreaterThan(a.shield);
  });

  it('counters come from the formal ruleset (archer→infantry +1, none vs king)', () => {
    const s = st([
      K0,
      K1,
      { id: 'A', owner: 0, type: 'ARCHER', x: 1, y: 1 },
      { id: 'I', owner: 1, type: 'INFANTRY', x: 1, y: 3 },
      { id: 'C', owner: 1, type: 'CAVALRY', x: 4, y: 1 },
    ]);
    const u = (id: string) => s.units.find((x) => x.id === id) as GameState['units'][number];
    expect(rawDamage(RULES, u('A'), u('I'))).toBe(2);
    expect(rawDamage(RULES, u('A'), u('C'))).toBe(1);
    expect(rawDamage(RULES, u('C'), u('A'))).toBe(2);
    expect(rawDamage(RULES, u('A'), u('K1'))).toBe(1);
    expect(hpLoss({ ...u('I'), shield: 2 }, 2)).toBe(0);
    expect(hpLoss({ ...u('I'), shield: 1 }, 2)).toBe(1);
  });

  it('reach = the formal legal moves for every unit and profile (ZoC, straight lines, archer parity)', () => {
    const real = realBattle();
    if (real.kind !== 'BATTLE') throw new Error('battle');
    const boards: GameState[] = [
      real.battle,
      st([
        K0,
        K1,
        { id: 'C', owner: 0, type: 'CAVALRY', x: 2, y: 2 },
        { id: 'I', owner: 1, type: 'INFANTRY', x: 3, y: 3 },
        { id: 'A', owner: 0, type: 'ARCHER', x: 4, y: 2 },
        { id: 'C2', owner: 1, type: 'CAVALRY', x: 2, y: 4 },
      ]),
    ];
    for (const b of boards) {
      const s = b;
      for (const r of computeReach(s, RULES)) {
        const formal = getLegalMoves(s, RULES, r.unit.id, 'BASIC').map(positionKey).sort();
        expect([...r.basic.map(positionKey)].sort()).toEqual(formal);
        const m = RULES.units[r.unit.type].movement;
        const cardFormal = new Set<string>();
        for (const mode of ['NORMAL', 'GALLOP', 'REPOSITION'] as const) {
          if (
            (mode === 'GALLOP' && m.gallop === undefined) ||
            (mode === 'REPOSITION' && m.reposition === undefined)
          )
            continue;
          for (const p of getLegalMoves(s, RULES, r.unit.id, mode)) cardFormal.add(positionKey(p));
        }
        for (const p of r.basic) cardFormal.delete(positionKey(p));
        expect([...r.card.map(positionKey)].sort()).toEqual([...cardFormal].sort());
        if (r.unit.type === 'ARCHER') {
          const parity = (r.unit.position.x + r.unit.position.y) % 2;
          expect(r.basic.every((p) => (p.x + p.y) % 2 === parity)).toBe(true);
        }
      }
    }
  });

  it('infantry ZoC and straight lines limit cavalry reach', () => {
    const s = st([
      K0,
      K1,
      { id: 'C', owner: 0, type: 'CAVALRY', x: 2, y: 1 },
      { id: 'I', owner: 1, type: 'INFANTRY', x: 3, y: 3 },
    ]);
    const c = computeReach(s, RULES).find((r) => r.unit.id === 'C');
    const keys = new Set([...(c?.card ?? []), ...(c?.basic ?? [])].map(positionKey));
    expect(keys.has(positionKey({ x: 2, y: 3 }))).toBe(true); // stops in the ZoC cell
    expect(keys.has(positionKey({ x: 2, y: 4 }))).toBe(false); // cannot pass through ZoC
    expect(keys.has(positionKey({ x: 3, y: 2 }))).toBe(false); // no turning
  });

  it('bases are the FIXED cells: a king that left its base leaves an empty, threatened base', () => {
    const s = st([{ ...K0, x: 6, y: 0 }, K1, { id: 'e', owner: 1, type: 'CAVALRY', x: 3, y: 1 }]);
    expect(s.bases[0]).toEqual({ x: 3, y: 0 });
    const e = ev(s);
    expect(e.ownBaseThreat).toBe('POTENTIAL');
    const guarded = ev(
      st([{ ...K0, x: 3, y: 0 }, K1, { id: 'e', owner: 1, type: 'CAVALRY', x: 3, y: 1 }]),
    );
    expect(guarded.ownBaseThreat).toBe('NONE');
    expect(guarded.breakdown.ownBaseSafety).toBeGreaterThan(e.breakdown.ownBaseSafety);
  });

  it('threat classes: certain (in range now), potential (one basic move), conditional (needs a card)', () => {
    const king = { ...K0, hp: 1 };
    const certain = st([king, K1, { id: 'a', owner: 1, type: 'INFANTRY', x: 3, y: 1 }]);
    const potential = st([king, K1, { id: 'a', owner: 1, type: 'INFANTRY', x: 3, y: 2 }]);
    const conditional = st([king, K1, { id: 'a', owner: 1, type: 'CAVALRY', x: 0, y: 1 }]);
    expect(ev(certain).ownKingThreat).toBe('CERTAIN');
    expect(ev(potential).ownKingThreat).toBe('POTENTIAL');
    expect(ev(conditional).ownKingThreat).toBe('CONDITIONAL');
    const t = threatOn(
      RULES,
      computeReach(certain, RULES),
      1,
      certain.units[0] as GameState['units'][number],
      2,
    );
    expect(t.certain).toBe(1);
  });

  it('seat swap + mirrored board gives the same evaluation (no seat-0 bias)', () => {
    const units: UnitSpec[] = [
      { ...K0, x: 2, y: 1 },
      { ...K1, x: 4, y: 5, hp: 3 },
      { id: 'a', owner: 0, type: 'CAVALRY', x: 1, y: 3 },
      { id: 'b', owner: 0, type: 'ARCHER', x: 5, y: 1, shield: 1 },
      { id: 'c', owner: 1, type: 'INFANTRY', x: 3, y: 4 },
      { id: 'd', owner: 1, type: 'ARCHER', x: 0, y: 5, hp: 1 },
    ];
    const mirror = (u: UnitSpec): UnitSpec => ({ ...u, owner: u.owner === 0 ? 1 : 0, y: 6 - u.y });
    const a = ev(st(units), 0).breakdown.total;
    const b = ev(st(units.map(mirror), { activeSeat: 1 }), 1).breakdown.total;
    expect(b).toBeCloseTo(a, 9);
  });

  it('terminal scores dominate: WIN / LOSS / DRAW and the non-terminal clamp', () => {
    const s = st([K0, K1, E1]);
    const win = {
      ...s,
      phase: 'FINISHED' as const,
      result: { kind: 'WIN' as const, winner: 0 as const, reason: 'KING_KILLED' as const },
    };
    expect(ev(win, 0).breakdown.total).toBe(TERMINAL_WIN);
    expect(ev(win, 1).breakdown.total).toBe(TERMINAL_LOSS);
    expect(
      ev({ ...s, phase: 'FINISHED', result: { kind: 'DRAW', reason: 'DRAW_TURN_LIMIT' } }).breakdown
        .total,
    ).toBe(0);
    expect(NON_TERMINAL_BOUND).toBeLessThan(TERMINAL_WIN / 2);
    const huge = evaluate({
      state: s,
      rules: RULES,
      seat: 0,
      weights: { ...W, kingSafety: 100, ownBaseSafety: 100 },
      cardPreference: {},
      enemyBelief: belief,
      apSpent: 1e9,
    });
    expect(Math.abs(huge.breakdown.total)).toBeLessThanOrEqual(NON_TERMINAL_BOUND);
  });

  it('card utility depends on the living units (dead types make exclusive effects worthless)', () => {
    const withCav = aliveOf(
      [
        {
          id: 'c',
          owner: 0,
          type: 'CAVALRY',
          position: { x: 0, y: 0 },
          hp: 3,
          maxHp: 3,
          shield: 0,
        },
      ],
      0,
    );
    const none = aliveOf([], 0);
    expect(cardUtility(RULES, 'CAVALRY_CHARGE', withCav, {})).toBeGreaterThan(
      cardUtility(RULES, 'CAVALRY_CHARGE', none, {}),
    );
    expect(cardUtility(RULES, 'GALLOP', none, {})).toBeGreaterThan(0); // generic fallback keeps a floor
    expect(cardUtility(RULES, 'FORTIFY', none, { FORTIFY: 2 })).toBe(
      2 * cardUtility(RULES, 'FORTIFY', none, {}),
    );
  });

  it('belief: probabilities from public counts only, in [0, 1]', () => {
    expect(probabilityHolds({ unseen: ['ASSAULT', 'MARCH'], handCount: 0 }, ['ASSAULT'])).toBe(0);
    expect(probabilityHolds({ unseen: ['ASSAULT', 'MARCH'], handCount: 2 }, ['ASSAULT'])).toBe(1);
    expect(
      probabilityHolds({ unseen: ['ASSAULT', 'MARCH'], handCount: 1 }, ['ASSAULT']),
    ).toBeCloseTo(0.5);
    expect(probabilityHolds({ unseen: [], handCount: 3 }, ['ASSAULT'])).toBe(0);
  });

  it('observations of real battles evaluate to finite non-terminal scores', () => {
    for (const seed of [1, 2, 3]) {
      const b = realBattle(seed);
      for (const seat of [0, 1] as const) {
        const c = createAgentContext(b, RULES, seat);
        if (!c.ok) throw new Error('ctx');
        const total = ev(b.kind === 'BATTLE' ? b.battle : (null as never), seat).breakdown.total;
        expect(Number.isFinite(total)).toBe(true);
        expect(Math.abs(total)).toBeLessThanOrEqual(NON_TERMINAL_BOUND);
      }
    }
  });
});

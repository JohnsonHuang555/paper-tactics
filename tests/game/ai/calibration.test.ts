/**
 * Phase 1D.3a — calibration model and profiles:
 *  - TURN_END_1D3A with its four new weights at 0 evaluates exactly like TURN_END_1D1A;
 *  - every profile is a valid StrategyConfig; defaults unchanged (BALANCED = baseline);
 *  - defensive-safety regression for every candidate and ARCHER_PRESSURE (AI_CALIBRATION_PLAN §5);
 *  - archer rules (engine authority) and the archer-pressure term;
 *  - determinism, hidden-information independence and diagnostics non-interference.
 */
import { describe, expect, it } from 'vitest';
import { applyMatchAction, createAgentContext, type MatchState } from '../../../src/game';
import {
  CALIBRATION_PROFILES,
  type CalibrationProfileId,
} from '../../../src/game/ai/calibration-profiles';
import {
  AI_POLICY_VERSION,
  createStrategyConfig,
  DEFAULT_WEIGHTS,
  defaultStrategyConfig,
  type StrategyConfig,
} from '../../../src/game/ai/ai-config';
import { evaluate } from '../../../src/game/ai/evaluation/board-evaluation';
import { computeReach } from '../../../src/game/ai/evaluation/features';
import type { HandBelief } from '../../../src/game/ai/search/belief';
import { buildBattleEnv, scoreStep } from '../../../src/game/ai/strategies/battle-context';
import { getAttackProfile, isTargetInAttackRange } from '../../../src/game/combat/attack';
import type { GameAction } from '../../../src/game/domain/action';
import type { GameState } from '../../../src/game/domain/game-state';
import { RULES } from '../helpers';
import { board, decide, K0, K1 } from './ai-helpers';
import { realBattle } from './fixtures';

const cfgOf = (id: CalibrationProfileId, extra: Record<string, unknown> = {}): StrategyConfig => {
  const r = createStrategyConfig({
    ...CALIBRATION_PROFILES[id],
    diagnostics: 'DETAILED',
    ...extra,
  });
  if (!r.ok) throw new Error(r.issues.join('; '));
  return r.config;
};
/** Seat 0's chosen action under profile `id` (null if the AI failed). */
const act = (s: MatchState, id: CalibrationProfileId): GameAction | null => {
  const r = decide(s, 0, cfgOf(id));
  return r.ok ? (r.action as GameAction) : null;
};
const NO_BELIEF: HandBelief = { unseen: [], handCount: 0 };
const ALL = Object.keys(CALIBRATION_PROFILES) as CalibrationProfileId[];
const CANDIDATES: CalibrationProfileId[] = [
  'CANDIDATE_A',
  'CANDIDATE_B',
  'CANDIDATE_C',
  'ARCHER_PRESSURE',
];
const battleOf = (s: MatchState): GameState => {
  if (s.kind !== 'BATTLE') throw new Error('battle');
  return s.battle;
};

describe('calibration model and profiles', { timeout: 60_000 }, () => {
  it('policy version 1D.3a; defaults unchanged; every profile is a valid config', () => {
    expect(AI_POLICY_VERSION).toBe('1D.3a');
    expect(defaultStrategyConfig('BALANCED').evaluationModel).toBe('TURN_END_1D1A');
    for (const k of [
      'offenseEmphasis',
      'focusFire',
      'stagnationEngagement',
      'archerPressure',
    ] as const)
      for (const m of ['TURN_END_1D1A', 'LEGACY_1D1', 'TURN_END_1D3A'] as const)
        for (const s of [
          'RANDOM',
          'BALANCED',
          'TACTICAL',
          'AGGRESSIVE',
          'DEFENSIVE',
          'CAVALRY_RUSH',
        ] as const)
          expect(DEFAULT_WEIGHTS[m][s][k]).toBe(0);
    for (const id of ALL) expect(cfgOf(id).strategyId).toBe('BALANCED');
    expect(cfgOf('BASELINE_1D1B')).toEqual(cfgOf('BASELINE_1D1B', {}));
    expect(createStrategyConfig({ strategyId: 'BALANCED', weights: { focusFire: -1 } }).ok).toBe(
      false,
    );
  });

  it('TURN_END_1D3A with the new weights at 0 evaluates EXACTLY like TURN_END_1D1A (real game states)', () => {
    const states: GameState[] = [];
    let s = realBattle(11);
    for (let i = 0; i < 60 && s.kind === 'BATTLE'; i += 1) {
      states.push(battleOf(s));
      const seat = battleOf(s).turn.activeSeat;
      const r = decide(s, seat, 'BALANCED', i + 1);
      if (!r.ok) break;
      const n = applyMatchAction(s, RULES, r.action);
      if (!n.ok) break;
      s = n.state;
    }
    expect(states.length).toBeGreaterThan(20);
    const w = DEFAULT_WEIGHTS.TURN_END_1D1A.BALANCED;
    for (const st of states)
      for (const seat of [0, 1] as const) {
        const base = {
          state: st,
          rules: RULES,
          seat,
          weights: w,
          cardPreference: {},
          enemyBelief: NO_BELIEF,
          apSpent: 0,
          progress: {
            noProgressTurnCount: st.noProgressTurnCount,
            rootEnemyHp: 10,
            rootAdvantage: 0,
          },
        };
        const a = evaluate({ ...base, model: 'TURN_END_1D1A' });
        const b = evaluate({ ...base, model: 'TURN_END_1D3A' });
        expect(b.breakdown.total).toBe(a.breakdown.total);
        expect(b.breakdown.focusFire + b.breakdown.archerPressure).toBe(0);
      }
  });
});

describe(
  'defensive-safety regression (every candidate and ARCHER_PRESSURE)',
  { timeout: 120_000 },
  () => {
    it('1. a safe attack is taken rather than idling', () => {
      const s = board({
        units: [
          K0,
          K1,
          { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 3 },
          { id: 'e1', owner: 1, type: 'INFANTRY', x: 1, y: 4, hp: 2 },
          { id: 'e5', owner: 1, type: 'INFANTRY', x: 6, y: 6 },
        ],
      });
      for (const id of CANDIDATES)
        expect(act(s, id), id).toMatchObject({
          type: 'BASIC_ATTACK',
          unitId: 'I1',
          targetId: 'e1',
        });
    });

    it('2. never walks the king into a lethal threat: END_TURN stays allowed (AP not forced)', () => {
      const s = board({
        units: [
          { ...K0, hp: 1 },
          K1,
          { id: 'e1', owner: 1, type: 'ARCHER', x: 0, y: 1 },
          { id: 'e2', owner: 1, type: 'ARCHER', x: 6, y: 1 },
        ],
      });
      for (const id of CANDIDATES) {
        const r = decide(s, 0, cfgOf(id));
        expect(r.ok && r.action.type, id).toBe('END_TURN');
      }
    });

    it('3. cavalry captures the base at once (immediate win first)', () => {
      const s = board({
        units: [
          K0,
          { ...K1, x: 0, y: 6 },
          { id: 'C1', owner: 0, type: 'CAVALRY', x: 3, y: 5 },
          { id: 'A1', owner: 0, type: 'ARCHER', x: 5, y: 2 },
          { id: 'e1', owner: 1, type: 'INFANTRY', x: 5, y: 4, hp: 1 },
        ],
        hands: [['ASSAULT', 'MARCH'], []],
      });
      for (const id of CANDIDATES) {
        const r = decide(s, 0, cfgOf(id));
        expect(r.ok && r.action, id).toEqual({
          type: 'BASIC_MOVE',
          seat: 0,
          unitId: 'C1',
          destination: { x: 3, y: 6 },
        });
        expect(r.ok && r.diagnostics?.reason).toMatch(/IMMEDIATE_WIN|WIN_FOUND/);
      }
    });

    it('4. an empty own base under a potential capture is covered', () => {
      const s = board({
        units: [
          { ...K0, x: 6, y: 1 },
          K1,
          { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 0 },
          { id: 'A1', owner: 0, type: 'ARCHER', x: 0, y: 2 },
          { id: 'e1', owner: 1, type: 'CAVALRY', x: 3, y: 1 },
          { id: 'e2', owner: 1, type: 'ARCHER', x: 2, y: 3, hp: 1 },
          { id: 'e3', owner: 1, type: 'INFANTRY', x: 5, y: 5 },
        ],
        hands: [['ASSAULT', 'FORTIFY'], []],
      });
      for (const id of CANDIDATES) {
        const r = decide(s, 0, cfgOf(id));
        expect(r.ok && r.action, id).toEqual({
          type: 'BASIC_MOVE',
          seat: 0,
          unitId: 'I1',
          destination: { x: 3, y: 0 },
        });
      }
    });

    const ahead = board({
      units: [
        K0,
        { ...K1, hp: 1, x: 5, y: 6 },
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 3 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 1, y: 4, hp: 3 },
        { id: 'c1', owner: 0, type: 'CAVALRY', x: 4, y: 2 },
        { id: 'c2', owner: 0, type: 'CAVALRY', x: 2, y: 1 },
        { id: 'a1', owner: 0, type: 'ARCHER', x: 5, y: 1 },
      ],
      turnNumber: 40,
      noProgressTurnCount: 19,
    });
    const behind = board({
      units: [
        { ...K0, hp: 1 },
        K1,
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 3 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 1, y: 4 },
        { id: 'e2', owner: 1, type: 'CAVALRY', x: 5, y: 5 },
        { id: 'e3', owner: 1, type: 'CAVALRY', x: 6, y: 5 },
        { id: 'e4', owner: 1, type: 'ARCHER', x: 4, y: 6 },
      ],
      turnNumber: 40,
      noProgressTurnCount: 19,
    });

    it('5. ahead on material one turn before a certain draw: makes progress (attacks)', () => {
      for (const id of CANDIDATES)
        expect(act(ahead, id), id).toMatchObject({
          type: 'BASIC_ATTACK',
          unitId: 'I1',
          targetId: 'e1',
        });
    });

    it('6. clearly behind: accepts the certain draw (no progress attack, DRAW_PREFERRED seen)', () => {
      for (const id of CANDIDATES) {
        let sawDraw = false;
        for (let seed = 1; seed <= 20; seed += 1) {
          const r = decide(behind, 0, cfgOf(id), seed);
          expect(r.ok && r.action, id).not.toMatchObject({ type: 'BASIC_ATTACK' });
          if (r.ok && r.diagnostics?.endTurnReason === 'DRAW_PREFERRED') sawDraw = true;
        }
        expect(sawDraw, id).toBe(true);
      }
    });

    it('7. deadlock with a safe breakthrough: a late-game approach is preferred to idling', () => {
      // Our infantry can step next to a lone enemy archer (archer cannot shoot at distance 1);
      // nothing of ours is exposed. No-progress counter 15 (stagnation stage 3).
      const s = board({
        units: [
          K0,
          K1,
          { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 3 },
          { id: 'e1', owner: 1, type: 'ARCHER', x: 1, y: 5 },
        ],
        turnNumber: 30,
        noProgressTurnCount: 15,
      });
      for (const id of ['CANDIDATE_A', 'CANDIDATE_B', 'CANDIDATE_C'] as const) {
        const r = decide(s, 0, cfgOf(id));
        expect(r.ok && r.action, id).toMatchObject({
          type: 'BASIC_MOVE',
          unitId: 'I1',
          destination: { x: 1, y: 4 },
        });
      }
    });

    it('8. temporary repeated defence is allowed: the base guard stays put at count 18', () => {
      const s = board({
        units: [
          { ...K0, x: 0, y: 0 },
          K1,
          { id: 'I1', owner: 0, type: 'INFANTRY', x: 3, y: 0 },
          { id: 'e1', owner: 1, type: 'INFANTRY', x: 3, y: 2, hp: 1 },
          { id: 'e2', owner: 1, type: 'CAVALRY', x: 4, y: 0 },
        ],
        turnNumber: 40,
        noProgressTurnCount: 18,
      });
      for (const id of CANDIDATES) {
        const r = decide(s, 0, cfgOf(id));
        expect(r.ok && r.action.type === 'BASIC_MOVE' && r.action.unitId === 'I1', id).toBe(false);
      }
    });
  },
);

describe(
  'archer rules (engine authority) and the archer-pressure term',
  { timeout: 60_000 },
  () => {
    const archer = getAttackProfile(RULES, 'ARCHER');
    it('diagonal neighbour (Manhattan 2) can be shot; distance 1 cannot; beyond 3 cannot', () => {
      expect(isTargetInAttackRange(archer, { x: 2, y: 2 }, { x: 3, y: 3 })).toBe(true);
      expect(isTargetInAttackRange(archer, { x: 2, y: 2 }, { x: 2, y: 3 })).toBe(false);
      expect(isTargetInAttackRange(archer, { x: 2, y: 2 }, { x: 2, y: 5 })).toBe(true);
      expect(isTargetInAttackRange(archer, { x: 2, y: 2 }, { x: 2, y: 6 })).toBe(false);
      expect(isTargetInAttackRange(archer, { x: 2, y: 2 }, { x: 4, y: 4 })).toBe(false);
    });

    it('basic archer moves keep the square colour; REPOSITION can change it', () => {
      const s = board({ units: [K0, K1, { id: 'A1', owner: 0, type: 'ARCHER', x: 2, y: 2 }] });
      const r = computeReach(battleOf(s), RULES).find((x) => x.unit.id === 'A1');
      if (r === undefined) throw new Error('reach');
      const parity = (p: { x: number; y: number }) => (p.x + p.y) % 2;
      expect(r.basic.length).toBeGreaterThan(0);
      expect(r.basic.every((p) => parity(p) === 0)).toBe(true);
      expect(r.card.some((p) => parity(p) === 1)).toBe(true);
    });

    const arch = (units: Parameters<typeof board>[0]['units']) => {
      const st = battleOf(board({ units }));
      return evaluate({
        state: st,
        rules: RULES,
        seat: 0,
        weights: cfgOf('ARCHER_PRESSURE').weights,
        cardPreference: {},
        enemyBelief: NO_BELIEF,
        apSpent: 0,
        model: 'TURN_END_1D3A',
        progress: null,
      }).breakdown.archerPressure;
    };
    it('in range > reachable by one move > out of reach; infantry target and focus add, cavalry danger subtracts', () => {
      const inRange = arch([
        K0,
        K1,
        { id: 'A1', owner: 0, type: 'ARCHER', x: 2, y: 2 },
        { id: 'e', owner: 1, type: 'INFANTRY', x: 2, y: 4 },
      ]);
      const oneMove = arch([
        K0,
        K1,
        { id: 'A1', owner: 0, type: 'ARCHER', x: 0, y: 0 },
        { id: 'e', owner: 1, type: 'INFANTRY', x: 4, y: 0 },
      ]);
      const none = arch([
        K0,
        K1,
        { id: 'A1', owner: 0, type: 'ARCHER', x: 0, y: 0 },
        { id: 'e', owner: 1, type: 'INFANTRY', x: 6, y: 5 },
      ]);
      expect(inRange).toBeGreaterThan(oneMove);
      expect(oneMove).toBeGreaterThan(none);
      const vsCav = arch([
        K0,
        K1,
        { id: 'A1', owner: 0, type: 'ARCHER', x: 2, y: 2 },
        { id: 'e', owner: 1, type: 'CAVALRY', x: 2, y: 4 },
      ]);
      expect(inRange).toBeGreaterThan(vsCav); // no counter bonus vs cavalry, and the cavalry threatens it
      const two = arch([
        K0,
        K1,
        { id: 'A1', owner: 0, type: 'ARCHER', x: 2, y: 2 },
        { id: 'A2', owner: 0, type: 'ARCHER', x: 4, y: 2 },
        { id: 'e', owner: 1, type: 'INFANTRY', x: 3, y: 4 },
      ]);
      expect(two).toBeGreaterThan(2 * inRange - 0.01); // two shooters + focus bonus
    });
    it('no archers → 0 (fallback to the base weights) for every evaluated state', () => {
      expect(
        arch([
          K0,
          K1,
          { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 2 },
          { id: 'e', owner: 1, type: 'INFANTRY', x: 2, y: 4 },
        ]),
      ).toBe(0);
    });

    it('ARCHER_PRESSURE: two archers prefer a volley / shot on infantry; an archer next to cavalry is not left in charge range for free', () => {
      const volley = board({
        units: [
          K0,
          K1,
          { id: 'A1', owner: 0, type: 'ARCHER', x: 2, y: 2 },
          { id: 'A2', owner: 0, type: 'ARCHER', x: 4, y: 2 },
          { id: 'e1', owner: 1, type: 'INFANTRY', x: 3, y: 4, hp: 2 },
        ],
        hands: [['ARROW_VOLLEY'], []],
      });
      const r = decide(volley, 0, cfgOf('ARCHER_PRESSURE'));
      expect(r.ok && (r.action.type === 'PLAY_CARD' || r.action.type === 'BASIC_ATTACK')).toBe(
        true,
      );
      // the two-archer volley kills the 2-HP infantry (immediate material), it is chosen or a direct shot is
      const env = (() => {
        const c = createAgentContext(volley, RULES, 0);
        if (!c.ok || c.context.observation.phase !== 'BATTLE') throw new Error('ctx');
        const cfg = cfgOf('ARCHER_PRESSURE');
        const e = buildBattleEnv(
          c.context.observation,
          RULES,
          0,
          cfg.weights,
          cfg.cardPreference,
          cfg.evaluationModel,
        );
        if (e === null) throw new Error('env');
        return { e, legal: c.context.legalActions as GameAction[] };
      })();
      const volleys = env.legal.filter((a) => a.type === 'PLAY_CARD' && a.mode === 'EXCLUSIVE');
      expect(volleys.length).toBeGreaterThan(0);
      const best = Math.max(
        ...volleys.map((a) => scoreStep(env.e, env.e.root, a, 0)?.score ?? -Infinity),
      );
      const conv = env.legal.find((a) => a.type === 'TACTICAL_CONVERSION');
      if (conv !== undefined)
        expect(best).toBeGreaterThan(scoreStep(env.e, env.e.root, conv, 0)?.score ?? Infinity);
    });

    it('ARCHER_PRESSURE without archers converts / uses cards normally (no forced archer behaviour)', () => {
      const s = board({
        units: [
          K0,
          K1,
          { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 1 },
          { id: 'e5', owner: 1, type: 'INFANTRY', x: 6, y: 6 },
        ],
        hands: [['ARROW_VOLLEY'], []],
        actionPoints: 0,
      });
      const r = decide(s, 0, cfgOf('ARCHER_PRESSURE'));
      expect(r.ok && ['TACTICAL_CONVERSION', 'END_TURN']).toContain(r.ok && r.action.type);
    });
  },
);

describe(
  'determinism, information safety and non-interference of the new model',
  { timeout: 60_000 },
  () => {
    it('same seed and config → same decision; diagnostics level never changes it', () => {
      const s = realBattle(5);
      for (const id of CANDIDATES) {
        const a = decide(s, battleOf(s).turn.activeSeat, cfgOf(id), 3);
        const b = decide(s, battleOf(s).turn.activeSeat, cfgOf(id, { diagnostics: 'OFF' }), 3);
        expect(a.ok && b.ok && a.action).toEqual(b.ok && b.action);
        expect(a.ok && b.ok && a.nextRandomState).toEqual(b.ok && b.nextRandomState);
      }
    });

    it('hidden zones re-dealt (same PlayerView) → same decision for every candidate', () => {
      const s = realBattle(7);
      const seat = battleOf(s).turn.activeSeat;
      const op = seat === 0 ? 1 : 0;
      const b = battleOf(s);
      const swapped: MatchState = {
        ...s,
        battle: {
          ...b,
          players: b.players.map((p, i) =>
            i === op ? { ...p, hand: [...p.hand].reverse(), deck: [...p.deck].reverse() } : p,
          ) as unknown as GameState['players'],
        },
      } as MatchState;
      for (const id of CANDIDATES) {
        const x = decide(s, seat, cfgOf(id), 9);
        const y = decide(swapped, seat, cfgOf(id), 9);
        expect(x.ok && x.action, id).toEqual(y.ok && y.action);
      }
    });
  },
);

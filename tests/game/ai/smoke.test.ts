/**
 * Phase 1D.1 §40 H — fast, fixed, reproducible AI matches that run in CI with
 * `npm test`. The full 84 + 12 match smoke matrix is `npm run smoke:ai`.
 * Engineering Smoke Test — Not Balance Evidence.
 */
import { describe, expect, it } from 'vitest';
import { createBattleState } from '../../../src/game/testing/fixtures';
import { RULES } from '../helpers';
import { board, config, K0, K1, STRATEGIES } from './ai-helpers';
import { wrapBattle } from './fixtures';
import { extremeCases, runCase, type SmokeCase } from './smoke-matrix';
import { runSmokeMatch } from './smoke-runner';

const quick: SmokeCase[] = [
  {
    name: 'RANDOM vs TACTICAL',
    strategies: ['RANDOM', 'TACTICAL'],
    lineups: [{ mode: 'STRATEGY_DEFAULT' }, { mode: 'STRATEGY_DEFAULT' }],
    matchSeed: 101,
    agentSeed: 1,
  },
  {
    name: 'AGGRESSIVE vs DEFENSIVE',
    strategies: ['AGGRESSIVE', 'DEFENSIVE'],
    lineups: [{ mode: 'STRATEGY_DEFAULT' }, { mode: 'STRATEGY_DEFAULT' }],
    matchSeed: 102,
    agentSeed: 2,
  },
  {
    name: 'CAVALRY_RUSH vs BALANCED',
    strategies: ['CAVALRY_RUSH', 'BALANCED'],
    lineups: [{ mode: 'STRATEGY_DEFAULT' }, { mode: 'STRATEGY_DEFAULT' }],
    matchSeed: 103,
    agentSeed: 3,
  },
];

describe('CI smoke matches (fixed seeds)', () => {
  it('six strategies complete full matches from secret deployment to a result', () => {
    for (const c of quick) {
      const r = runCase(c);
      expect(r.status, `${c.name}: ${r.failure ?? ''}`).toBe('COMPLETED');
      expect(r.invalidActions).toBe(0);
      expect(r.unexpectedSurrenders).toBe(0);
      expect(r.safetyCapExceeded).toBe(false);
      expect(r.decisions[0]).toBeGreaterThan(0);
      expect(r.decisions[1]).toBeGreaterThan(0);
      // reproducible
      expect(runCase(c).actionKeys).toEqual(r.actionKeys);
    }
  }, 120_000);

  it('missing-unit lineups (no cavalry for CAVALRY_RUSH, king only, …) still finish', () => {
    const cases = extremeCases().filter((_, i) => i % 3 === 0);
    for (const c of cases) {
      const r = runCase(c);
      expect(r.status, `${c.name}: ${r.failure ?? ''}`).toBe('COMPLETED');
      expect(r.invalidActions + r.unexpectedSurrenders).toBe(0);
    }
    const noCav = runCase({
      name: 'no cavalry rush',
      strategies: ['CAVALRY_RUSH', 'BALANCED'],
      lineups: [
        { mode: 'FIXED_COMPOSITION', composition: { INFANTRY: 4, ARCHER: 2, CAVALRY: 0 } },
        { mode: 'FIXED_PRESET', presetId: 'BALANCED' },
      ],
      matchSeed: 909,
      agentSeed: 9,
    });
    expect(noCav.status).toBe('COMPLETED');
    expect(noCav.cardDefinitions['GALLOP'] ?? 0).toBe(0); // no endless attempts at cavalry-only cards
  }, 120_000);

  it('endgames: KING_KILLED, BASE_CAPTURED and DRAW_TURN_LIMIT are reached by the host loop', () => {
    const run = (startState: ReturnType<typeof board>, ids: readonly [string, string]) =>
      runSmokeMatch({
        matchId: 'match-1c',
        matchSeed: startState.seed,
        agentSeed: 3,
        configs: [config(ids[0] as never), config(ids[1] as never)],
        rules: RULES,
        startState,
        maxOperations: 200,
      });
    const kill = board({
      units: [
        K0,
        { ...K1, x: 2, y: 3, hp: 1 },
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 2 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 6, y: 6 },
      ],
    });
    const capture = board({
      units: [
        K0,
        { ...K1, x: 0, y: 6 },
        { id: 'C1', owner: 0, type: 'CAVALRY', x: 3, y: 5 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 6, y: 4 },
      ],
    });
    for (const id of STRATEGIES.filter((s) => s !== 'RANDOM')) {
      expect(run(kill, [id, 'BALANCED']).result?.reason).toBe('KING_KILLED');
      expect(run(capture, [id, 'BALANCED']).result?.reason).toBe('BASE_CAPTURED');
    }
    const late = wrapBattle(
      createBattleState({
        units: [
          K0,
          K1,
          { id: 'I1', owner: 0, type: 'INFANTRY', x: 0, y: 1 },
          { id: 'e1', owner: 1, type: 'INFANTRY', x: 6, y: 5 },
        ],
        bases: [
          { x: 3, y: 0 },
          { x: 3, y: 6 },
        ],
        hands: [[], []],
        turnNumber: 59,
        activeSeat: 0,
      }),
    );
    const draw = run(late, ['DEFENSIVE', 'DEFENSIVE']);
    expect(draw.status).toBe('COMPLETED');
    expect(draw.result?.kind).toBe('DRAW');
  }, 120_000);
});

/**
 * Phase 1D.1b F09: tactical conversion vs a certain turn-end draw. When the
 * turn provably ends in that draw right after converting (AP below the
 * cheapest action; one conversion per turn), the drawn card adds no value.
 */
import { describe, expect, it } from 'vitest';
import { createAgentContext, validateMatchState, type MatchState } from '../../../src/game';
import { deepFreeze } from '../../../src/game/config/ruleset';
import { createAgentRandomState } from '../../../src/game/ai/agent-random';
import {
  aliveOf,
  cardUtility,
  expectedDrawUtility,
} from '../../../src/game/ai/evaluation/card-value';
import {
  buildBattleEnv,
  cheapestActionCost,
  scoreStep,
} from '../../../src/game/ai/strategies/battle-context';
import { chooseAgentAction } from '../../../src/game/ai/strategy';
import type { GameAction } from '../../../src/game/domain/action';
import { RULES, snapshot } from '../helpers';
import { board, config, decide, K0, K1, SMART } from './ai-helpers';

type Opts = { ap: number; count: number; turn?: number; deck?: number; progress?: boolean };
const mk = ({ ap, count, turn = 40, deck, progress = false }: Opts) =>
  board({
    units: [
      K0,
      K1,
      { id: 'C1', owner: 0, type: 'CAVALRY', x: 0, y: 1 },
      { id: 'e1', owner: 1, type: 'INFANTRY', x: 6, y: 5 },
    ],
    hands: [['ARROW_VOLLEY'], []],
    actionPoints: ap,
    hadPlayerActionThisTurn: true,
    hadProgressThisTurn: progress,
    noProgressTurnCount: count,
    turnNumber: turn,
    ...(deck === undefined ? {} : { deckSizes: [deck, 10] as [number, number] }),
  });

function scores(
  s: MatchState,
  id: Parameters<typeof config>[0] = 'BALANCED',
  extra: Record<string, unknown> = {},
) {
  const c = createAgentContext(s, RULES, 0);
  if (!c.ok || c.context.observation.phase !== 'BATTLE') throw new Error('ctx');
  const conv = (c.context.legalActions as GameAction[]).find(
    (a) => a.type === 'TACTICAL_CONVERSION',
  );
  if (conv === undefined) throw new Error('no conversion');
  const cfg = config(id, extra);
  const env = buildBattleEnv(
    c.context.observation,
    RULES,
    0,
    cfg.weights,
    cfg.cardPreference,
    cfg.evaluationModel,
  );
  if (env === null) throw new Error('env');
  const end = scoreStep(env, env.root, { type: 'END_TURN', seat: 0 }, 0);
  const cv = scoreStep(env, env.root, conv, 0);
  if (end === null || cv === null) throw new Error('score');
  const alive = aliveOf(env.root.units, 0);
  const pool =
    env.ownUnseen.length > 0
      ? env.ownUnseen
      : env.root.players[0].discardPile.map((x) => x.definitionId);
  const gain =
    expectedDrawUtility(RULES, pool, alive, cfg.cardPreference) -
    cardUtility(RULES, 'ARROW_VOLLEY', alive, cfg.cardPreference);
  return {
    end: end.score,
    conv: cv.score,
    draw: end.evaluation.turnEndDraw,
    w: cfg.weights.cardUtility,
    gain,
    env,
  };
}

describe('F09 conversion under a certain turn-end draw', { timeout: 120_000 }, () => {
  it('cheapest action in v1.2-baseline costs 1 AP', () => {
    expect(cheapestActionCost(RULES)).toBe(1);
  });

  it('AP 0 + no-progress draw at turn end → conversion is worth exactly the draw (no phantom card value)', () => {
    const r = scores(mk({ ap: 0, count: 19 }));
    expect(r.draw?.reason).toBe('DRAW_NO_PROGRESS');
    expect(r.gain).not.toBe(0); // the old formula would have moved the score
    expect(r.conv).toBe(r.end);
  });

  it('AP 0 + turn 60 → same (DRAW_TURN_LIMIT)', () => {
    const r = scores(mk({ ap: 0, count: 3, turn: 60 }));
    expect(r.draw?.reason).toBe('DRAW_TURN_LIMIT');
    expect(r.conv).toBe(r.end);
  });

  it('AP > 0 + certain draw: an action may still follow, so the expectation is kept', () => {
    const r = scores(mk({ ap: 1, count: 19 }));
    expect(r.draw?.reason).toBe('DRAW_NO_PROGRESS');
    expect(r.conv).toBeCloseTo(r.end + r.w * r.gain);
  });

  it('no draw at turn end (count 18, or progress already made at 19): unchanged expectation', () => {
    for (const s of [mk({ ap: 0, count: 18 }), mk({ ap: 0, count: 19, progress: true })]) {
      const r = scores(s);
      expect(r.draw).toBeNull();
      expect(r.conv).toBeCloseTo(r.end + r.w * r.gain);
    }
  });

  it('empty deck: pool = discard pile without the source; dead-end draw still adds nothing', () => {
    const live = scores(mk({ ap: 0, count: 5, deck: 0 }));
    expect(live.env.ownUnseen).toEqual([]);
    const src = live.env.root.players[0].hand.map((c) => c.id);
    for (const d of live.env.root.players[0].discardPile) expect(src).not.toContain(d.id);
    expect(live.conv).toBeCloseTo(live.end + live.w * live.gain);
    const dead = scores(mk({ ap: 0, count: 19, deck: 0 }));
    expect(dead.conv).toBe(dead.end);
  });

  it('no real unknown draw is used: reordering the own deck changes nothing', () => {
    const base = mk({ ap: 0, count: 5 });
    if (base.kind !== 'BATTLE') throw new Error('battle');
    const p = base.battle.players[0];
    const players = base.battle.players.map((x, i) =>
      i === 0 ? { ...p, deck: [...p.deck].reverse() } : x,
    ) as unknown as typeof base.battle.players;
    const flipped = deepFreeze({ ...base, battle: { ...base.battle, players } });
    expect(validateMatchState(flipped, RULES)).toEqual([]);
    expect(flipped.battle.players[0].deck[0]?.id).not.toBe(p.deck[0]?.id);
    expect(scores(flipped).conv).toBe(scores(base).conv);
  });

  it('LEGACY_1D1 is unchanged (no turn-end preview there) and RANDOM is unaffected', () => {
    const s = mk({ ap: 0, count: 19 });
    const l = scores(s, 'BALANCED', { evaluationModel: 'LEGACY_1D1' });
    expect(l.draw).toBeNull();
    expect(l.conv).toBeCloseTo(l.end + l.w * l.gain);
    const c = createAgentContext(s, RULES, 0);
    if (!c.ok) throw new Error('ctx');
    const run = (m: 'TURN_END_1D1A' | 'LEGACY_1D1') =>
      snapshot(
        chooseAgentAction({
          context: c.context,
          rules: RULES,
          randomState: createAgentRandomState(4, 0),
          config: config('RANDOM', { evaluationModel: m }),
        }),
      );
    expect(run('TURN_END_1D1A')).toBe(run('LEGACY_1D1'));
  });

  it('every strategy decides reproducibly in these positions (same seed → same decision and stream)', () => {
    for (const s of [
      mk({ ap: 0, count: 19 }),
      mk({ ap: 1, count: 19 }),
      mk({ ap: 0, count: 3, turn: 60 }),
    ]) {
      for (const id of SMART)
        expect(snapshot(decide(s, 0, id, 7))).toBe(snapshot(decide(s, 0, id, 7)));
    }
  });
});

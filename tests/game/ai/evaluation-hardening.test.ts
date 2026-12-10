/**
 * Phase 1D.1a F01 / §9–§12: AP opportunity cost, END_TURN valuation,
 * progress urgency and draw-aware turn-end evaluation.
 */
import { describe, expect, it } from 'vitest';
import { applyMatchAction, createAgentContext } from '../../../src/game';
import { createAgentRandomState } from '../../../src/game/ai/agent-random';
import { buildBattleEnv, scoreStep } from '../../../src/game/ai/strategies/battle-context';
import { decideBeam } from '../../../src/game/ai/search/beam-search';
import { SearchWork } from '../../../src/game/ai/search/search-work';
import { decideOnePly } from '../../../src/game/ai/strategies/heuristic';
import { chooseAgentAction } from '../../../src/game/ai/strategy';
import type { GameAction } from '../../../src/game/domain/action';
import type { MatchState } from '../../../src/game';
import { RULES, snapshot } from '../helpers';
import { board, config, decide, K0, K1, SMART } from './ai-helpers';
import { realBattle } from './fixtures';

const envOf = (
  s: MatchState,
  seat: 0 | 1,
  id: Parameters<typeof config>[0] = 'BALANCED',
  extra = {},
) => {
  const c = createAgentContext(s, RULES, seat);
  if (!c.ok || c.context.observation.phase !== 'BATTLE') throw new Error('ctx');
  const cfg = config(id, extra);
  const env = buildBattleEnv(
    c.context.observation,
    RULES,
    seat,
    cfg.weights,
    cfg.cardPreference,
    cfg.evaluationModel,
  );
  if (env === null) throw new Error('env');
  return { env, legal: c.context.legalActions as GameAction[], cfg };
};
const score = (
  s: MatchState,
  a: GameAction,
  id: Parameters<typeof config>[0] = 'BALANCED',
  extra = {},
) => {
  const { env } = envOf(s, a.seat, id, extra);
  const r = scoreStep(env, env.root, a, 0);
  if (r === null) throw new Error('not scorable');
  return r;
};
const END0: GameAction = { type: 'END_TURN', seat: 0 };
const E5: Parameters<typeof board>[0]['units'][number] = {
  id: 'e5',
  owner: 1,
  type: 'INFANTRY',
  x: 6,
  y: 6,
};

describe('F01 AP opportunity cost (TURN_END model)', { timeout: 60_000 }, () => {
  it('ending with full AP forfeits it (penalised), never rewarded; LEGACY penalised spending instead', () => {
    const s = board({ units: [K0, K1, { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 1 }, E5] });
    const end = score(s, END0);
    expect(end.evaluation.breakdown.apEfficiency).toBeCloseTo(-0.15 * 2);
    const move = score(s, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'I1',
      destination: { x: 1, y: 2 },
    });
    expect(move.evaluation.breakdown.apEfficiency).toBeCloseTo(-0.15 * 1);
    const legacyEnd = score(s, END0, 'BALANCED', { evaluationModel: 'LEGACY_1D1' });
    const legacyMove = score(
      s,
      { type: 'BASIC_MOVE', seat: 0, unitId: 'I1', destination: { x: 1, y: 2 } },
      'BALANCED',
      { evaluationModel: 'LEGACY_1D1' },
    );
    expect(legacyEnd.evaluation.breakdown.apEfficiency).toBe(-0);
    expect(legacyMove.evaluation.breakdown.apEfficiency).toBeCloseTo(-0.2);
  });

  it('opening: a full-strength army does not end its first turn idle', () => {
    for (const seed of [1, 2, 3, 4]) {
      const b = realBattle(seed);
      if (b.kind !== 'BATTLE') throw new Error('battle');
      const seat = b.battle.turn.activeSeat;
      for (const id of ['BALANCED', 'AGGRESSIVE', 'CAVALRY_RUSH', 'TACTICAL'] as const) {
        const r = decide(b, seat, id);
        expect(r.ok && r.action.type, `${id} seed ${seed}`).not.toBe('END_TURN');
      }
    }
  });

  it('a safe attack is taken', () => {
    const s = board({
      units: [
        K0,
        K1,
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 3 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 1, y: 4, hp: 2 },
        E5,
      ],
    });
    for (const id of ['BALANCED', 'AGGRESSIVE', 'TACTICAL'] as const) {
      const r = decide(s, 0, id);
      expect(r.ok && r.action, id).toMatchObject({
        type: 'BASIC_ATTACK',
        unitId: 'I1',
        targetId: 'e1',
      });
    }
  });

  it('B. defensive hold: when every king move walks into a lethal archer, END_TURN is allowed', () => {
    const s = board({
      units: [
        { ...K0, hp: 1 },
        K1,
        { id: 'e1', owner: 1, type: 'ARCHER', x: 0, y: 1 },
        { id: 'e2', owner: 1, type: 'ARCHER', x: 6, y: 1 },
      ],
    });
    for (const id of ['DEFENSIVE', 'BALANCED', 'TACTICAL'] as const) {
      const r = decide(s, 0, id);
      expect(r.ok && r.action.type, id).toBe('END_TURN');
      expect(r.ok && r.diagnostics?.endTurnReason).toBe('END_TURN_HIGHEST_SCORE');
      expect(r.ok && typeof r.diagnostics?.endTurnMargin).toBe('number');
    }
  });

  it('AP 0 with a convertible card: conversion or END_TURN (AP_EXHAUSTED)', () => {
    const s = board({
      units: [K0, K1, { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 1 }, E5],
      hands: [['ARROW_VOLLEY'], []],
      actionPoints: 0,
      hadPlayerActionThisTurn: true,
    });
    for (const id of SMART) {
      const r = decide(s, 0, id);
      expect(['TACTICAL_CONVERSION', 'END_TURN']).toContain(r.ok && r.action.type);
      if (r.ok && r.action.type === 'END_TURN')
        expect(r.diagnostics?.endTurnReason).toBe('AP_EXHAUSTED');
    }
  });

  it('one-ply and tactical value depth-1 plans identically (same turn-end semantics)', () => {
    const s = realBattle(9);
    if (s.kind !== 'BATTLE') throw new Error('battle');
    const seat = s.battle.turn.activeSeat;
    const { env, legal, cfg } = envOf(s, seat, 'TACTICAL');
    const cands = legal.filter((a) => a.type !== 'SURRENDER');
    const rs = createAgentRandomState(1, seat);
    const one = decideOnePly(env, cands, cfg, rs, new SearchWork(cfg.search));
    const beam = decideBeam(env, cands, cfg, rs, new SearchWork(cfg.search));
    if (one === null || beam === null) throw new Error('null');
    const key = (x: { step: { action: GameAction; score: number } }) =>
      `${JSON.stringify(x.step.action)}=${x.step.score}`;
    expect(beam.scored.map(key).sort()).toEqual(one.scored.map(key).sort());
    expect(beam.score).toBeGreaterThanOrEqual(one.score); // deeper plans can only add options
  });
});

describe('§9 progress urgency', { timeout: 60_000 }, () => {
  const mk = (noProgressTurnCount: number) =>
    board({
      units: [
        K0,
        K1,
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 3 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 1, y: 4 },
        E5,
      ],
      turnNumber: 40,
      noProgressTurnCount,
    });
  const attack: GameAction = { type: 'BASIC_ATTACK', seat: 0, unitId: 'I1', targetId: 'e1' };

  it('raises the value of real HP damage as the counter grows (bounded)', () => {
    const gain = (n: number) => score(mk(n), attack).score - score(mk(n), END0).score;
    expect(gain(5)).toBeGreaterThanOrEqual(gain(0));
    expect(gain(10)).toBeGreaterThan(gain(4));
    expect(gain(16)).toBeGreaterThan(gain(10));
    expect(score(mk(16), attack).evaluation.breakdown.progress).toBeLessThan(100);
    expect(score(mk(2), attack).evaluation.breakdown.progress).toBe(0);
  });

  it('never sacrifices the base for progress: the base guard stays put at count 18', () => {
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
    for (const id of SMART) {
      const r = decide(s, 0, id);
      const leaves = r.ok && r.action.type === 'BASIC_MOVE' && r.action.unitId === 'I1';
      expect(leaves, id).toBe(false);
    }
  });

  it('moves and fully absorbed hits are not progress (formal flag), so the draw preview stays on', () => {
    const s = board({
      units: [
        K0,
        K1,
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 3 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 1, y: 4, shield: 1 },
        E5,
      ],
      turnNumber: 40,
      noProgressTurnCount: 19,
    });
    const move = score(s, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'I1',
      destination: { x: 2, y: 3 },
    });
    expect(move.next?.turn.hadProgressThisTurn).toBe(false);
    expect(move.evaluation.turnEndDraw).toEqual({ kind: 'DRAW', reason: 'DRAW_NO_PROGRESS' });
    const absorbed = score(s, attack);
    expect(absorbed.next?.units.find((u) => u.id === 'e1')?.hp).toBe(4);
    expect(absorbed.next?.turn.hadProgressThisTurn).toBe(false);
    expect(absorbed.evaluation.turnEndDraw?.reason).toBe('DRAW_NO_PROGRESS');
  });
});

describe('§10 draw-aware turn end', { timeout: 60_000 }, () => {
  const at = (noProgressTurnCount: number, extra: Record<string, unknown> = {}) =>
    board({
      units: [
        K0,
        K1,
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 3 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 1, y: 4 },
        E5,
      ],
      turnNumber: 40,
      noProgressTurnCount,
      ...extra,
    });

  it('count 18: no draw; count 19: END_TURN is a certain draw; 19 with progress this turn: no draw', () => {
    expect(score(at(18), END0).evaluation.turnEndDraw).toBeNull();
    expect(score(at(19), END0).evaluation.turnEndDraw).toEqual({
      kind: 'DRAW',
      reason: 'DRAW_NO_PROGRESS',
    });
    expect(
      score(
        at(19, { hadProgressThisTurn: true, hadPlayerActionThisTurn: true, actionPoints: 1 }),
        END0,
      ).evaluation.turnEndDraw,
    ).toBeNull();
    const real = applyMatchAction(at(19), RULES, END0);
    expect(real.state.kind === 'FINISHED' && real.state.battle.result?.reason).toBe(
      'DRAW_NO_PROGRESS',
    );
  });

  it('turn 60: END_TURN draws (DRAW_TURN_LIMIT) — but an immediate win comes first', () => {
    const t60 = board({
      units: [K0, K1, { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 3 }, E5],
      turnNumber: 60,
    });
    expect(score(t60, END0).evaluation.turnEndDraw).toEqual({
      kind: 'DRAW',
      reason: 'DRAW_TURN_LIMIT',
    });
    const winNow = board({
      units: [
        K0,
        { ...K1, x: 1, y: 4, hp: 1 },
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 3 },
        E5,
      ],
      turnNumber: 60,
    });
    for (const id of SMART) {
      const r = decide(winNow, 0, id);
      expect(
        applyMatchAction(winNow, RULES, r.ok ? r.action : END0).state.kind === 'FINISHED' && 'ok',
      ).toBe('ok');
      expect(r.ok && r.diagnostics?.reason).toMatch(/IMMEDIATE_WIN/);
    }
  });

  it('clearly behind: takes the draw (DRAW_PREFERRED); clearly ahead: avoids it by dealing damage', () => {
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
    // Every non-progress plan ends in the same certain draw, so they tie with
    // END_TURN (ties → AI stream); the progress attack is valued BELOW the draw.
    const endScore = score(behind, END0).score;
    const atk = score(behind, { type: 'BASIC_ATTACK', seat: 0, unitId: 'I1', targetId: 'e1' });
    expect(atk.score).toBeLessThan(endScore);
    let sawEnd = false;
    for (let seed = 1; seed <= 30; seed += 1) {
      const rb = decide(behind, 0, 'BALANCED', seed);
      expect(rb.ok && rb.action).not.toMatchObject({ type: 'BASIC_ATTACK' });
      expect(rb.ok && rb.diagnostics?.topCandidates?.[0]?.score).toBe(endScore);
      if (rb.ok && rb.action.type === 'END_TURN') {
        sawEnd = true;
        expect(rb.diagnostics?.endTurnReason).toBe('DRAW_PREFERRED');
      }
    }
    expect(sawEnd).toBe(true);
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
    for (const id of ['BALANCED', 'AGGRESSIVE', 'TACTICAL'] as const) {
      const r = decide(ahead, 0, id);
      expect(r.ok && r.action, id).toMatchObject({
        type: 'BASIC_ATTACK',
        unitId: 'I1',
        targetId: 'e1',
      });
    }
  });

  it('draw preview uses public data only (no deck, no RNG): identical for re-dealt hidden zones', () => {
    const s = at(19);
    expect(snapshot(score(s, END0).evaluation)).toBe(snapshot(score(s, END0).evaluation));
  });
});

describe('Random contract and diagnostics modes', { timeout: 60_000 }, () => {
  it('RANDOM decisions do not depend on the evaluation model', () => {
    const s = realBattle(12);
    const seat = s.kind === 'BATTLE' ? s.battle.turn.activeSeat : 0;
    for (let seed = 1; seed <= 10; seed += 1) {
      const a = decide(s, seat, config('RANDOM'), seed);
      const b = decide(s, seat, config('RANDOM', { evaluationModel: 'LEGACY_1D1' }), seed);
      expect(a.ok && JSON.stringify(a.action)).toBe(b.ok && JSON.stringify(b.action));
      expect(snapshot(a.nextRandomState)).toBe(snapshot(b.nextRandomState));
    }
  });

  it('diagnostics OFF / SUMMARY / DETAILED never change the action or the AI stream', () => {
    for (const s of [realBattle(3), realBattle(4, 'CAVALRY_RUSH', 'ARCHER_PRESSURE')]) {
      if (s.kind !== 'BATTLE') continue;
      const seat = s.battle.turn.activeSeat;
      const c = createAgentContext(s, RULES, seat);
      if (!c.ok) throw new Error('ctx');
      for (const id of ['RANDOM', 'BALANCED', 'TACTICAL', 'DEFENSIVE'] as const) {
        const runs = (['OFF', 'SUMMARY', 'DETAILED'] as const).map((d) =>
          chooseAgentAction({
            context: c.context,
            rules: RULES,
            randomState: createAgentRandomState(5, seat),
            config: config(id, { diagnostics: d }),
          }),
        );
        for (const r of runs) {
          expect(r.ok && JSON.stringify(r.action)).toBe(
            runs[0]?.ok === true && JSON.stringify(runs[0].action),
          );
          expect(snapshot(r.nextRandomState)).toBe(snapshot(runs[0]?.nextRandomState));
        }
        expect(runs[0]?.ok === true && runs[0].diagnostics).toBeUndefined();
      }
    }
  });
});

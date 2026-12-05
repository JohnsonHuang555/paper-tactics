/**
 * Phase 1D.1 strategy contract, tactical scenarios (instruction §31 A–H) and
 * strategy differentiation (§37). Boards are hand-built but always pass the
 * formal MatchState validation (wrapBattle validates).
 */
import { describe, expect, it } from 'vitest';
import { applyMatchAction, createAgentContext } from '../../../src/game';
import { createAgentRandomState } from '../../../src/game/ai/agent-random';
import { createStrategyConfig, STRATEGY_IDS } from '../../../src/game/ai/ai-config';
import { exactActionKey } from '../../../src/game/ai/canonical-action';
import { buildBattleEnv, scoreStep } from '../../../src/game/ai/strategies/battle-context';
import {
  chooseAgentAction,
  createStrategy,
  getStrategyConfig,
} from '../../../src/game/ai/strategy';
import type { GameAction } from '../../../src/game/domain/action';
import { RULES, snapshot } from '../helpers';
import { board, config, decide, K0, K1, SMART, STRATEGIES } from './ai-helpers';
import { realBattle, realReveal } from './fixtures';
import { newMatch } from '../match/match-helpers';

const action = (r: ReturnType<typeof decide>) => (r.ok ? r.action : null);
const legalOk = (r: ReturnType<typeof decide>) =>
  r.ok && r.legalKeys.includes(exactActionKey(r.action));

describe('A. strategy contract', { timeout: 120_000 }, () => {
  it('all six strategies initialise; unknown id and bad configs are rejected', () => {
    for (const id of STRATEGY_IDS) {
      expect(createStrategy(id).id).toBe(id);
      expect(getStrategyConfig(id).allowSurrender).toBe(false);
    }
    expect(() => createStrategy('ARCHER_PRESSURE' as never)).toThrow();
    for (const bad of [
      null,
      { strategyId: 'NOPE' },
      { strategyId: 'BALANCED', weights: { material: -1 } },
      { strategyId: 'BALANCED', weights: { foo: 1 } },
      { strategyId: 'BALANCED', search: { beamWidth: 0 } },
      { strategyId: 'BALANCED', search: { maxDepth: 99 } },
      { strategyId: 'BALANCED', deployment: { mode: 'FIXED_PRESET', presetId: 'X' } },
      { strategyId: 'BALANCED', deployment: { mode: 'FIXED_COMPOSITION', composition: {} } },
      { strategyId: 'BALANCED', tieBreak: 'COIN' },
      { strategyId: 'BALANCED', extra: 1 },
      { strategyId: 'BALANCED', allowSurrender: 'yes' },
    ]) {
      expect(createStrategyConfig(bad).ok).toBe(false);
    }
  });

  it('every strategy returns a listed action (never a system command, never SURRENDER)', () => {
    const states = [newMatch().state, realBattle()];
    for (const s of states) {
      for (const id of STRATEGIES) {
        for (const seat of [0, 1] as const) {
          const r = decide(s, seat, id);
          if (!r.ok) {
            expect(r.reason).toBe('NO_LEGAL_ACTION'); // waiting seat in battle (only SURRENDER legal)
            continue;
          }
          expect(legalOk(r)).toBe(true);
          expect(r.action.type).not.toBe('SURRENDER');
          expect(['TIMEOUT', 'DEPLOYMENT_TIMEOUT', 'REVEAL_COMPLETE']).not.toContain(r.action.type);
        }
      }
    }
  });

  it('no legal action → NO_LEGAL_ACTION (REVEAL, FINISHED, waiting seat); invalid input rejected', () => {
    const fin = applyMatchAction(realBattle(), RULES, { type: 'SURRENDER', seat: 0 }).state;
    for (const id of STRATEGIES) {
      expect(decide(realReveal(), 0, id).ok).toBe(false);
      expect(decide(fin, 1, id).ok).toBe(false);
    }
    const c = createAgentContext(realBattle(), RULES, 0);
    if (!c.ok) throw new Error('ctx');
    const rs = createAgentRandomState(1, 0);
    const cfg = config('BALANCED');
    const bad = (input: unknown) => chooseAgentAction(input as never);
    expect(
      bad({ context: { ...c.context, seat: 2 }, rules: RULES, randomState: rs, config: cfg }).ok,
    ).toBe(false);
    expect(bad({ context: null, rules: RULES, randomState: rs, config: cfg }).ok).toBe(false);
    expect(
      bad({ context: c.context, rules: RULES, randomState: { kind: 'X', state: 1 }, config: cfg }),
    ).toMatchObject({
      ok: false,
      reason: 'INVALID_CONTEXT',
    });
    expect(
      bad({
        context: c.context,
        rules: RULES,
        randomState: rs,
        config: { ...cfg, strategyId: 'X' },
      }),
    ).toMatchObject({
      ok: false,
      reason: 'INVALID_CONFIG',
    });
  });

  it('surrender is only possible with allowSurrender (test-only strategies)', () => {
    const s = realBattle();
    const seat = s.kind === 'BATTLE' ? s.battle.turn.activeSeat : 0;
    const waiting = seat === 0 ? 1 : 0;
    expect(decide(s, waiting, 'RANDOM').ok).toBe(false);
    const r = decide(s, waiting, config('RANDOM', { allowSurrender: true }));
    expect(action(r)?.type).toBe('SURRENDER');
  });

  it('createStrategy().decide is the same pure function', () => {
    const s = realBattle();
    const seat = s.kind === 'BATTLE' ? s.battle.turn.activeSeat : 0;
    const c = createAgentContext(s, RULES, seat);
    if (!c.ok) throw new Error('ctx');
    const st = createStrategy({ strategyId: 'BALANCED', diagnostics: 'DETAILED' });
    const a = st.decide(c.context, RULES, createAgentRandomState(3, seat));
    const b = chooseAgentAction({
      context: c.context,
      rules: RULES,
      randomState: createAgentRandomState(3, seat),
      config: st.config,
    });
    expect(snapshot(a)).toBe(snapshot(b));
  });
});

describe('§31 tactical scenarios', { timeout: 120_000 }, () => {
  it('A. move then attack: TACTICAL finds the 2-step king kill', () => {
    const s = board({
      units: [
        K0,
        { ...K1, x: 1, y: 6, hp: 1 },
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 4 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 5, y: 5 },
      ],
    });
    const r = decide(s, 0, 'TACTICAL');
    expect(action(r)).toEqual({
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'I1',
      destination: { x: 1, y: 5 },
    });
    expect(r.ok && r.diagnostics?.reason).toBe('WIN_FOUND');
    expect(r.ok && r.diagnostics?.searchDepthReached).toBe(2);
    // the host executes it; the next real decision is the immediate win
    const next = applyMatchAction(s, RULES, action(r)).state;
    const r2 = decide(next, 0, 'TACTICAL');
    expect(action(r2)).toEqual({ type: 'BASIC_ATTACK', seat: 0, unitId: 'I1', targetId: 'K1' });
    expect(applyMatchAction(next, RULES, action(r2)).state.kind).toBe('FINISHED');
  });

  it('B. remove the blocker on the enemy base, then capture', () => {
    const s = board({
      units: [
        K0,
        { ...K1, x: 0, y: 6 },
        { id: 'A1', owner: 0, type: 'ARCHER', x: 3, y: 3 },
        { id: 'C1', owner: 0, type: 'CAVALRY', x: 2, y: 6 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 3, y: 6, hp: 1 },
      ],
    });
    const r = decide(s, 0, 'TACTICAL');
    expect(action(r)).toEqual({ type: 'BASIC_ATTACK', seat: 0, unitId: 'A1', targetId: 'e1' });
    expect(r.ok && r.diagnostics?.reason).toBe('WIN_FOUND');
    const next = applyMatchAction(s, RULES, action(r)).state;
    const r2 = decide(next, 0, 'TACTICAL');
    const end = applyMatchAction(next, RULES, action(r2)).state;
    expect(end.kind === 'FINISHED' && end.battle.result).toEqual({
      kind: 'WIN',
      winner: 0,
      reason: 'BASE_CAPTURED',
    });
  });

  it('C. immediate base capture is chosen by every strategic AI (never traded for material)', () => {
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
    for (const id of SMART) {
      const r = decide(s, 0, id);
      expect(action(r)).toEqual({
        type: 'BASIC_MOVE',
        seat: 0,
        unitId: 'C1',
        destination: { x: 3, y: 6 },
      });
      expect(r.ok && r.diagnostics?.reason).toMatch(/IMMEDIATE_WIN|WIN_FOUND/);
    }
  });

  it('C2. card wins: assault kill, charge into the base, volley first step', () => {
    const cases: [string, Parameters<typeof board>[0]][] = [
      [
        'ASSAULT kills the king',
        {
          units: [
            K0,
            { ...K1, x: 2, y: 3, hp: 2 },
            { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 2 },
            { id: 'e1', owner: 1, type: 'INFANTRY', x: 6, y: 6 },
          ],
          hands: [['ASSAULT'], []],
          actionPoints: 1,
        },
      ],
      [
        'CAVALRY_CHARGE onto the empty base',
        {
          units: [
            K0,
            { ...K1, x: 0, y: 6 },
            { id: 'C1', owner: 0, type: 'CAVALRY', x: 3, y: 3 },
            { id: 'e1', owner: 1, type: 'INFANTRY', x: 6, y: 4 },
          ],
          hands: [['CAVALRY_CHARGE'], []],
          actionPoints: 1,
        },
      ],
      [
        'ARROW_VOLLEY: first arrow kills the king',
        {
          units: [
            K0,
            { ...K1, x: 3, y: 4, hp: 1 },
            { id: 'A1', owner: 0, type: 'ARCHER', x: 3, y: 1 },
            { id: 'A2', owner: 0, type: 'ARCHER', x: 1, y: 2 },
            { id: 'e1', owner: 1, type: 'INFANTRY', x: 6, y: 6 },
          ],
          hands: [['ARROW_VOLLEY'], []],
          actionPoints: 1,
        },
      ],
    ];
    for (const [name, spec] of cases) {
      const s = board(spec);
      for (const id of SMART) {
        const r = decide(s, 0, id);
        const end = applyMatchAction(s, RULES, action(r)).state;
        expect(end.kind, `${name} / ${id}`).toBe('FINISHED');
      }
    }
  });

  it('D. shields: an absorbed hit costs no HP; the evaluation sees shield loss, not HP loss', () => {
    const s = board({
      units: [
        K0,
        K1,
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 3 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 2, y: 4, shield: 2 },
        { id: 'e2', owner: 1, type: 'INFANTRY', x: 5, y: 4 },
      ],
    });
    const c = createAgentContext(s, RULES, 0);
    if (!c.ok || c.context.observation.phase !== 'BATTLE') throw new Error('ctx');
    const env = buildBattleEnv(c.context.observation, RULES, 0, config('BALANCED').weights, {});
    if (env === null) throw new Error('env');
    const hit = scoreStep(
      env,
      env.root,
      { type: 'BASIC_ATTACK', seat: 0, unitId: 'I1', targetId: 'e1' },
      0,
    );
    const end = scoreStep(env, env.root, { type: 'END_TURN', seat: 0 }, 0);
    if (hit === null || end === null || hit.next === null) throw new Error('score');
    const e1 = hit.next.units.find((u) => u.id === 'e1');
    expect(e1).toMatchObject({ hp: 4, shield: 1 });
    expect(hit.evaluation.breakdown.damage).toBe(end.evaluation.breakdown.damage);
    expect(hit.evaluation.breakdown.shield).toBeGreaterThan(end.evaluation.breakdown.shield);
  });

  it('E. early victory: the search stops at the winning atomic step', () => {
    const s = board({
      units: [
        K0,
        { ...K1, x: 3, y: 4, hp: 1 },
        { id: 'A1', owner: 0, type: 'ARCHER', x: 3, y: 1 },
        { id: 'A2', owner: 0, type: 'ARCHER', x: 1, y: 2 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 2, y: 5 },
      ],
      hands: [['ARROW_VOLLEY'], []],
    });
    const r = decide(s, 0, 'TACTICAL');
    expect(r.ok && r.diagnostics?.searchDepthReached).toBe(1);
    const end = applyMatchAction(s, RULES, action(r)).state;
    expect(end.kind === 'FINISHED' && end.battle.result?.kind).toBe('WIN');
  });

  it('F. AP 0 with a convertible card: conversion or END_TURN only', () => {
    const s = board({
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
      for (const seed of [1, 2, 3]) {
        const r = decide(s, 0, id, seed);
        expect(['TACTICAL_CONVERSION', 'END_TURN']).toContain(action(r)?.type);
      }
    }
    // the exclusive-useless ARROW_VOLLEY (no archers) is the one worth converting
    const r = decide(s, 0, 'BALANCED');
    const a = action(r);
    if (a?.type === 'TACTICAL_CONVERSION') expect(a.cardInstanceId).toMatch(/^s0-/);
  });

  it('G. no useful exclusive card: still a legal generic / basic / conversion action, never stuck', () => {
    const s = board({
      units: [
        K0,
        K1,
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 2 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 5, y: 5 },
      ],
      hands: [['GALLOP', 'CAVALRY_CHARGE', 'REPOSITION', 'ARROW_VOLLEY'], []],
    });
    for (const id of STRATEGIES) {
      const r = decide(s, 0, id);
      expect(legalOk(r)).toBe(true);
    }
  });

  it('H. defensive emergency: an empty base under a potential capture is covered', () => {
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
    for (const id of ['DEFENSIVE', 'BALANCED'] as const) {
      const r = decide(s, 0, id);
      expect(action(r)).toEqual({
        type: 'BASIC_MOVE',
        seat: 0,
        unitId: 'I1',
        destination: { x: 3, y: 0 },
      });
      expect(r.ok && r.diagnostics?.ownBaseThreat).toBe('NONE'); // threat after the chosen action
    }
  });

  it('H2. a threat that needs an unknown card is CONDITIONAL, not certain', () => {
    const s = board({
      units: [
        { ...K0, x: 6, y: 1 },
        K1,
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 0, y: 3 },
        { id: 'e1', owner: 1, type: 'CAVALRY', x: 3, y: 3 },
        { id: 'e2', owner: 1, type: 'INFANTRY', x: 5, y: 5 },
      ],
      hands: [[], ['MARCH', 'ASSAULT', 'FORTIFY']],
      actionPoints: 0,
      hadPlayerActionThisTurn: true,
    });
    const r = decide(s, 0, 'BALANCED');
    expect(action(r)?.type).toBe('END_TURN');
    expect(r.ok && r.diagnostics?.ownBaseThreat).toBe('CONDITIONAL');
  });
});

describe('§37 strategy differentiation', { timeout: 120_000 }, () => {
  it('attack vs defense: AGGRESSIVE attacks, DEFENSIVE shields its king', () => {
    const s = board({
      units: [
        { ...K0, hp: 3 },
        K1,
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 5, y: 3 },
        { id: 'I2', owner: 0, type: 'INFANTRY', x: 2, y: 1 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 5, y: 4, hp: 2 },
        { id: 'e2', owner: 1, type: 'ARCHER', x: 3, y: 3 },
        { id: 'e3', owner: 1, type: 'INFANTRY', x: 1, y: 5 },
      ],
      hands: [['FORTIFY', 'ASSAULT'], []],
    });
    const agg = action(decide(s, 0, 'AGGRESSIVE'));
    const def = action(decide(s, 0, 'DEFENSIVE'));
    expect(agg).toMatchObject({ type: 'PLAY_CARD', params: { attackerId: 'I1', targetId: 'e1' } });
    expect(def).toMatchObject({ type: 'PLAY_CARD', mode: 'GENERIC', params: { unitId: 'K0' } });
  });

  it('base pressure vs material: CAVALRY_RUSH values the cavalry advance more than BALANCED does', () => {
    const s = board({
      units: [
        K0,
        { ...K1, x: 1, y: 6 },
        { id: 'C1', owner: 0, type: 'CAVALRY', x: 6, y: 1 },
        { id: 'A1', owner: 0, type: 'ARCHER', x: 0, y: 1 },
        { id: 'e1', owner: 1, type: 'ARCHER', x: 0, y: 4, hp: 1 },
        { id: 'e2', owner: 1, type: 'INFANTRY', x: 4, y: 6 },
      ],
      hands: [['GALLOP'], []],
      actionPoints: 1,
    });
    const c = createAgentContext(s, RULES, 0);
    if (!c.ok || c.context.observation.phase !== 'BATTLE') throw new Error('ctx');
    const view = c.context.observation;
    const advance = c.context.legalActions.find(
      (a) => a.type === 'PLAY_CARD' && 'destination' in a.params && a.params.destination.y === 5,
    ) as GameAction;
    const kill: GameAction = { type: 'BASIC_ATTACK', seat: 0, unitId: 'A1', targetId: 'e1' };
    const pref = (id: 'CAVALRY_RUSH' | 'BALANCED') => {
      const cfg = config(id);
      const env = buildBattleEnv(view, RULES, 0, cfg.weights, cfg.cardPreference);
      if (env === null) throw new Error('env');
      const a = scoreStep(env, env.root, advance, 0);
      const k = scoreStep(env, env.root, kill, 0);
      if (a === null || k === null) throw new Error('score');
      return a.score - k.score;
    };
    expect(advance).toBeDefined();
    expect(pref('CAVALRY_RUSH')).toBeGreaterThan(pref('BALANCED'));
  });

  it('multi-action combo: TACTICAL clears the lane for a MOBILIZE capture; one-ply styles do not', () => {
    const s = board({
      units: [
        K0,
        { ...K1, x: 0, y: 6 },
        { id: 'C1', owner: 0, type: 'CAVALRY', x: 3, y: 3 },
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 3, y: 4 },
        { id: 'A1', owner: 0, type: 'ARCHER', x: 5, y: 1 },
        { id: 'e1', owner: 1, type: 'CAVALRY', x: 5, y: 4, hp: 1 },
        { id: 'e2', owner: 1, type: 'INFANTRY', x: 6, y: 6 },
      ],
      hands: [['MOBILIZE'], []],
    });
    const t = decide(s, 0, 'TACTICAL');
    expect(t.ok && t.diagnostics?.reason).toBe('WIN_FOUND');
    const after = applyMatchAction(s, RULES, action(t)).state;
    const t2 = decide(after, 0, 'TACTICAL');
    const end = applyMatchAction(after, RULES, action(t2)).state;
    expect(end.kind === 'FINISHED' && end.battle.result?.reason).toBe('BASE_CAPTURED');
    const b = decide(s, 0, 'BALANCED');
    expect(exactActionKey(action(b) as GameAction)).not.toBe(
      exactActionKey(action(t) as GameAction),
    );
  });

  it('RANDOM: different AI seeds give different legal choices; the same seed repeats exactly', () => {
    const s = realBattle(4242, 'ARCHER_PRESSURE', 'BALANCED');
    const seat = s.kind === 'BATTLE' ? s.battle.turn.activeSeat : 0;
    const picks = new Set<string>();
    for (let seed = 1; seed <= 20; seed += 1) {
      const a = decide(s, seat, 'RANDOM', seed);
      const b = decide(s, seat, 'RANDOM', seed);
      expect(snapshot(a)).toBe(snapshot(b));
      expect(legalOk(a)).toBe(true);
      if (a.ok) picks.add(exactActionKey(a.action));
    }
    expect(picks.size).toBeGreaterThan(5);
  });

  it('the six strategies do not all decide alike over a set of fixed positions', () => {
    const states = [
      realBattle(1),
      realBattle(2, 'CAVALRY_RUSH', 'DEFENSIVE'),
      realBattle(3, 'ARCHER_PRESSURE', 'BALANCED'),
    ];
    const signatures = new Map<string, string>();
    for (const id of STRATEGIES) {
      const sig = states
        .map((s) => {
          const seat = s.kind === 'BATTLE' ? s.battle.turn.activeSeat : 0;
          const r = decide(s, seat, id);
          return r.ok ? exactActionKey(r.action) : 'none';
        })
        .join('|');
      signatures.set(id, sig);
    }
    expect(new Set(signatures.values()).size).toBeGreaterThanOrEqual(3);
  });
});

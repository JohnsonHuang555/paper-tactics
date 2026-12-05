/** Phase 1D.1a F03 (search work), F05 (merge reporting), F06 (config), F07 (context guard), §27 chance events. */
import { describe, expect, it } from 'vitest';
import { applyMatchAction, createAgentContext, type MatchState } from '../../../src/game';
import { createAgentRandomState } from '../../../src/game/ai/agent-random';
import {
  createStrategyConfig,
  DEFAULT_CARD_PREFERENCE,
  DEFAULT_SEARCH_BUDGET,
  DEFAULT_WEIGHTS,
  defaultStrategyConfig,
  validateStrategyConfigForRules,
} from '../../../src/game/ai/ai-config';
import { isWellFormedAgentContext } from '../../../src/game/ai/context-guard';
import { budgetedChildren, SearchWork } from '../../../src/game/ai/search/search-work';
import { buildBattleEnv, scoreStep } from '../../../src/game/ai/strategies/battle-context';
import { chooseAgentAction } from '../../../src/game/ai/strategy';
import { cardUtility } from '../../../src/game/ai/evaluation/card-value';
import { aliveOf } from '../../../src/game/ai/evaluation/card-value';
import { sandboxLegalActions } from '../../../src/game/ai/search/search-sandbox';
import type { GameAction } from '../../../src/game/domain/action';
import { RULES, snapshot } from '../helpers';
import { board, config, decide, K0, K1, SMART } from './ai-helpers';
import { realBattle } from './fixtures';

const ctxOf = (s: MatchState, seat: 0 | 1) => {
  const c = createAgentContext(s, RULES, seat);
  if (!c.ok) throw new Error('ctx');
  return c.context;
};

describe('F03 deterministic search work and budgets', () => {
  const b = realBattle(21, 'BALANCED', 'CAVALRY_RUSH');
  const seat = b.kind === 'BATTLE' ? b.battle.turn.activeSeat : 0;

  it('reports root legal actions separately from budget-limited candidates; counters are consistent', () => {
    const r = decide(b, seat, config('TACTICAL', { diagnostics: 'SUMMARY' }));
    const w = r.ok ? r.diagnostics?.work : undefined;
    if (w === undefined) throw new Error('work');
    expect(w.rootLegalActionCount).toBe(ctxOf(b, seat).legalActions.length);
    expect(w.legalCandidateCount).toBeLessThanOrEqual(w.generatedCandidateCount);
    expect(w.evaluatedCandidateCount).toBeLessThanOrEqual(
      DEFAULT_SEARCH_BUDGET.maxEvaluatedCandidates,
    );
    expect(w.expandedNodeCount).toBeLessThanOrEqual(DEFAULT_SEARCH_BUDGET.maxExpandedNodes);
    expect(w.maxDepthReached).toBeLessThanOrEqual(DEFAULT_SEARCH_BUDGET.maxDepth);
    expect(w.provenSemanticMergeCount).toBe(0); // F05: never claimed
    expect(w.approximateSearchMergeCount).toBeGreaterThanOrEqual(0);
  });

  it.each([
    ['maxEvaluatedCandidates', 'MAX_EVALUATED_CANDIDATES'],
    ['maxExpandedNodes', 'MAX_EXPANDED_NODES'],
    ['maxGeneratedCandidates', 'MAX_GENERATED_CANDIDATES'],
  ] as const)('a tiny %s budget is respected and named as the exhaustion reason', (key, reason) => {
    const r = decide(b, seat, config('TACTICAL', { diagnostics: 'SUMMARY', search: { [key]: 1 } }));
    if (!r.ok) throw new Error(r.reason);
    expect(r.diagnostics?.work?.budgetExhaustionReason).toBe(reason);
    expect(ctxOf(b, seat).legalActions.map((a) => JSON.stringify(a))).toContain(
      JSON.stringify(r.action),
    );
  });

  it('card dry-run budget stops generation and never yields an illegal child', () => {
    const s = board({
      units: [
        K0,
        K1,
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 1, y: 2 },
        { id: 'I2', owner: 0, type: 'INFANTRY', x: 2, y: 2 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 1, y: 4 },
      ],
      hands: [['MARCH', 'MOBILIZE', 'FORTIFY'], []],
    });
    const c = ctxOf(s, 0);
    if (c.observation.phase !== 'BATTLE') throw new Error('phase');
    const cfg = config('TACTICAL');
    const env = buildBattleEnv(
      c.observation,
      RULES,
      0,
      cfg.weights,
      cfg.cardPreference,
      cfg.evaluationModel,
    );
    if (env === null) throw new Error('env');
    const full = sandboxLegalActions(env.root, RULES, 0).map((a) => JSON.stringify(a));
    const work = new SearchWork({ ...DEFAULT_SEARCH_BUDGET, maxCardDryRuns: 2 });
    const kids = budgetedChildren(env.root, RULES, 0, work);
    expect(work.dryRuns).toBeLessThanOrEqual(2);
    expect(work.reason).toBe('MAX_CARD_DRY_RUNS');
    for (const k of kids) expect(full).toContain(JSON.stringify(k));
    const all = budgetedChildren(env.root, RULES, 0, new SearchWork(DEFAULT_SEARCH_BUDGET));
    expect(all.length).toBeGreaterThan(kids.length);
  });

  it('work metrics are deterministic (no wall-clock input)', () => {
    const run = () => decide(b, seat, config('TACTICAL', { diagnostics: 'SUMMARY' }));
    expect(snapshot(run())).toBe(snapshot(run()));
  });
});

describe('F06 strict config validation', () => {
  const bad: unknown[] = [
    { strategyId: 'BALANCED', weights: { material: Number.NaN } },
    { strategyId: 'BALANCED', weights: { material: Infinity } },
    { strategyId: 'BALANCED', weights: { materail: 1 } },
    { strategyId: 'BALANCED', search: { maxDepth: 2, beamWidht: 3 } },
    { strategyId: 'BALANCED', cardPreference: { ASSUALT: 1 } },
    {
      strategyId: 'BALANCED',
      deployment: { mode: 'FIXED_PRESET', presetId: 'BALANCED', extra: 1 },
    },
    {
      strategyId: 'BALANCED',
      deployment: { mode: 'FIXED_COMPOSITION', composition: { INFANTRY: 1, ARCHER: 1 } },
    },
    {
      strategyId: 'BALANCED',
      deployment: {
        mode: 'FIXED_COMPOSITION',
        composition: { INFANTRY: 1, ARCHER: 1, CAVALRY: 1, KING: 1 },
      },
    },
    { strategyId: 'BALANCED', weights: null },
    { strategyId: 'BALANCED', diagnostics: null },
    { strategyId: 'BALANCED', evaluationModel: 'NEW' },
    { strategyId: 'BALANCED', search: { maxCardDryRuns: 1e9 } },
    { strategyId: 'BALANCED', unknown: true },
  ];
  it.each(bad.map((b, i) => [i, b]))('rejects bad input #%s', (_i, input) => {
    expect(createStrategyConfig(input).ok).toBe(false);
  });

  it('omitted ≠ null; non-plain / prototype inputs rejected; defaults are deeply immutable', () => {
    expect(createStrategyConfig({ strategyId: 'BALANCED' }).ok).toBe(true);
    const proto = Object.create({ weights: { material: Number.NaN }, unknown: 1 }) as Record<
      string,
      unknown
    >;
    proto['strategyId'] = 'BALANCED';
    expect(createStrategyConfig(proto).ok).toBe(false); // non-plain object: inherited keys never read
    const r = createStrategyConfig({ strategyId: 'BALANCED' });
    expect(r.ok && r.config.weights.material).toBe(DEFAULT_WEIGHTS.TURN_END_1D1A.BALANCED.material);
    const poisoned = JSON.parse('{"strategyId":"BALANCED","__proto__":{"x":1}}') as unknown;
    expect(createStrategyConfig(poisoned).ok).toBe(false);
    expect(Object.isFrozen(DEFAULT_WEIGHTS.TURN_END_1D1A.BALANCED)).toBe(true);
    expect(Object.isFrozen(DEFAULT_CARD_PREFERENCE.BALANCED)).toBe(true);
    const cfg = defaultStrategyConfig('BALANCED');
    expect(
      Object.isFrozen(cfg.weights) &&
        Object.isFrozen(cfg.search) &&
        Object.isFrozen(cfg.deployment),
    ).toBe(true);
    expect(() => {
      (cfg.weights as { material: number }).material = 9;
    }).toThrow();
  });

  it('ruleset-dependent checks: an impossible composition is reported, a legal one is not', () => {
    const ok = createStrategyConfig({
      strategyId: 'BALANCED',
      deployment: {
        mode: 'FIXED_COMPOSITION',
        composition: { INFANTRY: 2, ARCHER: 1, CAVALRY: 1 },
      },
    });
    const no = createStrategyConfig({
      strategyId: 'BALANCED',
      deployment: {
        mode: 'FIXED_COMPOSITION',
        composition: { INFANTRY: 9, ARCHER: 0, CAVALRY: 0 },
      },
    });
    if (!ok.ok || !no.ok) throw new Error('shape');
    expect(validateStrategyConfigForRules(ok.config, RULES)).toEqual([]);
    expect(validateStrategyConfigForRules(no.config, RULES).length).toBeGreaterThan(0);
  });
});

describe('F07 AgentContext guard', () => {
  const b = realBattle(30);
  const seat = b.kind === 'BATTLE' ? b.battle.turn.activeSeat : 0;
  const good = ctxOf(b, seat);
  const run = (context: unknown) =>
    chooseAgentAction({
      context: context as typeof good,
      rules: RULES,
      randomState: createAgentRandomState(1, seat),
      config: config('BALANCED'),
    });

  it('accepts host contexts of every phase', () => {
    expect(isWellFormedAgentContext(good)).toBe(true);
  });
  it.each([
    ['wrong seat', { ...good, seat: seat === 0 ? 1 : 0 }],
    [
      'viewer mismatch',
      { ...good, observation: { ...good.observation, viewer: seat === 0 ? 1 : 0 } },
    ],
    [
      'legal action of the other seat',
      { ...good, legalActions: [{ type: 'END_TURN', seat: seat === 0 ? 1 : 0 }] },
    ],
    ['missing legal list', { ...good, legalActions: undefined }],
    ['missing turn', { ...good, observation: { ...good.observation, turn: undefined } }],
    ['not an object', 7],
  ])('%s → INVALID_CONTEXT, never an exception', (_n, c) => {
    expect(isWellFormedAgentContext(c)).toBe(false);
    const r = run(c);
    expect(!r.ok && r.reason).toBe('INVALID_CONTEXT');
  });
});

describe('§27 chance events (tactical conversion)', () => {
  it('empty deck: the expectation uses the discard pile WITHOUT the source, like the engine', () => {
    const s = board({
      units: [
        K0,
        K1,
        { id: 'C1', owner: 0, type: 'CAVALRY', x: 0, y: 1 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 6, y: 5 },
      ],
      hands: [['ARROW_VOLLEY'], []],
      deckSizes: [0, 10],
      actionPoints: 0,
      hadPlayerActionThisTurn: true,
    });
    const c = ctxOf(s, 0);
    if (c.observation.phase !== 'BATTLE') throw new Error('phase');
    const conv = (c.legalActions as GameAction[]).find((a) => a.type === 'TACTICAL_CONVERSION');
    if (conv === undefined) throw new Error('no conversion');
    const cfg = config('BALANCED');
    const env = buildBattleEnv(
      c.observation,
      RULES,
      0,
      cfg.weights,
      cfg.cardPreference,
      cfg.evaluationModel,
    );
    if (env === null) throw new Error('env');
    expect(env.ownUnseen).toEqual([]);
    const pool = env.root.players[0].discardPile.map((x) => x.definitionId);
    expect(env.root.players[0].discardPile.map((x) => x.id)).not.toContain(conv.cardInstanceId);
    const alive = aliveOf(env.root.units, 0);
    const mean =
      pool.reduce((t, d) => t + cardUtility(RULES, d, alive, cfg.cardPreference), 0) / pool.length;
    const end = scoreStep(env, env.root, { type: 'END_TURN', seat: 0 }, 0);
    const step = scoreStep(env, env.root, conv, 0);
    expect(step?.score).toBeCloseTo(
      (end?.score ?? 0) +
        cfg.weights.cardUtility *
          (mean - cardUtility(RULES, 'ARROW_VOLLEY', alive, cfg.cardPreference)),
    );
    expect(step?.next).toBeNull(); // no draw is simulated: no placeholder-order foresight
    const real = applyMatchAction(s, RULES, conv);
    expect(
      real.ok && real.state.kind === 'BATTLE' && real.state.battle.players[0].hand.map((h) => h.id),
    ).not.toContain(conv.cardInstanceId);
    for (const id of SMART) expect(decide(s, 0, id).ok).toBe(true);
  });
});

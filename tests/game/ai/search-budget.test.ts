/**
 * Phase 1D.1b F08: every search budget is a HARD limit (checked before the
 * work, never clamped afterwards). Resolver calls are counted with a spy.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgentContext, validateMatchState, type MatchState } from '../../../src/game';
import { createAgentRandomState } from '../../../src/game/ai/agent-random';
import {
  DEFAULT_SEARCH_BUDGET,
  type SearchBudget,
  type StrategyId,
} from '../../../src/game/ai/ai-config';
import { budgetedChildren, SearchWork } from '../../../src/game/ai/search/search-work';
import { chooseAgentAction } from '../../../src/game/ai/strategy';
import { resolvePlayCardInContext } from '../../../src/game/cards/card-resolution';
import { exactActionKey } from '../../../src/game/ai/canonical-action';
import {
  enumerateLegalCardPlays,
  legalCardPlaysBudgeted,
} from '../../../src/game/cards/legal-card-actions';
import { deepFreeze, type CardId } from '../../../src/game/config/ruleset';
import type { CardInstance } from '../../../src/game/domain/card';
import type { GameState } from '../../../src/game/domain/game-state';
import type { BattleMatchState } from '../../../src/game/domain/match';
import { RULES, snapshot } from '../helpers';
import { board, config, K0, K1 } from './ai-helpers';
import { realBattle } from './fixtures';

vi.mock('../../../src/game/cards/card-resolution', async (importOriginal) => {
  const m = await importOriginal<typeof import('../../../src/game/cards/card-resolution')>();
  return { ...m, resolvePlayCardInContext: vi.fn(m.resolvePlayCardInContext) };
});
const resolverCalls = () => vi.mocked(resolvePlayCardInContext).mock.calls.length;
beforeEach(() => {
  vi.mocked(resolvePlayCardInContext).mockClear();
});

const ARMY = [
  K0,
  K1,
  { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 2 },
  { id: 'I2', owner: 0, type: 'INFANTRY', x: 3, y: 2 },
  { id: 'A1', owner: 0, type: 'ARCHER', x: 1, y: 1 },
  { id: 'A2', owner: 0, type: 'ARCHER', x: 4, y: 1 },
  { id: 'C1', owner: 0, type: 'CAVALRY', x: 5, y: 2 },
  { id: 'C2', owner: 0, type: 'CAVALRY', x: 6, y: 1 },
  { id: 'e1', owner: 1, type: 'INFANTRY', x: 2, y: 3 },
  { id: 'e2', owner: 1, type: 'ARCHER', x: 4, y: 4 },
  { id: 'e3', owner: 1, type: 'CAVALRY', x: 6, y: 3 },
  { id: 'e4', owner: 1, type: 'INFANTRY', x: 1, y: 4, hp: 2 },
] as const;
const ALL_CARDS: CardId[] = [
  'PINCER',
  'MARCH',
  'ARROW_VOLLEY',
  'CAVALRY_CHARGE',
  'MOBILIZE',
  'FORTIFY',
  'REPOSITION',
  'GALLOP',
];
const army = (hand: CardId[] = ALL_CARDS) => board({ units: [...ARMY], hands: [hand, []] });
const gs = (m: MatchState): GameState => {
  if (m.kind !== 'BATTLE') throw new Error('battle');
  return m.battle;
};
const budget = (b: Partial<SearchBudget>): SearchBudget => ({ ...DEFAULT_SEARCH_BUDGET, ...b });
const within = (w: SearchWork) => {
  const m = w.metrics();
  expect(m.generatedCandidateCount).toBeLessThanOrEqual(w.budget.maxGeneratedCandidates);
  expect(m.cardDryRunCount).toBeLessThanOrEqual(w.budget.maxCardDryRuns);
  expect(m.evaluatedCandidateCount).toBeLessThanOrEqual(w.budget.maxEvaluatedCandidates);
  expect(m.expandedNodeCount).toBeLessThanOrEqual(w.budget.maxExpandedNodes);
  expect(m.legalCandidateCount).toBeLessThanOrEqual(m.generatedCandidateCount);
  for (const v of Object.values(m)) if (typeof v === 'number') expect(v).toBeGreaterThanOrEqual(0);
};

describe('F08 A. basic actions are counted one by one', { timeout: 120_000 }, () => {
  it('maxGeneratedCandidates = 1 with many moves / attacks / units → exactly 1 child', () => {
    const s = gs(army([]));
    const full = budgetedChildren(s, RULES, 0, new SearchWork(budget({})));
    expect(full.filter((a) => a.type === 'BASIC_MOVE').length).toBeGreaterThan(10);
    expect(full.filter((a) => a.type === 'BASIC_ATTACK').length).toBeGreaterThan(1);
    for (const max of [1, 2, 3, 7]) {
      const w = new SearchWork(budget({ maxGeneratedCandidates: max }));
      const kids = budgetedChildren(s, RULES, 0, w);
      expect(kids).toEqual(full.slice(0, max)); // a prefix, in enumeration order
      expect(w.generated).toBe(max);
      expect(w.reason).toBe('MAX_GENERATED_CANDIDATES');
      within(w);
    }
  });

  it('a unit with several attack targets is cut between two attacks', () => {
    const s = gs(
      board({
        units: [
          K0,
          K1,
          { id: 'I1', owner: 0, type: 'INFANTRY', x: 3, y: 3 },
          { id: 'e1', owner: 1, type: 'INFANTRY', x: 3, y: 4 },
          { id: 'e2', owner: 1, type: 'INFANTRY', x: 2, y: 3 },
          { id: 'e3', owner: 1, type: 'INFANTRY', x: 4, y: 3 },
        ],
        hands: [[], []],
      }),
    );
    const full = budgetedChildren(s, RULES, 0, new SearchWork(budget({})));
    const firstAttack = full.findIndex((a) => a.type === 'BASIC_ATTACK');
    expect(full.filter((a) => a.type === 'BASIC_ATTACK')).toHaveLength(3);
    const w = new SearchWork(budget({ maxGeneratedCandidates: firstAttack + 1 }));
    const kids = budgetedChildren(s, RULES, 0, w);
    expect(kids.filter((a) => a.type === 'BASIC_ATTACK')).toHaveLength(1);
    within(w);
  });

  it('using the budget up EXACTLY is not exhaustion; cutting pending work is', () => {
    const s = gs(
      board({
        units: [K0, K1, { id: 'I1', owner: 0, type: 'INFANTRY', x: 0, y: 3 }],
        hands: [[], []],
      }),
    );
    const n = budgetedChildren(s, RULES, 0, new SearchWork(budget({}))).length;
    const exact = new SearchWork(budget({ maxGeneratedCandidates: n }));
    expect(budgetedChildren(s, RULES, 0, exact)).toHaveLength(n);
    expect(exact.reason).toBe('NONE');
    const short = new SearchWork(budget({ maxGeneratedCandidates: n - 1 }));
    expect(budgetedChildren(s, RULES, 0, short)).toHaveLength(n - 1);
    expect(short.reason).toBe('MAX_GENERATED_CANDIDATES');
  });
});

describe(
  'F08 B. card enumeration: atomic generated + dry-run, resolver only after consuming',
  { timeout: 120_000 },
  () => {
    const cardIn = (s: GameState, id: CardId) =>
      (s.players[0].hand.find((c) => c.definitionId === id) as CardInstance).id;
    const CASES: [CardId, 'EXCLUSIVE' | 'GENERIC'][] = [
      ['MARCH', 'EXCLUSIVE'],
      ['REPOSITION', 'EXCLUSIVE'],
      ['ARROW_VOLLEY', 'EXCLUSIVE'],
      ['CAVALRY_CHARGE', 'EXCLUSIVE'],
      ['PINCER', 'EXCLUSIVE'],
      ['MOBILIZE', 'EXCLUSIVE'],
      ['FORTIFY', 'GENERIC'],
    ];

    it.each(CASES)(
      '%s (%s): only 1 generated candidate left → at most 1 resolver call',
      (id, mode) => {
        const s = gs(army([id]));
        const c = cardIn(s, id);
        const fullW = new SearchWork(budget({}));
        vi.mocked(resolvePlayCardInContext).mockClear();
        legalCardPlaysBudgeted(s, RULES, 0, c, mode, fullW);
        expect(fullW.dryRuns).toBeGreaterThan(1); // a genuinely multi-candidate card
        expect(resolverCalls()).toBe(fullW.dryRuns); // dry-runs == real resolver calls
        expect(fullW.generated).toBe(fullW.dryRuns);

        const w = new SearchWork(budget({ maxGeneratedCandidates: 5 }));
        for (let i = 0; i < 4; i += 1) expect(w.tryConsumeGeneratedCandidate()).toBe(true);
        vi.mocked(resolvePlayCardInContext).mockClear();
        const plays = legalCardPlaysBudgeted(s, RULES, 0, c, mode, w);
        expect(resolverCalls()).toBe(1);
        expect(w.dryRuns).toBe(1);
        expect(w.generated).toBe(5);
        expect(plays.length).toBeLessThanOrEqual(1);
        expect(w.reason).toBe('MAX_GENERATED_CANDIDATES');
      },
    );

    it('illegal dry-runs still consume generated + dry-run, but not legal', () => {
      const s = gs(army(['MARCH']));
      const w = new SearchWork(budget({}));
      const kids = budgetedChildren(s, RULES, 0, w);
      const cardPlays = kids.filter((a) => a.type === 'PLAY_CARD').length;
      expect(w.dryRuns).toBeGreaterThan(cardPlays); // some MARCH candidates were illegal
      expect(w.generated - w.legal).toBe(
        w.dryRuns - cardPlays + (kids.some((a) => a.type === 'TACTICAL_CONVERSION') ? 0 : 1),
      );
    });

    it.each([
      [
        'generated first',
        { maxGeneratedCandidates: 3, maxCardDryRuns: 100 },
        'MAX_GENERATED_CANDIDATES',
        3,
      ],
      [
        'dry-runs first',
        { maxGeneratedCandidates: 100, maxCardDryRuns: 3 },
        'MAX_CARD_DRY_RUNS',
        3,
      ],
      [
        'both at once (generated is checked first)',
        { maxGeneratedCandidates: 3, maxCardDryRuns: 3 },
        'MAX_GENERATED_CANDIDATES',
        3,
      ],
    ] as const)('%s', (_n, b, reason, calls) => {
      const s = gs(army(['MARCH']));
      const c = cardIn(s, 'MARCH');
      const w = new SearchWork(budget(b));
      vi.mocked(resolvePlayCardInContext).mockClear();
      legalCardPlaysBudgeted(s, RULES, 0, c, 'EXCLUSIVE', w);
      expect(resolverCalls()).toBe(calls);
      expect(w.reason).toBe(reason);
      within(w);
      // a refused request consumed nothing
      const g = w.generated;
      const d = w.dryRuns;
      expect(w.tryConsumeCardCandidate()).toBe(false);
      expect([w.generated, w.dryRuns]).toEqual([g, d]);
    });

    it('after a card refusal no later card is enumerated (no resolver call), conversions still counted', () => {
      const s = gs(army(['MARCH', 'REPOSITION', 'ARROW_VOLLEY']));
      const w = new SearchWork(budget({ maxCardDryRuns: 2 }));
      vi.mocked(resolvePlayCardInContext).mockClear();
      const kids = budgetedChildren(s, RULES, 0, w);
      expect(resolverCalls()).toBe(2);
      expect(w.reason).toBe('MAX_CARD_DRY_RUNS');
      expect(kids.some((a) => a.type === 'TACTICAL_CONVERSION')).toBe(true);
      within(w);
    });

    it('the public / host card query is never budgeted (root legal set unchanged)', () => {
      const s = army();
      const keysOf = () => {
        const c = createAgentContext(s, RULES, 0);
        if (!c.ok) throw new Error('ctx');
        return {
          context: c.context,
          keys: c.context.legalActions.map((a) => exactActionKey(a)).sort(),
        };
      };
      const before = keysOf();
      // the root set must contain card plays, or this test would prove nothing
      expect(before.keys.some((k) => k.includes('PLAY_CARD'))).toBe(true);
      const r = chooseAgentAction({
        context: before.context,
        rules: RULES,
        randomState: createAgentRandomState(1, 0),
        config: config('TACTICAL', { search: { maxGeneratedCandidates: 1, maxCardDryRuns: 1 } }),
      });
      expect(r.ok).toBe(true);
      // Phase 1D.2 §22: rebuild the context and compare the COMPLETE action-key sets.
      const after = keysOf();
      expect(after.keys).toEqual(before.keys);
      // …and the PLAY_CARD part equals the unbudgeted public card query, card by card.
      const battle = gs(s);
      const viaPublic = battle.players[0].hand
        .flatMap((c) =>
          (['EXCLUSIVE', 'GENERIC'] as const).flatMap((mode) =>
            enumerateLegalCardPlays(battle, RULES, 0, c.id, mode),
          ),
        )
        .map((a) => exactActionKey(a))
        .sort();
      expect(after.keys.filter((k) => k.includes('PLAY_CARD'))).toEqual(viaPublic);
    });
  },
);

const TINY: [string, Partial<SearchBudget>][] = [
  ['maxGeneratedCandidates 1', { maxGeneratedCandidates: 1 }],
  ['maxCardDryRuns 1', { maxCardDryRuns: 1 }],
  ['maxEvaluatedCandidates 1', { maxEvaluatedCandidates: 1 }],
  ['maxExpandedNodes 1', { maxExpandedNodes: 1 }],
  ['maxDepth 1', { maxDepth: 1 }],
  [
    'all 1',
    {
      maxGeneratedCandidates: 1,
      maxCardDryRuns: 1,
      maxEvaluatedCandidates: 1,
      maxExpandedNodes: 1,
      maxDepth: 1,
      beamWidth: 1,
    },
  ],
];

// Heavy full decisions: slow CI runners under coverage instrumentation need >5 s.
describe('F08 C/D. search integration and determinism', { timeout: 120_000 }, () => {
  const states: [string, MatchState][] = [
    ['high-branch 8 cards', army()],
    [
      'conversion available',
      board({
        units: [...ARMY],
        hands: [['ARROW_VOLLEY', 'CAVALRY_CHARGE', 'MARCH'], []],
        actionPoints: 1,
        hadPlayerActionThisTurn: true,
      }),
    ],
    ['real battle', realBattle(21, 'BALANCED', 'CAVALRY_RUSH')],
  ];
  it.each(TINY)('%s: legal root action, metrics within limits, reproducible', (_n, b) => {
    for (const [, s] of states) {
      if (s.kind !== 'BATTLE') continue;
      const seat = s.battle.turn.activeSeat;
      const c = createAgentContext(s, RULES, seat);
      if (!c.ok) throw new Error('ctx');
      const before = snapshot(s);
      for (const id of ['TACTICAL', 'BALANCED', 'DEFENSIVE'] as StrategyId[]) {
        const cfg = config(id, { search: b, diagnostics: 'SUMMARY' });
        const run = () =>
          chooseAgentAction({
            context: c.context,
            rules: RULES,
            randomState: createAgentRandomState(9, seat),
            config: cfg,
          });
        const r = run();
        if (!r.ok) throw new Error(r.reason);
        expect(c.context.legalActions.map((a) => JSON.stringify(a))).toContain(
          JSON.stringify(r.action),
        );
        expect(r.action.type).not.toBe('SURRENDER');
        const m = r.diagnostics?.work;
        if (m === undefined) throw new Error('work');
        expect(m.generatedCandidateCount).toBeLessThanOrEqual(cfg.search.maxGeneratedCandidates);
        expect(m.cardDryRunCount).toBeLessThanOrEqual(cfg.search.maxCardDryRuns);
        expect(m.evaluatedCandidateCount).toBeLessThanOrEqual(cfg.search.maxEvaluatedCandidates);
        expect(m.expandedNodeCount).toBeLessThanOrEqual(cfg.search.maxExpandedNodes);
        expect(m.maxDepthReached).toBeLessThanOrEqual(cfg.search.maxDepth);
        expect(snapshot(run())).toBe(snapshot(r)); // action, metrics, reason, next AI state
      }
      expect(snapshot(s)).toBe(before);
    }
  });

  it('TACTICAL on a high-branch board stops at the generation limit with a legal best-so-far root', () => {
    const s = army();
    const c = createAgentContext(s, RULES, 0);
    if (!c.ok) throw new Error('ctx');
    const r = chooseAgentAction({
      context: c.context,
      rules: RULES,
      randomState: createAgentRandomState(1, 0),
      config: config('TACTICAL', {
        diagnostics: 'SUMMARY',
        search: { maxGeneratedCandidates: 64 },
      }),
    });
    expect(r.ok && r.diagnostics?.work?.budgetExhaustionReason).toBe('MAX_GENERATED_CANDIDATES');
    expect(r.ok && r.diagnostics?.work?.generatedCandidateCount).toBe(64);
    expect(r.ok && r.diagnostics?.reason).toMatch(/BUDGET_EXHAUSTED_BEST_SO_FAR|IMMEDIATE_WIN/);
  });
});

describe('F08 E. information safety under tiny budgets', { timeout: 120_000 }, () => {
  function rehideOpponent(m: BattleMatchState, opp: 0 | 1, rot: number): BattleMatchState {
    const p = m.battle.players[opp];
    const pool = [...p.deck, ...p.hand];
    const r = pool.map((_, i) => pool[(i + rot) % pool.length] as CardInstance).reverse();
    const players = m.battle.players.map((x, i) =>
      i === opp ? { ...x, hand: r.slice(0, p.hand.length), deck: r.slice(p.hand.length) } : x,
    ) as unknown as BattleMatchState['battle']['players'];
    const next = deepFreeze({ ...m, battle: { ...m.battle, players } });
    expect(validateMatchState(next, RULES)).toEqual([]);
    return next;
  }
  it('different hidden opponent cards / deck order → byte-identical decision, metrics and AI stream', () => {
    const base = realBattle(17);
    if (base.kind !== 'BATTLE') throw new Error('battle');
    const seat = base.battle.turn.activeSeat;
    const opp = seat === 0 ? 1 : 0;
    for (const [, b] of TINY) {
      const out = [0, 3, 7].map((rot) => {
        const s = rot === 0 ? base : rehideOpponent(base, opp, rot);
        const c = createAgentContext(s, RULES, seat);
        if (!c.ok) throw new Error('ctx');
        return snapshot(
          chooseAgentAction({
            context: c.context,
            rules: RULES,
            randomState: createAgentRandomState(2, seat),
            config: config('TACTICAL', { search: b }),
          }),
        );
      });
      expect(new Set(out).size).toBe(1);
    }
  });
});

describe(
  '§12 property: hard limits for budgets 1, 2, 3, 7, 16, 64, 256, default',
  { timeout: 120_000 },
  () => {
    const VALUES = [1, 2, 3, 7, 16, 64, 256] as const;
    it('budgetedChildren: generated / dry-runs ≤ limit, resolver calls == dry-runs, legal ≤ generated', () => {
      const boards = [
        gs(army()),
        gs(army(['MARCH', 'REPOSITION'])),
        gs(board({ units: [...ARMY], hands: [['ARROW_VOLLEY', 'PINCER', 'CAVALRY_CHARGE'], []] })),
      ];
      let maxGen = 0;
      for (const s of boards) {
        for (const g of [...VALUES, DEFAULT_SEARCH_BUDGET.maxGeneratedCandidates]) {
          for (const d of [...VALUES, DEFAULT_SEARCH_BUDGET.maxCardDryRuns]) {
            const w = new SearchWork(budget({ maxGeneratedCandidates: g, maxCardDryRuns: d }));
            vi.mocked(resolvePlayCardInContext).mockClear();
            budgetedChildren(s, RULES, 0, w);
            expect(resolverCalls()).toBe(w.dryRuns);
            within(w);
            maxGen = Math.max(maxGen, w.generated);
          }
        }
      }
      expect(maxGen).toBeGreaterThan(256);
    });

    it('full decisions: every counter within its budget for every combination', () => {
      const s = army();
      const c = createAgentContext(s, RULES, 0);
      if (!c.ok) throw new Error('ctx');
      for (const v of [...VALUES, null]) {
        const b =
          v === null
            ? {}
            : {
                maxGeneratedCandidates: v,
                maxCardDryRuns: v,
                maxEvaluatedCandidates: v,
                maxExpandedNodes: Math.min(v, 4096),
              };
        const cfg = config('TACTICAL', { search: b, diagnostics: 'SUMMARY' });
        const r = chooseAgentAction({
          context: c.context,
          rules: RULES,
          randomState: createAgentRandomState(3, 0),
          config: cfg,
        });
        if (!r.ok) throw new Error(r.reason);
        const m = r.diagnostics?.work;
        if (m === undefined) throw new Error('work');
        expect(m.generatedCandidateCount).toBeLessThanOrEqual(cfg.search.maxGeneratedCandidates);
        expect(m.cardDryRunCount).toBeLessThanOrEqual(cfg.search.maxCardDryRuns);
        expect(m.evaluatedCandidateCount).toBeLessThanOrEqual(cfg.search.maxEvaluatedCandidates);
        expect(m.expandedNodeCount).toBeLessThanOrEqual(cfg.search.maxExpandedNodes);
        expect(m.legalCandidateCount).toBeLessThanOrEqual(m.generatedCandidateCount);
        expect(c.context.legalActions.map((a) => JSON.stringify(a))).toContain(
          JSON.stringify(r.action),
        );
      }
    });
  },
);

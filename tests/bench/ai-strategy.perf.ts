/**
 * Phase 1D.1 / 1D.1a AI benchmark (`npm run bench`; never part of `npm test`).
 * Per scenario and strategy: decision time (mean / median / P95 / max),
 * legal actions, evaluated candidates, expanded nodes, depth, budget
 * exhaustion rate. Separately: AgentContext creation, sandbox construction
 * and the formal execution of the chosen action. Time is measured OUTSIDE the
 * decision; it never influences any decision. No absolute thresholds.
 * 1D.1a adds: deterministic work metrics (generated / dry-runs / win checks /
 * exhaustion reason), component timings (immediate-win detection, root
 * legal generation, budgeted deep generation, evaluation, dedup) and
 * diagnostics OFF vs DETAILED, plus a low-budget and a near-no-progress
 * scenario.
 */
import { it } from 'vitest';
import { applyMatchAction, createAgentContext, type MatchState } from '../../src/game';
import { createAgentRandomState } from '../../src/game/ai/agent-random';
import { dedupeForSearch } from '../../src/game/ai/canonical-action';
import { findImmediateWinningAction } from '../../src/game/ai/search/immediate-win';
import { buildSyntheticBattle } from '../../src/game/ai/search/search-sandbox';
import { budgetedChildren, SearchWork } from '../../src/game/ai/search/search-work';
import { buildBattleEnv, evaluateState } from '../../src/game/ai/strategies/battle-context';
import type { GameAction } from '../../src/game/domain/action';
import { chooseAgentAction } from '../../src/game/ai/strategy';
import { RULES } from '../game/helpers';
import { board, config, K0, K1, STRATEGIES } from '../game/ai/ai-helpers';
import { realBattle } from '../game/ai/fixtures';

const host = globalThis as unknown as {
  performance: { now(): number };
  process: { version: string; platform: string; arch: string; stdout: { write(s: string): void } };
};
const now = () => host.performance.now();
const WARMUP = 3;
const SAMPLES = 15;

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

const LOW_BUDGET = {
  search: {
    maxEvaluatedCandidates: 8,
    maxExpandedNodes: 2,
    maxGeneratedCandidates: 32,
    maxCardDryRuns: 8,
  },
};

const scenarios: [string, MatchState, 0 | 1, Record<string, unknown>?][] = [
  ['1 full battle start', realBattle(), 0],
  [
    '2 high-mobility cavalry',
    board({
      units: [
        K0,
        K1,
        ...[0, 1, 5, 6].map((x) => ({
          id: `C${x}`,
          owner: 0 as const,
          type: 'CAVALRY' as const,
          x,
          y: 1,
        })),
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 2, y: 5 },
        { id: 'e2', owner: 1, type: 'ARCHER', x: 4, y: 5 },
      ],
      hands: [['GALLOP', 'MOBILIZE', 'CAVALRY_CHARGE', 'GALLOP'], []],
    }),
    0,
  ],
  [
    '3 multi-archer focus fire',
    board({
      units: [
        K0,
        { ...K1, x: 3, y: 5 },
        ...[1, 2, 4, 5].map((x) => ({
          id: `A${x}`,
          owner: 0 as const,
          type: 'ARCHER' as const,
          x,
          y: 2 + (x % 2),
        })),
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 2, y: 5 },
        { id: 'e2', owner: 1, type: 'INFANTRY', x: 4, y: 5 },
      ],
      hands: [['ARROW_VOLLEY', 'PINCER', 'ASSAULT', 'REPOSITION'], []],
    }),
    0,
  ],
  [
    '4 defensive crisis',
    board({
      units: [
        { ...K0, x: 6, y: 1, hp: 2 },
        K1,
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 0 },
        { id: 'A1', owner: 0, type: 'ARCHER', x: 0, y: 2 },
        { id: 'e1', owner: 1, type: 'CAVALRY', x: 3, y: 1 },
        { id: 'e2', owner: 1, type: 'ARCHER', x: 5, y: 3 },
        { id: 'e3', owner: 1, type: 'INFANTRY', x: 5, y: 5 },
      ],
      hands: [['ASSAULT', 'FORTIFY', 'MOBILIZE'], []],
    }),
    0,
  ],
  [
    '5 multi-unit move cards',
    board({ units: [...ARMY], hands: [['MARCH', 'REPOSITION', 'MOBILIZE', 'MARCH'], []] }),
    0,
  ],
  [
    '6 volley + charge',
    board({
      units: [...ARMY],
      hands: [['ARROW_VOLLEY', 'CAVALRY_CHARGE', 'ASSAULT', 'PINCER'], []],
    }),
    0,
  ],
  [
    '7 AP 0 conversion',
    board({
      units: [...ARMY],
      hands: [['ARROW_VOLLEY', 'CAVALRY_CHARGE', 'FORTIFY'], []],
      actionPoints: 0,
      hadPlayerActionThisTurn: true,
    }),
    0,
  ],
  [
    '8 DISCARD',
    board({
      units: [...ARMY],
      hands: [
        [
          'PINCER',
          'MARCH',
          'ARROW_VOLLEY',
          'CAVALRY_CHARGE',
          'MOBILIZE',
          'FORTIFY',
          'REPOSITION',
          'ASSAULT',
        ],
        [],
      ],
      turnPhase: 'DISCARD',
      actionPoints: 0,
    }),
    0,
  ],
  [
    '9 high-branch midgame (8 cards)',
    board({
      units: [...ARMY],
      hands: [
        [
          'PINCER',
          'MARCH',
          'ARROW_VOLLEY',
          'CAVALRY_CHARGE',
          'MOBILIZE',
          'FORTIFY',
          'REPOSITION',
          'GALLOP',
        ],
        [],
      ],
    }),
    0,
  ],
  [
    '10 immediate win available',
    board({
      units: [
        K0,
        { ...K1, x: 0, y: 6 },
        { id: 'C1', owner: 0, type: 'CAVALRY', x: 3, y: 5 },
        { id: 'A1', owner: 0, type: 'ARCHER', x: 5, y: 2 },
        { id: 'e1', owner: 1, type: 'INFANTRY', x: 5, y: 4, hp: 1 },
      ],
      hands: [['ASSAULT', 'MARCH', 'MOBILIZE'], []],
    }),
    0,
  ],
  [
    '11 low budget (scenario 9 board)',
    board({
      units: [...ARMY],
      hands: [
        [
          'PINCER',
          'MARCH',
          'ARROW_VOLLEY',
          'CAVALRY_CHARGE',
          'MOBILIZE',
          'FORTIFY',
          'REPOSITION',
          'GALLOP',
        ],
        [],
      ],
    }),
    0,
    LOW_BUDGET,
  ],
  [
    '12 near no-progress threshold (count 18)',
    board({
      units: [...ARMY],
      hands: [['ASSAULT', 'MARCH', 'FORTIFY'], []],
      turnNumber: 41,
      noProgressTurnCount: 18,
    }),
    0,
  ],
];

function stats(t: number[]) {
  const s = [...t].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] ?? 0;
  return {
    mean: s.reduce((a, b) => a + b, 0) / s.length,
    median: q(0.5),
    p95: q(0.95),
    max: s[s.length - 1] ?? 0,
  };
}
function time(fn: () => unknown) {
  for (let i = 0; i < WARMUP; i += 1) fn();
  const t: number[] = [];
  for (let i = 0; i < SAMPLES; i += 1) {
    const a = now();
    fn();
    t.push(now() - a);
  }
  return stats(t);
}
const f = (n: number) => n.toFixed(2);

it('AI strategy benchmark', () => {
  const rows = [
    '| scenario | strategy | legal | generated | dry-runs | evaluated | expanded | win checks / resolves | depth | exhaustion | mean ms | median ms | P95 ms | max ms |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|',
  ];
  const phases = [
    '| scenario | context + root legal ms | sandbox build ms | immediate-win ms | deep generation ms (gen / dry-runs) | evaluate root ms | dedup ms (merged) | execute chosen ms | TACTICAL diag OFF / DETAILED ms |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const [name, state, seat, extra = {}] of scenarios) {
    const c = createAgentContext(state, RULES, seat);
    if (!c.ok) throw new Error(`${name}: ${c.error.code}`);
    const obs = c.context.observation;
    const legal = c.context.legalActions as GameAction[];
    const ctxT = time(() => createAgentContext(state, RULES, seat));
    const sbT = obs.phase === 'BATTLE' ? time(() => buildSyntheticBattle(obs, RULES, seat)) : null;
    let execT: ReturnType<typeof stats> | null = null;
    for (const id of STRATEGIES) {
      const cfg = config(id, { ...extra, diagnostics: 'SUMMARY' });
      const rs = createAgentRandomState(42, seat);
      const run = () =>
        chooseAgentAction({ context: c.context, rules: RULES, randomState: rs, config: cfg });
      const d = run();
      if (!d.ok) throw new Error(`${name} ${id}: ${d.reason}`);
      const t = time(run);
      const g = d.diagnostics;
      const w = g?.work;
      if (id === 'BALANCED') execT = time(() => applyMatchAction(state, RULES, d.action));
      rows.push(
        `| ${name} | ${id} | ${legal.length} | ${w?.generatedCandidateCount ?? 0} | ${w?.cardDryRunCount ?? 0} | ${g?.evaluatedCandidateCount ?? 0} | ${g?.expandedNodeCount ?? 0} | ${w?.immediateWinCheckCount ?? 0} / ${w?.immediateWinResolverCount ?? 0} | ${g?.searchDepthReached ?? 0} | ${w?.budgetExhaustionReason ?? '—'} | ${f(t.mean)} | ${f(t.median)} | ${f(t.p95)} | ${f(t.max)} |`,
      );
    }
    let comp = '— | — | — | — | —';
    if (obs.phase === 'BATTLE') {
      const cfg = config('TACTICAL', extra);
      const env = buildBattleEnv(
        obs,
        RULES,
        seat,
        cfg.weights,
        cfg.cardPreference,
        cfg.evaluationModel,
      );
      if (env !== null) {
        const winT = time(() => findImmediateWinningAction(env, legal, new SearchWork(cfg.search)));
        let gen = 0;
        let dry = 0;
        const deepT = time(() => {
          const w = new SearchWork(cfg.search);
          gen = budgetedChildren(env.root, RULES, seat, w).length;
          dry = w.dryRuns;
        });
        const evalT = time(() => evaluateState(env, env.root, 0));
        let merged = 0;
        const dedupT = time(() => {
          merged = dedupeForSearch(legal, env.root.players[seat].hand).merged;
        });
        comp = `${f(winT.median)} | ${f(deepT.median)} (${gen} / ${dry}) | ${f(evalT.median)} | ${f(dedupT.median)} (${merged})`;
      }
    }
    const diag = (mode: 'OFF' | 'DETAILED') => {
      const cfg = config('TACTICAL', { ...extra, diagnostics: mode });
      const rs = createAgentRandomState(42, seat);
      return time(() =>
        chooseAgentAction({ context: c.context, rules: RULES, randomState: rs, config: cfg }),
      ).median;
    };
    phases.push(
      `| ${name} | ${f(ctxT.median)} | ${sbT === null ? '—' : f(sbT.median)} | ${comp} | ${execT === null ? '—' : f(execT.median)} | ${f(diag('OFF'))} / ${f(diag('DETAILED'))} |`,
    );
  }
  host.process.stdout.write(
    `\n[bench:ai] node ${host.process.version} ${host.process.platform}/${host.process.arch}; warm-up ${WARMUP}, samples ${SAMPLES}\n${rows.join('\n')}\n\n${phases.join('\n')}\n`,
  );
});

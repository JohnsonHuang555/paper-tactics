/**
 * Phase 1D.1 AI benchmark (`npm run bench`; never part of `npm test`).
 * Per scenario and strategy: decision time (mean / median / P95 / max),
 * legal actions, evaluated candidates, expanded nodes, depth, budget
 * exhaustion rate. Separately: AgentContext creation, sandbox construction
 * and the formal execution of the chosen action. Time is measured OUTSIDE the
 * decision; it never influences any decision. No absolute thresholds.
 */
import { it } from 'vitest';
import { applyMatchAction, createAgentContext, type MatchState } from '../../src/game';
import { createAgentRandomState } from '../../src/game/ai/agent-random';
import { buildSyntheticBattle } from '../../src/game/ai/search/search-sandbox';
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

const scenarios: [string, MatchState, 0 | 1][] = [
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
    '| scenario | strategy | legal | evaluated | expanded | depth | exhausted | mean ms | median ms | P95 ms | max ms |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  const phases = [
    '| scenario | context ms (median) | sandbox build ms (median) | formal execution of chosen action ms (median) |',
    '|---|---:|---:|---:|',
  ];
  for (const [name, state, seat] of scenarios) {
    const c = createAgentContext(state, RULES, seat);
    if (!c.ok) throw new Error(`${name}: ${c.error.code}`);
    const obs = c.context.observation;
    const ctxT = time(() => createAgentContext(state, RULES, seat));
    const sbT = obs.phase === 'BATTLE' ? time(() => buildSyntheticBattle(obs, RULES, seat)) : null;
    let execT: ReturnType<typeof stats> | null = null;
    for (const id of STRATEGIES) {
      const cfg = config(id, { diagnostics: 'SUMMARY' });
      const rs = createAgentRandomState(42, seat);
      const run = () =>
        chooseAgentAction({ context: c.context, rules: RULES, randomState: rs, config: cfg });
      const d = run();
      if (!d.ok) throw new Error(`${name} ${id}: ${d.reason}`);
      const t = time(run);
      const g = d.diagnostics;
      if (id === 'BALANCED') execT = time(() => applyMatchAction(state, RULES, d.action));
      rows.push(
        `| ${name} | ${id} | ${c.context.legalActions.length} | ${g?.evaluatedCandidateCount ?? 0} | ${g?.expandedNodeCount ?? 0} | ${g?.searchDepthReached ?? 0} | ${g?.budgetExhausted === true ? 'yes' : 'no'} | ${f(t.mean)} | ${f(t.median)} | ${f(t.p95)} | ${f(t.max)} |`,
      );
    }
    phases.push(
      `| ${name} | ${f(ctxT.median)} | ${sbT === null ? '—' : f(sbT.median)} | ${execT === null ? '—' : f(execT.median)} |`,
    );
  }
  host.process.stdout.write(
    `\n[bench:ai] node ${host.process.version} ${host.process.platform}/${host.process.arch}; warm-up ${WARMUP}, samples ${SAMPLES}\n${rows.join('\n')}\n\n${phases.join('\n')}\n`,
  );
});

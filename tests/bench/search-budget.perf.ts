/**
 * Phase 1D.1b targeted search-budget benchmark (`npm run bench`; never part of
 * `npm test`). Uses only the decision API + diagnostics, so the same file
 * runs unchanged on 1D.1a (bef4d6f) for a before / after comparison.
 * Timing is measured outside the decision and never influences it. No
 * absolute thresholds.
 */
import { it } from 'vitest';
import { createAgentContext, type MatchState } from '../../src/game';
import { createAgentRandomState } from '../../src/game/ai/agent-random';
import { chooseAgentAction } from '../../src/game/ai/strategy';
import { RULES } from '../game/helpers';
import { board, config, K0, K1 } from '../game/ai/ai-helpers';

const host = globalThis as unknown as {
  performance: { now(): number };
  process: { version: string; platform: string; arch: string; stdout: { write(s: string): void } };
};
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
const MOVE_CARDS = board({
  units: [...ARMY],
  hands: [['MARCH', 'REPOSITION', 'MOBILIZE', 'GALLOP'], []],
});
const ATTACK_CARDS = board({
  units: [...ARMY],
  hands: [['ARROW_VOLLEY', 'PINCER', 'CAVALRY_CHARGE', 'ASSAULT'], []],
});
const WIN = board({
  units: [
    ...ARMY.filter((u) => u.id !== 'K1'),
    { id: 'K1', owner: 1, type: 'KING', x: 2, y: 1, hp: 1 },
  ],
  hands: [['MARCH', 'REPOSITION', 'MOBILIZE', 'GALLOP'], []],
});
const TINY = {
  maxGeneratedCandidates: 1,
  maxCardDryRuns: 1,
  maxEvaluatedCandidates: 1,
  maxExpandedNodes: 1,
  maxDepth: 1,
  beamWidth: 1,
};

const scenarios: [string, MatchState, string, Record<string, number>][] = [
  ['A high-branch move cards, default', MOVE_CARDS, 'TACTICAL', {}],
  ['B multi-unit attack cards, default', ATTACK_CARDS, 'TACTICAL', {}],
  ['C move cards, tiny (all 1)', MOVE_CARDS, 'TACTICAL', TINY],
  ['D move cards, generated 64', MOVE_CARDS, 'TACTICAL', { maxGeneratedCandidates: 64 }],
  ['E attack cards, dry-runs 16', ATTACK_CARDS, 'TACTICAL', { maxCardDryRuns: 16 }],
  ['F immediate win, tiny (all 1)', WIN, 'TACTICAL', TINY],
  ['G move cards, default, one-ply', MOVE_CARDS, 'BALANCED', {}],
];

it('search budget benchmark', () => {
  const rows = [
    '| scenario | strategy | generated | dry-runs | evaluated | expanded | win checks | exhaustion | mean ms | median ms | P95 ms | max ms |',
    '|---|---|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|',
  ];
  for (const [name, state, id, search] of scenarios) {
    const c = createAgentContext(state, RULES, 0);
    if (!c.ok) throw new Error(name);
    const cfg = config(id as never, { search, diagnostics: 'SUMMARY' });
    const run = () =>
      chooseAgentAction({
        context: c.context,
        rules: RULES,
        randomState: createAgentRandomState(42, 0),
        config: cfg,
      });
    const d = run();
    if (!d.ok) throw new Error(`${name}: ${d.reason}`);
    const w = d.diagnostics?.work;
    for (let i = 0; i < WARMUP; i += 1) run();
    const t: number[] = [];
    for (let i = 0; i < SAMPLES; i += 1) {
      const s = host.performance.now();
      run();
      t.push(host.performance.now() - s);
    }
    t.sort((a, b) => a - b);
    const f = (x: number) => x.toFixed(2);
    const mean = t.reduce((a, b) => a + b, 0) / t.length;
    const p95 = t[Math.min(t.length - 1, Math.ceil(0.95 * t.length) - 1)] ?? 0;
    rows.push(
      `| ${name} | ${id} | ${w?.generatedCandidateCount ?? 0} | ${w?.cardDryRunCount ?? 0} | ${w?.evaluatedCandidateCount ?? 0} | ${w?.expandedNodeCount ?? 0} | ${w?.immediateWinCheckCount ?? 0} | ${w?.budgetExhaustionReason ?? '—'} | ${f(mean)} | ${f(t[Math.floor(t.length / 2)] ?? 0)} | ${f(p95)} | ${f(t[t.length - 1] ?? 0)} |`,
    );
  }
  host.process.stdout.write(
    `\n[bench:budget] node ${host.process.version} ${host.process.platform}/${host.process.arch}; warm-up ${WARMUP}, samples ${SAMPLES}\n${rows.join('\n')}\n`,
  );
});

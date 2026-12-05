/**
 * Phase 1D.1 full AI smoke matrix (`npm run smoke:ai`).
 * Engineering Smoke Test — Not Balance Evidence.
 * 21 strategy pairings (mirrors included) × 4 = 84 matches (both seat orders,
 * both first seats, fixed seeds, every seat on the formal 均衡陣) + 12 extreme
 * lineup matches. Fails on any failure, illegal action, surrender or cap hit.
 */
import { expect, it } from 'vitest';
import type { SmokeResult } from '../game/ai/smoke-runner';
import { extremeCases, matrixCases, runCase, summarize } from '../game/ai/smoke-matrix';

const host = globalThis as unknown as {
  performance: { now(): number };
  process: { version: string; platform: string; arch: string; stdout: { write(s: string): void } };
};

it('AI smoke matrix', () => {
  const t0 = host.performance.now();
  const matrix: SmokeResult[] = [];
  const perPair = new Map<string, { w0: number; w1: number; d: number }>();
  for (const c of matrixCases()) {
    const r = runCase(c);
    matrix.push(r);
    const key = `${c.strategies[0]} vs ${c.strategies[1]}`;
    const p = perPair.get(key) ?? { w0: 0, w1: 0, d: 0 };
    if (r.result?.kind === 'WIN') {
      if (r.result.winner === 0) p.w0 += 1;
      else p.w1 += 1;
    } else p.d += 1;
    perPair.set(key, p);
  }
  const extremes = extremeCases().map((c) => ({ c, r: runCase(c) }));
  const all = [...matrix, ...extremes.map((e) => e.r)];
  const ms = host.performance.now() - t0;
  const failures = all.filter((r) => r.status !== 'COMPLETED');
  const lines = [
    '',
    '[smoke:ai] Engineering Smoke Test — Not Balance Evidence',
    `[smoke:ai] node ${host.process.version} ${host.process.platform}/${host.process.arch}; wall ${(ms / 1000).toFixed(1)} s`,
    `[smoke:ai] matrix: ${JSON.stringify(summarize(matrix))}`,
    `[smoke:ai] extremes: ${JSON.stringify(summarize(extremes.map((e) => e.r)))}`,
    `[smoke:ai] all: ${JSON.stringify(summarize(all))}`,
    '[smoke:ai] per pairing (seat0 strategy vs seat1 strategy: seat0 wins / seat1 wins / draws):',
    ...[...perPair.entries()].map(([k, v]) => `  ${k}: ${v.w0}/${v.w1}/${v.d}`),
    '[smoke:ai] extreme lineups:',
    ...extremes.map(
      ({ c, r }) => `  ${c.name}: ${r.status} ${JSON.stringify(r.result)} turns ${r.playerTurns}`,
    ),
    ...failures.map((r) => `[smoke:ai] FAILURE ${JSON.stringify(r.repro)} ${r.failure ?? ''}`),
    '',
  ];
  host.process.stdout.write(lines.join('\n'));
  expect(failures).toEqual([]);
  const s = summarize(all);
  expect(s.invalidActions).toBe(0);
  expect(s.unexpectedSurrenders).toBe(0);
  expect(s.safetyCapExceeded).toBe(0);
  // 1D.1b F08: reaching a budget is fine (exhaustion); exceeding it never is.
  expect(s.budgetViolations).toBe(0);
  expect(s.workCheckedDecisions).toBeGreaterThan(0);
  expect(Object.keys(s.cardPlaysByDefinition).sort()).toHaveLength(10);
});

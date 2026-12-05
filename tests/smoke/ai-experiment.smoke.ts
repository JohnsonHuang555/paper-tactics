/**
 * Phase 1D.1a paired smoke experiments (`npm run smoke:experiment`).
 * Engineering Smoke Test — Not Balance Evidence.
 *
 *   AI_EXPERIMENT = A | B | C   (A = PR #5 policy, run from a checkout of
 *                                commit c977f23 with these test files;
 *                                B = 1D.1a correctness hardening with the
 *                                LEGACY_1D1 evaluation; C = 1D.1a default)
 *   AI_MANIFEST   = IN | OOS    (IN = the PR #5 96-match manifest;
 *                                OOS = the out-of-sample manifest)
 *   AI_OUT        = output JSON path
 * Per-match records (seeds, configs, result, trusted-host analytics) are
 * written so experiments can be compared match by match.
 */
import { expect, it } from 'vitest';
import * as aiConfig from '../../src/game/ai/ai-config';
import { RULES } from '../game/helpers';
import { config } from '../game/ai/ai-helpers';
import {
  extremeCases,
  IN_SAMPLE,
  matrixCases,
  OUT_OF_SAMPLE,
  runCase,
} from '../game/ai/smoke-matrix';

interface Host {
  performance: { now(): number };
  process: {
    version: string;
    platform: string;
    arch: string;
    env: Record<string, string | undefined>;
    stdout: { write(s: string): void };
  };
}
const host = globalThis as unknown as Host;
type FS = { writeFileSync(path: string, data: string): void };

it('paired smoke experiment', async () => {
  const env = host.process.env;
  const experiment = env['AI_EXPERIMENT'] ?? 'C';
  const manifest = env['AI_MANIFEST'] ?? 'IN';
  const out = env['AI_OUT'] ?? `/tmp/ai-smoke-${experiment}-${manifest}.json`;
  const plan = manifest === 'OOS' ? OUT_OF_SAMPLE : IN_SAMPLE;
  const extra: Record<string, unknown> =
    experiment === 'B' ? { evaluationModel: 'LEGACY_1D1' } : {};
  const cases = [...matrixCases(plan), ...extremeCases(plan)];
  const policyVersion =
    (aiConfig as unknown as { AI_POLICY_VERSION?: string }).AI_POLICY_VERSION ?? '1D.1';
  const strategyConfigs = Object.fromEntries(
    ['RANDOM', 'AGGRESSIVE', 'DEFENSIVE', 'CAVALRY_RUSH', 'BALANCED', 'TACTICAL'].map((id) => [
      id,
      config(id as never, { ...extra, diagnostics: 'SUMMARY' }),
    ]),
  );
  const t0 = host.performance.now();
  const matches = cases.map((c) => {
    const t = host.performance.now();
    const r = runCase(c, extra);
    const ms = host.performance.now() - t;
    return {
      matchId: `smoke-${c.matchSeed}`,
      group: c.group ?? 'MATRIX',
      matchSeed: c.matchSeed,
      agentSeed: c.agentSeed,
      strategies: c.strategies,
      deployments: c.lineups,
      status: r.status,
      failure: r.failure,
      result: r.result,
      playerTurns: r.playerTurns,
      firstSeat: r.firstSeat,
      decisions: r.decisions,
      invalidActions: r.invalidActions,
      unexpectedSurrenders: r.unexpectedSurrenders,
      safetyCapExceeded: r.safetyCapExceeded,
      searchNodes: r.searchNodes,
      evaluated: r.evaluated,
      budgetExhaustions: r.budgetExhaustions,
      budgetViolations: r.budgetViolations,
      workCheckedDecisions: r.workCheckedDecisions,
      maxWork: r.maxWork,
      runtimeMs: Math.round(ms),
      totals: r.report.totals,
      seats: r.report.seats,
      repetition: r.report.repetition,
      drawSignals: r.report.drawSignals,
      drawCause: r.report.drawCause,
      cards: r.report.cards,
      formation: r.formation?.map((f) => ({
        seat: f.seat,
        verified: f.verified,
        issues: f.issues,
      })),
    };
  });
  const doc = {
    experiment,
    manifest,
    aiPolicyVersion: policyVersion,
    rulesetVersion: RULES.version,
    engineVersion: 'phase-1c',
    node: host.process.version,
    platform: `${host.process.platform}/${host.process.arch}`,
    wallMs: Math.round(host.performance.now() - t0),
    strategyConfigs,
    matches,
  };
  const mod = 'node:fs';
  const fs = (await import(mod)) as unknown as FS;
  fs.writeFileSync(out, `${JSON.stringify(doc)}\n`);
  host.process.stdout.write(
    `\n[smoke:experiment] ${experiment}/${manifest} policy ${policyVersion}: ${matches.length} matches, ${String(doc.wallMs)} ms → ${out}\n`,
  );
  expect(matches.filter((m) => m.status === 'ENGINE_OR_AGENT_FAILURE')).toEqual([]);
});

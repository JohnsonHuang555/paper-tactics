/** Shared fixtures for the Phase 1D.2 simulator tests (fast configs). */
import {
  parseExperimentConfig,
  type ParsedExperiment,
} from '../../src/game/simulator/experiment-config';
import {
  generateManifest,
  type ExperimentManifest,
} from '../../src/game/simulator/experiment-manifest';

/** RANDOM vs RANDOM on a 6-turn experimental ruleset: complete lifecycle in milliseconds. */
export const quickConfig = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  schemaVersion: 1,
  experimentId: 'test-quick',
  masterSeed: 7,
  rulesets: [{ id: 'exp-turns-6', patches: [{ kind: 'TOTAL_TURN_LIMIT', value: 6 }] }],
  formations: ['F01', 'F03', 'F04'],
  strategyProfiles: [{ id: 'R', strategyId: 'RANDOM' }],
  matrix: { kind: 'FORMATION', strategyProfile: 'R' },
  replication: { matchesPerCell: 4 },
  execution: { workers: 1, replayPolicy: { mode: 'FAILURES_ONLY' } },
  ...over,
});

export function parsed(cfg: unknown): ParsedExperiment {
  const p = parseExperimentConfig(cfg);
  if (!p.ok) throw new Error(p.issues.join('\n'));
  return p.experiment;
}

export function manifestOf(cfg: unknown): { exp: ParsedExperiment; manifest: ExperimentManifest } {
  const exp = parsed(cfg);
  const m = generateManifest(exp);
  if (!m.ok) throw new Error(m.issues.join('\n'));
  return { exp, manifest: m.manifest };
}

export const issuesOf = (cfg: unknown): readonly string[] => {
  const p = parseExperimentConfig(cfg);
  return p.ok ? [] : p.issues;
};

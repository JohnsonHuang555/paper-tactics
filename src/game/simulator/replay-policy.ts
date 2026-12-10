/**
 * Replay sampling (Phase 1D.2 §29). Every decision here is a pure function of
 * the case identity and the experiment seed — never of worker completion
 * order. Replays are internal authoritative data (secret seed, hidden hands):
 * never a public PlayerView.
 */
import type { ReplayPolicy } from './experiment-config';
import type { SimulationStatus } from './match-runner';
import { schedulingUniform, type SeedContext } from './seed-manager';

/** Should the runner record inputs for this case? (Cheap: inputs only.) */
export const shouldRecord = (p: ReplayPolicy): boolean => p.mode !== 'NONE';

/** Keep the recorded replay of a finished case? Failures are always kept when recording. */
export function keepReplay(
  p: ReplayPolicy,
  ctx: SeedContext,
  caseId: string,
  status: SimulationStatus,
): boolean {
  if (p.mode === 'NONE') return false;
  if (status !== 'COMPLETED') return true;
  if (p.mode === 'ALL') return true;
  if (p.mode === 'SAMPLE_RATE')
    return schedulingUniform(ctx, { replaySample: caseId }) < (p.sampleRate ?? 0);
  return false; // FAILURES_ONLY; REPRESENTATIVE picks after the run (`representativeCases`)
}

/**
 * REPRESENTATIVE: after all results exist, the first `perReason` COMPLETED
 * cases (in manifest order) of every (ruleset, result reason) group, plus the
 * first case of every draw cause. Their replays are produced by a
 * deterministic re-run (the re-run must reproduce the same result digest).
 */
export function representativeCases(
  results: readonly {
    readonly index: number;
    readonly rulesetId: string;
    readonly status: SimulationStatus;
    readonly reason: string | null;
    readonly drawCause: string | null;
  }[],
  perReason: number,
): number[] {
  const taken = new Map<string, number>();
  const out = new Set<number>();
  const sorted = [...results].sort((a, b) => a.index - b.index);
  for (const r of sorted) {
    if (r.status !== 'COMPLETED' || r.reason === null) continue;
    const keys = [`${r.rulesetId}|reason|${r.reason}`];
    if (r.drawCause !== null) keys.push(`${r.rulesetId}|draw|${r.drawCause}`);
    for (const k of keys) {
      const n = taken.get(k) ?? 0;
      if (n < perReason) {
        taken.set(k, n + 1);
        out.add(r.index);
      }
    }
  }
  return [...out].sort((a, b) => a - b);
}

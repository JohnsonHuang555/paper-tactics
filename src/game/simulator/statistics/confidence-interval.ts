/**
 * 95 % Wilson score interval (BALANCE_SIMULATION_SPEC §7). Assumes the n
 * trials are INDEPENDENT Bernoulli samples: valid for distinct cases of one
 * ruleset (each has its own seeds); NOT valid for pooling CRN-paired cases of
 * several rulesets (same seeds) — reports pool per ruleset only.
 * n = 0 → null (never NaN / Infinity).
 */
export const Z95 = 1.959963984540054;

export interface Interval {
  readonly low: number;
  readonly high: number;
}

export function wilson(successes: number, n: number, z: number = Z95): Interval | null {
  if (
    !Number.isInteger(n) ||
    n <= 0 ||
    !Number.isInteger(successes) ||
    successes < 0 ||
    successes > n
  )
    return null;
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/** k / n, or null when n = 0. */
export const ratio = (k: number, n: number): number | null => (n > 0 ? k / n : null);

/** Nearest-rank percentile (p in (0, 100]) of a non-empty list; null when empty. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * s.length));
  return s[rank - 1] ?? null;
}

export const mean = (values: readonly number[]): number | null =>
  values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;

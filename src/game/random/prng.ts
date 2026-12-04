/**
 * mulberry32 — a 32-bit PRNG with a single uint32 of state (Tommy Ettinger's
 * public-domain design). Chosen because:
 *  - the whole state is one uint32 → trivially serialisable / restorable;
 *  - EVERY uint32 (including 0) is a valid state: there is no degenerate seed;
 *  - it only uses 32-bit integer ops (`Math.imul`, shifts) → identical results
 *    in every JS engine, no floating point.
 * It is for reproducible simulation/replay, NOT cryptographically secure.
 * In online play the server must generate the seed and never send RNG state
 * to clients.
 */
export type RngState = number;

const UINT32 = 0x1_0000_0000;

export function isValidRngState(v: unknown): v is RngState {
  return Number.isInteger(v) && (v as number) >= 0 && (v as number) < UINT32;
}

/** Advance once. Returns the uint32 output and the next state; never mutates. */
export function nextUint32(state: RngState): { readonly value: number; readonly state: RngState } {
  const s = (state + 0x6d2b79f5) >>> 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { value: (t ^ (t >>> 14)) >>> 0, state: s };
}

/**
 * Uniform integer in [0, n) by rejection sampling (no modulo bias).
 * `n` must be an integer in [1, 2^32].
 */
export function randomInt(
  state: RngState,
  n: number,
): { readonly value: number; readonly state: RngState } {
  if (!Number.isInteger(n) || n < 1 || n > UINT32) throw new RangeError(`invalid bound ${n}`);
  const limit = UINT32 - (UINT32 % n);
  let s = state;
  for (;;) {
    const r = nextUint32(s);
    s = r.state;
    if (r.value < limit) return { value: r.value % n, state: s };
  }
}

/** murmur3 fmix32 finaliser: spreads seed bits so nearby seeds give unrelated streams. */
function mix32(x: number): number {
  let h = x >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Independent per-seat streams from one match seed (seat 0 and 1 never share a stream). */
export function deriveSeatRngState(matchSeed: number, seat: 0 | 1): RngState {
  if (!isValidRngState(matchSeed))
    throw new RangeError(`match seed must be a uint32, got ${String(matchSeed)}`);
  return mix32((matchSeed ^ (seat === 0 ? 0x9e3779b9 : 0x7f4a7c15)) >>> 0);
}

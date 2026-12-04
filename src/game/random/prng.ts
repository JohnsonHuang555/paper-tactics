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

/**
 * Version of every deterministic random contract (PRNG, stream derivation,
 * shuffle, card-id scheme). Same seed + same version + same actions → same
 * game. Bump whenever any of them changes; old replays then need the old engine.
 *   1 — Phase 1B (PR #3 @4bbd369): card ids = position after the initial shuffle.
 *   2 — Phase 1B.1: opaque card ids from a separate per-seat id stream; the deck
 *       stream and shuffle are unchanged, so the same seed gives the same card
 *       ORDER (definitions) as version 1, only the ids differ.
 */
export const ENGINE_RANDOM_VERSION = 2;

/**
 * Per-seat card-identity stream, independent of the deck stream (different
 * salt), so ids reveal nothing about shuffle positions.
 */
export function deriveSeatCardIdRngState(matchSeed: number, seat: 0 | 1): RngState {
  if (!isValidRngState(matchSeed))
    throw new RangeError(`match seed must be a uint32, got ${String(matchSeed)}`);
  return mix32((matchSeed ^ (seat === 0 ? 0x3c6ef372 : 0xa54ff53a) ^ 0x5be0cd19) >>> 0);
}

/**
 * Phase 1C: deployment unit ids. Keyed two-round bijection of a per-seat
 * counter: `fmix32(fmix32(counter ^ k1) ^ k2)`. fmix32 is a bijection on
 * uint32, so distinct counters never collide and a removed unit's id is never
 * issued again. The keys come from the match seed, so ids look random and do
 * not directly reveal how many placements a player made. This is an
 * obfuscation, NOT cryptography: anyone holding the seed can invert it.
 */
export function deploymentUnitIdValue(matchSeed: number, seat: 0 | 1, counter: number): number {
  if (!isValidRngState(matchSeed))
    throw new RangeError(`match seed must be a uint32, got ${String(matchSeed)}`);
  if (!isValidRngState(counter)) throw new RangeError('unit id counter exhausted');
  const k1 = mix32((matchSeed ^ (seat === 0 ? 0x510e527f : 0x9b05688c)) >>> 0);
  const k2 = mix32((matchSeed ^ (seat === 0 ? 0x1f83d9ab : 0x5be0cd19) ^ 0xa5a5a5a5) >>> 0);
  return mix32((mix32((counter ^ k1) >>> 0) ^ k2) >>> 0);
}

/**
 * Phase 1C: first seat. Independent stream (own salt): consuming it never
 * touches the deck or card-id streams, and it depends ONLY on the match seed
 * (not on armies, lock order, timeouts or formation strength). Uniform over
 * {0, 1} via rejection-sampled randomInt.
 */
export function deriveFirstSeat(matchSeed: number): 0 | 1 {
  if (!isValidRngState(matchSeed))
    throw new RangeError(`match seed must be a uint32, got ${String(matchSeed)}`);
  const state = mix32((matchSeed ^ 0x6a09e667 ^ 0xbb67ae85) >>> 0);
  return randomInt(state, 2).value === 0 ? 0 : 1;
}

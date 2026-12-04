import { randomInt, type RngState } from './prng';

/**
 * Fisher–Yates (Durstenfeld) shuffle. Returns a NEW array containing exactly
 * the input elements and the advanced RNG state; the input array is untouched.
 */
export function shuffle<T>(
  items: readonly T[],
  state: RngState,
): { readonly items: T[]; readonly state: RngState } {
  const out = [...items];
  let s = state;
  for (let i = out.length - 1; i > 0; i -= 1) {
    const r = randomInt(s, i + 1);
    s = r.state;
    const j = r.value;
    const tmp = out[i] as T;
    out[i] = out[j] as T;
    out[j] = tmp;
  }
  return { items: out, state: s };
}

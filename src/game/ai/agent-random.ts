import type { Seat } from '../domain/unit';
import { isValidRngState, randomInt } from '../random/prng';

/**
 * Independent AI randomness (Phase 1D.1, AI_STRATEGY_SPEC.md §4).
 *
 * The AI stream is a separate mulberry32 state owned by the TRUSTED HOST and
 * passed in / returned with every decision (no hidden mutable state, no global
 * RNG). It is derived from a host-chosen AGENT seed — never from the match
 * seed, a deck RNG state or any engine state — with a per-seat salt, so the
 * two seats never share a stream. Advancing it never touches the engine RNG.
 */
export interface AgentRandomState {
  readonly kind: 'AGENT_RNG';
  readonly state: number;
}

const SEAT_SALT: readonly [number, number] = [0x3c6ef372, 0xa54ff53a];
const AGENT_SALT = 0x510e527f; // differs from every engine salt

/** murmur3 fmix32 (local copy: the AI stream shares no code path with engine seeding). */
function fmix32(v: number): number {
  let x = v >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

/**
 * Stream of `seat` for host-chosen `agentSeed` (uint32). Hosts give every
 * match its own agent seed (e.g. from the experiment seed and match index),
 * so matches and seats are independent and reproducible.
 */
export function createAgentRandomState(agentSeed: number, seat: Seat): AgentRandomState {
  if (!isValidRngState(agentSeed)) throw new RangeError('agentSeed must be a uint32');
  return Object.freeze({
    kind: 'AGENT_RNG',
    state: fmix32(fmix32(agentSeed ^ AGENT_SALT) ^ SEAT_SALT[seat]),
  });
}

export function isAgentRandomState(v: unknown): v is AgentRandomState {
  if (v === null || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return r['kind'] === 'AGENT_RNG' && isValidRngState(r['state']);
}

/** Uniform index in [0, n). Returns the index and the NEXT state (input untouched). */
export function agentRandomIndex(
  rs: AgentRandomState,
  n: number,
): { readonly index: number; readonly next: AgentRandomState } {
  const r = randomInt(rs.state, n);
  return { index: r.value, next: Object.freeze({ kind: 'AGENT_RNG', state: r.state }) };
}

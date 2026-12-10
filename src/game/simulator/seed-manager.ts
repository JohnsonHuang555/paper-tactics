/**
 * Deterministic experiment seeds (Phase 1D.2 §15). Every seed is a pure
 * function of (masterSeed, experimentId, purpose, identity parts, attempt)
 * through SHA-256 — never Math.random, Date.now, process ids or worker order.
 * Purposes are separated so the match stream, each seat's AI stream and the
 * experiment-scheduling stream (replay sampling) never share a seed.
 *
 * Seeds are 32-bit (the engine's mulberry32 contract). Collisions are
 * therefore possible (≈ 0.6 % for one pair among 7,200 seeds) and are
 * DETECTED and resolved by deterministic rejection (attempt + 1); the number
 * of rejections is reported. Not cryptographically secure; for reproducible
 * simulation only.
 */
import { deriveFirstSeat } from '../random/prng';
import { hashJson, uint32Of } from './hash';

export type SeedPurpose = 'MATCH' | 'AGENT_SEAT_0' | 'AGENT_SEAT_1' | 'SCHEDULING';

export interface SeedContext {
  readonly masterSeed: number;
  readonly experimentId: string;
}

export function deriveSeed(
  ctx: SeedContext,
  purpose: SeedPurpose,
  identity: unknown,
  attempt: number,
): number {
  return uint32Of(
    hashJson({
      v: 1,
      master: ctx.masterSeed,
      experiment: ctx.experimentId,
      purpose,
      identity,
      attempt,
    }),
  );
}

/** Uniform number in [0, 1) from the SCHEDULING stream (replay sampling, never match logic). */
export function schedulingUniform(ctx: SeedContext, identity: unknown): number {
  return deriveSeed(ctx, 'SCHEDULING', identity, 0) / 0x1_0000_0000;
}

/**
 * Allocates seeds for seed SLOTS (a slot = one matchup cell + replicate; the
 * ruleset is deliberately NOT part of the slot, so ruleset variants of the
 * same slot share seeds — Common Random Numbers, BALANCE_SIMULATION_SPEC §2.2).
 * Within one allocator, match seeds and agent seeds are unique.
 */
export class SeedAllocator {
  private readonly usedMatch = new Set<number>();
  private readonly usedAgent = new Set<number>();
  private readonly slots = new Map<
    string,
    { matchSeed: number; agentSeeds: readonly [number, number] }
  >();
  /** Rejections because the candidate seed was already used (32-bit collisions). */
  collisionsResolved = 0;
  /** Rejections because the candidate's engine-derived first seat was not the target. */
  firstSeatRejections = 0;

  /** `derive` is injectable only so tests can force collisions; experiments use `deriveSeed`. */
  constructor(
    private readonly ctx: SeedContext,
    private readonly derive: typeof deriveSeed = deriveSeed,
  ) {}

  /** Same slot key → same seeds (cached). `firstSeat` = required engine first seat. */
  slot(
    key: string,
    identity: unknown,
    firstSeat: 0 | 1,
  ): { matchSeed: number; agentSeeds: readonly [number, number] } {
    const cached = this.slots.get(key);
    if (cached !== undefined) return cached;
    let matchSeed = -1;
    for (let attempt = 0; matchSeed < 0; attempt += 1) {
      const s = this.derive(this.ctx, 'MATCH', identity, attempt);
      if (this.usedMatch.has(s)) this.collisionsResolved += 1;
      else if (deriveFirstSeat(s) !== firstSeat) this.firstSeatRejections += 1;
      else matchSeed = s;
    }
    this.usedMatch.add(matchSeed);
    const agent = (purpose: 'AGENT_SEAT_0' | 'AGENT_SEAT_1') => {
      for (let attempt = 0; ; attempt += 1) {
        const s = this.derive(this.ctx, purpose, identity, attempt);
        if (!this.usedAgent.has(s)) {
          this.usedAgent.add(s);
          return s;
        }
        this.collisionsResolved += 1;
      }
    };
    const out = { matchSeed, agentSeeds: [agent('AGENT_SEAT_0'), agent('AGENT_SEAT_1')] as const };
    this.slots.set(key, out);
    return out;
  }
}

/**
 * Case identity (Phase 1D.2 §12, F10). A CASE ID names a slot in the
 * experiment design; the CANONICAL INPUT KEY names the actual game input.
 * Two cases with different ids but the same input key are DUPLICATES (the
 * same deterministic game) and are rejected — a new id never makes a re-run
 * an independent sample. Execution-only parameters (case id, match id,
 * worker, diagnostics mode, replay policy, ordering) are not part of the key.
 */
import { AI_POLICY_VERSION, type StrategyConfig } from '../ai/ai-config';
import { ENGINE_RANDOM_VERSION } from '../random/prng';
import { ENGINE_VERSION } from '../replay/replay';
import { hashJson } from './hash';

export const PLACEMENT_POLICY = 'FIXED_COMPOSITION_TEMPLATE';

export interface CaseSeatInput {
  readonly strategyConfig: StrategyConfig;
  readonly agentSeed: number;
}

export interface CanonicalInput {
  readonly engineVersion: string;
  readonly engineRandomVersion: number;
  readonly aiPolicyVersion: string;
  readonly rulesetHash: string;
  readonly matchSeed: number;
  readonly allowSurrender: boolean;
  readonly seats: readonly [CaseSeatInput, CaseSeatInput];
}

export function canonicalInput(
  rulesetHash: string,
  matchSeed: number,
  seats: readonly [CaseSeatInput, CaseSeatInput],
  allowSurrender: boolean,
): CanonicalInput {
  return {
    engineVersion: ENGINE_VERSION,
    engineRandomVersion: ENGINE_RANDOM_VERSION,
    aiPolicyVersion: AI_POLICY_VERSION,
    rulesetHash,
    matchSeed,
    allowSurrender,
    seats,
  };
}

/** SHA-256 of the canonical game input (the formation + placement policy are inside each StrategyConfig). */
export const inputKeyOf = (input: CanonicalInput): string =>
  hashJson({ ...input, placementPolicy: PLACEMENT_POLICY });

/** Stable, human-readable case id. Unique within a manifest (validated). */
export function caseIdOf(parts: {
  readonly experimentId: string;
  readonly rulesetId: string;
  readonly cellKey: string;
  readonly replicate: number;
  readonly condition: string;
}): string {
  return `${parts.experimentId}:${parts.rulesetId}:${parts.cellKey}:r${String(parts.replicate).padStart(4, '0')}:${parts.condition}`;
}

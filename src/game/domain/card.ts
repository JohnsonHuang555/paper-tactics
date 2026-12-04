import type { CardId } from '../config/ruleset';

/**
 * One physical card. `id` is unique across the whole match and stable for its
 * lifetime (format `s{seat}-{nn}`, assigned AFTER the initial shuffle so the
 * number reveals nothing about the definition). Never use `definitionId` as
 * an identity: a deck holds several cards of the same definition.
 */
export interface CardInstance {
  readonly id: string;
  readonly definitionId: CardId;
}

/**
 * Per-player card zones and counters. Every CardInstance of the player is in
 * exactly one zone: deck + hand + discardPile = 30 (ruleset deck size).
 *   deck:        index 0 = top (next card drawn)
 *   hand:        acquisition order, index 0 = earliest acquired (timeout discards from here)
 *   discardPile: index 0 = earliest discarded
 */
export interface PlayerState {
  readonly deck: readonly CardInstance[];
  readonly hand: readonly CardInstance[];
  readonly discardPile: readonly CardInstance[];
  /** Consecutive own turns that ended by TIMEOUT with no valid player action. */
  readonly consecutiveAfkTimeouts: number;
  /** mulberry32 state (uint32). Authoritative secret: never send to clients. */
  readonly rngState: number;
}

export type CardMode = 'EXCLUSIVE' | 'GENERIC';

import type { GameState } from './game-state';
import type { Position } from './position';
import type { Seat, Unit } from './unit';

/**
 * Full match lifecycle (Phase 1C):
 *
 *   createMatch → DEPLOYMENT ──(both locked: LOCK_DEPLOYMENT or DEPLOYMENT_TIMEOUT)──▶ REVEAL
 *               ──(REVEAL_COMPLETE, trusted)──▶ BATTLE ──▶ FINISHED
 *
 * A discriminated union: a phase only carries the data that exists in it.
 * DEPLOYMENT has no decks, no bases and no first seat; REVEAL has the revealed
 * board, bases and first seat but no decks; BATTLE / FINISHED wrap the Phase 1B
 * battle `GameState`, which then owns the board, cards and the version.
 *
 * Ownership of the version: DEPLOYMENT / REVEAL own `stateVersion`; in BATTLE
 * / FINISHED the only version is `battle.stateVersion` (continued from the
 * REVEAL version, never reset). Use `getMatchStateVersion`.
 *
 * INTERNAL / AUTHORITATIVE: contains the seed and every secret. Never send a
 * MatchState to a player; use `projectPlayerState`.
 */
export interface SeatDeployment {
  /** The seat's deployed units, in creation order. Fresh units only (full HP, no shield). */
  readonly units: readonly Unit[];
  readonly locked: boolean;
  /** Next value of this seat's unit-id counter (secret; ids are never reused). */
  readonly unitIdCounter: number;
  /** Number of the seat's own successful deployment edits (visible to the owner only). */
  readonly revision: number;
}

interface MatchCommon {
  readonly matchId: string;
  readonly rulesetVersion: string;
  readonly engineRandomVersion: number;
  /** uint32 match seed. SECRET: never projected, never in events. */
  readonly seed: number;
}

export interface DeploymentMatchState extends MatchCommon {
  readonly kind: 'DEPLOYMENT';
  readonly stateVersion: number;
  readonly deployments: readonly [SeatDeployment, SeatDeployment];
}

export interface RevealMatchState extends MatchCommon {
  readonly kind: 'REVEAL';
  readonly stateVersion: number;
  /** Both armies (seat 0 units, then seat 1 units, each in creation order). */
  readonly units: readonly Unit[];
  /** Permanent bases = each king's position at reveal. */
  readonly bases: readonly [Position, Position];
  readonly firstSeat: Seat;
  /** stateVersion of the transition that revealed the formations. */
  readonly revealVersion: number;
}

export interface BattleMatchState extends MatchCommon {
  /** Always equal to `battle.phase`. */
  readonly kind: 'BATTLE' | 'FINISHED';
  readonly revealVersion: number;
  readonly battle: GameState;
}

export type MatchState = DeploymentMatchState | RevealMatchState | BattleMatchState;
export type MatchPhase = MatchState['kind'];

export function getMatchStateVersion(m: MatchState): number {
  return m.kind === 'DEPLOYMENT' || m.kind === 'REVEAL' ? m.stateVersion : m.battle.stateVersion;
}

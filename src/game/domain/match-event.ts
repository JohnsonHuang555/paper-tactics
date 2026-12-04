import type { GameEvent } from './event';
import type { Position } from './position';
import type { Seat, Unit } from './unit';

/**
 * Phase 1C authoritative (INTERNAL) match events. Deployment events carry the
 * secret formation of one seat; players only ever receive them through
 * `projectEventsForPlayer` (owner-only while deployment is secret).
 */
export type DeploymentEvent =
  | { readonly type: 'MATCH_CREATED'; readonly matchId: string; readonly rulesetVersion: string }
  | { readonly type: 'DEPLOYMENT_STARTED'; readonly durationSeconds: number }
  /** PRIVATE (owner only). */
  | { readonly type: 'UNIT_DEPLOYED'; readonly seat: Seat; readonly unit: Unit }
  /** PRIVATE (owner only). */
  | {
      readonly type: 'DEPLOYED_UNIT_MOVED';
      readonly seat: Seat;
      readonly unitId: string;
      readonly from: Position;
      readonly to: Position;
    }
  /** PRIVATE (owner only). */
  | { readonly type: 'DEPLOYED_UNIT_REMOVED'; readonly seat: Seat; readonly unit: Unit }
  /** PRIVATE (owner only). */
  | { readonly type: 'DEPLOYMENT_CLEARED'; readonly seat: Seat; readonly removed: readonly Unit[] }
  /** PRIVATE (owner only). */
  | {
      readonly type: 'FORMATION_PRESET_APPLIED';
      readonly seat: Seat;
      readonly presetId: string;
      readonly removed: readonly Unit[];
      readonly units: readonly Unit[];
    }
  /** PRIVATE (owner only). */
  | {
      readonly type: 'DEPLOYMENT_AUTO_COMPLETED';
      readonly seat: Seat;
      readonly reason: 'MANUAL' | 'TIMEOUT';
      readonly usedPreset: boolean;
      readonly added: readonly Unit[];
    }
  /** Public: only that the seat is ready. */
  | { readonly type: 'DEPLOYMENT_LOCKED'; readonly seat: Seat }
  /** Public: the deployment deadline passed (says nothing about who was auto-completed). */
  | { readonly type: 'DEPLOYMENT_TIMED_OUT' }
  | { readonly type: 'FORMATIONS_REVEALED'; readonly units: readonly Unit[] }
  | { readonly type: 'BASES_INITIALIZED'; readonly bases: readonly [Position, Position] }
  | { readonly type: 'FIRST_SEAT_SELECTED'; readonly firstSeat: Seat }
  | { readonly type: 'BATTLE_STARTED'; readonly firstSeat: Seat };

export type MatchEvent = GameEvent | DeploymentEvent;

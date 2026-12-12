import type { Seat } from '../../domain/unit';

/**
 * V2 status effects held in `GameStateV2.statuses` (STATUS_EFFECTS_V2). All statuses are PUBLIC.
 *
 * SHIELD is NOT in this list: it stays the numeric `unit.shield` (shared with the V1 unit shape and
 * with the shared damage formula); its gain / expiry live in the same status module (engine/status.ts).
 *
 * Common contract every kind declares in `STATUS_RULES_V2` (engine/status.ts):
 * holder (a unit or a seat), when it takes effect, when it expires, stacking, death cleanup.
 * V2-C.2 implements VALOR only. FOG / FROST (V2-C.3 casting cards) will add their own kinds to
 * this union and rules table — nothing about them is implemented or approved here.
 */
export interface ValorStatusV2 {
  readonly kind: 'VALOR';
  /** Holder: one living unit of `seat` (always the active seat). */
  readonly unitId: string;
  readonly seat: Seat;
  /** Global turn number it was granted on (it never outlives that turn). */
  readonly grantedOnTurn: number;
}

export type StatusV2 = ValorStatusV2;
export type StatusKindV2 = StatusV2['kind'];

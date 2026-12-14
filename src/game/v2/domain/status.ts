import type { Seat } from '../../domain/unit';

/**
 * V2 status effects held in `GameStateV2.statuses` (STATUS_EFFECTS_V2). All statuses are PUBLIC.
 *
 * SHIELD is NOT in this list: it stays the numeric `unit.shield` (shared with the V1 unit shape and
 * with the shared damage formula); its gain / expiry live in the same status module (engine/status.ts).
 *
 * Common contract every kind declares in `STATUS_RULES_V2` (engine/status.ts):
 * holder (a unit or a seat), when it takes effect, when it expires, stacking, death cleanup.
 */
export interface ValorStatusV2 {
  readonly kind: 'VALOR';
  /** Holder: one living unit of `seat` (always the active seat). */
  readonly unitId: string;
  readonly seat: Seat;
  /** Global turn number it was granted on (it never outlives that turn). */
  readonly grantedOnTurn: number;
}

export type DisasterStatusV2 = { readonly seat: Seat; readonly grantedOnTurn: number } & (
  | { readonly kind: 'FOG'; readonly unitId?: never }
  | { readonly kind: 'FROST'; readonly unitId: string }
);
export type StatusV2 = ValorStatusV2 | DisasterStatusV2;
export type StatusKindV2 = StatusV2['kind'];

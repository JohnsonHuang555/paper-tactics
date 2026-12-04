import type { Position } from './position';

export type UnitType = 'KING' | 'INFANTRY' | 'ARCHER' | 'CAVALRY';

export const UNIT_TYPES: readonly UnitType[] = Object.freeze([
  'KING',
  'INFANTRY',
  'ARCHER',
  'CAVALRY',
]);

export type Seat = 0 | 1;

export const SEATS: readonly Seat[] = Object.freeze([0, 1] as const);

export function otherSeat(seat: Seat): Seat {
  return seat === 0 ? 1 : 0;
}

/**
 * A living unit on the board. Dead units are removed from `GameState.units`
 * immediately; there is no "dead" flag. Per-turn move/attack usage is NOT
 * stored here (it lives only in `TurnState`) to avoid two sources of truth.
 */
export interface Unit {
  readonly id: string;
  readonly owner: Seat;
  readonly type: UnitType;
  readonly position: Position;
  readonly hp: number;
  readonly maxHp: number;
  readonly shield: number;
}

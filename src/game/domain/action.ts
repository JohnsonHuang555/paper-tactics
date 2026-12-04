import type { Position } from './position';
import type { Seat } from './unit';

/**
 * Public player actions accepted in Phase 1A. Deliberately minimal:
 * no movement profile, distance, damage, bonus or HP fields exist, and
 * `parseAction` rejects any payload carrying extra keys.
 */
export interface BasicMoveAction {
  readonly type: 'BASIC_MOVE';
  readonly seat: Seat;
  readonly unitId: string;
  readonly destination: Position;
}

export interface BasicAttackAction {
  readonly type: 'BASIC_ATTACK';
  readonly seat: Seat;
  readonly unitId: string;
  readonly targetId: string;
}

export type GameAction = BasicMoveAction | BasicAttackAction;

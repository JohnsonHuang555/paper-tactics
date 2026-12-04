import type { GameResult } from './game-state';
import type { Position } from './position';
import type { Seat, UnitType } from './unit';

/**
 * Event order per action (tested):
 *   BASIC_MOVE:   AP_SPENT → UNIT_MOVED → [GAME_FINISHED]
 *   BASIC_ATTACK: AP_SPENT → UNIT_ATTACKED → DAMAGE_RESOLVED → [UNIT_REMOVED] → [GAME_FINISHED]
 * GAME_FINISHED, when present, is always last.
 */
export interface ApSpentEvent {
  readonly type: 'AP_SPENT';
  readonly seat: Seat;
  readonly amount: number;
  readonly remaining: number;
}

export interface UnitMovedEvent {
  readonly type: 'UNIT_MOVED';
  readonly unitId: string;
  readonly seat: Seat;
  readonly from: Position;
  readonly to: Position;
  /** Cells entered, in order, excluding `from`, ending with `to`. */
  readonly path: readonly Position[];
  /** True when `to` is an enemy Zone-of-Control cell (cavalry only). */
  readonly stoppedByZoneOfControl: boolean;
}

export interface UnitAttackedEvent {
  readonly type: 'UNIT_ATTACKED';
  readonly seat: Seat;
  readonly attackerId: string;
  readonly targetId: string;
}

export interface DamageResolvedEvent {
  readonly type: 'DAMAGE_RESOLVED';
  readonly attackerId: string;
  readonly targetId: string;
  readonly baseDamage: number;
  readonly counterBonus: number;
  readonly cardBonus: number;
  readonly rawDamage: number;
  readonly absorbedDamage: number;
  readonly hpLoss: number;
  readonly remainingHp: number;
  readonly remainingShield: number;
  readonly killed: boolean;
}

export interface UnitRemovedEvent {
  readonly type: 'UNIT_REMOVED';
  readonly unitId: string;
  readonly owner: Seat;
  readonly unitType: UnitType;
  readonly position: Position;
  readonly reason: 'KILLED';
}

export interface GameFinishedEvent {
  readonly type: 'GAME_FINISHED';
  readonly result: GameResult;
}

export type GameEvent =
  | ApSpentEvent
  | UnitMovedEvent
  | UnitAttackedEvent
  | DamageResolvedEvent
  | UnitRemovedEvent
  | GameFinishedEvent;

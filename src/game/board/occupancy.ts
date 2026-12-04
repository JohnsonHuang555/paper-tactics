import type { GameState } from '../domain/game-state';
import type { Position } from '../domain/position';
import type { Unit } from '../domain/unit';
import { isSamePosition } from './coordinates';

/** Board lookups always derive from `state.units` — there is no second board array. */
export function getUnitAt(state: Pick<GameState, 'units'>, p: Position): Unit | undefined {
  return state.units.find((u) => isSamePosition(u.position, p));
}

export function isOccupied(state: Pick<GameState, 'units'>, p: Position): boolean {
  return getUnitAt(state, p) !== undefined;
}

export function getUnitById(state: Pick<GameState, 'units'>, id: string): Unit | undefined {
  return state.units.find((u) => u.id === id);
}

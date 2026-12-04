import type { MovementProfile, Ruleset } from '../config/ruleset';
import { gameError, type GameError } from '../domain/error';
import type { UnitType } from '../domain/unit';

/**
 * Movement modes known to the rules. Players trigger BASIC via BASIC_MOVE;
 * NORMAL / REPOSITION / GALLOP are only authorized by cards (Phase 1B,
 * cards/card-registry.ts). Players never submit a mode or profile directly.
 */
export type MoveMode = 'BASIC' | 'NORMAL' | 'REPOSITION' | 'GALLOP';

export const MOVE_MODES: readonly MoveMode[] = Object.freeze([
  'BASIC',
  'NORMAL',
  'REPOSITION',
  'GALLOP',
]);

export function resolveMovementProfile(
  rules: Ruleset,
  unitType: UnitType,
  mode: MoveMode,
): MovementProfile | GameError {
  const m = rules.units[unitType].movement;
  switch (mode) {
    case 'BASIC':
      return m.basic;
    case 'NORMAL':
      return m.normal;
    case 'REPOSITION':
      return (
        m.reposition ?? gameError('INVALID_MOVE_MODE', `${unitType} has no REPOSITION profile`)
      );
    case 'GALLOP':
      return m.gallop ?? gameError('INVALID_MOVE_MODE', `${unitType} has no GALLOP profile`);
    default: {
      const unreachable: never = mode;
      return gameError('INVALID_MOVE_MODE', `unknown move mode ${String(unreachable)}`);
    }
  }
}

export function isGameError(v: unknown): v is GameError {
  return typeof v === 'object' && v !== null && 'code' in v && 'message' in v;
}

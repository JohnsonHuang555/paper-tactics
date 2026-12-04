import { isInsideBoard, isSamePosition, isWellFormedPosition } from '../board/coordinates';
import { getUnitAt, getUnitById } from '../board/occupancy';
import { getStraightLinePath } from '../board/path';
import type { MovementProfile, Ruleset } from '../config/ruleset';
import { gameError, type GameError } from '../domain/error';
import type { GameState } from '../domain/game-state';
import { comparePositions, type Position } from '../domain/position';
import type { Seat, Unit } from '../domain/unit';
import { isGameError, resolveMovementProfile, type MoveMode } from './movement-profile';
import { getFirstZoneOfControlStop } from './zone-of-control';

export type MovementPathResult =
  | {
      readonly ok: true;
      readonly path: readonly Position[];
      readonly stoppedByZoneOfControl: boolean;
    }
  | { readonly ok: false; readonly error: GameError };

function fail(error: GameError): MovementPathResult {
  return { ok: false, error };
}

function directionAllowed(profile: MovementProfile, dx: number, dy: number): boolean {
  const orthogonal = dx === 0 || dy === 0;
  switch (profile.directions) {
    case 'ORTHOGONAL':
      return orthogonal;
    case 'DIAGONAL':
      return !orthogonal;
    case 'EIGHT':
      return true;
    default: {
      const unreachable: never = profile.directions;
      return unreachable;
    }
  }
}

/** Core geometric/tactical path check for a unit + profile. Ignores turn, AP and ownership. */
export function planMovement(
  state: Pick<GameState, 'units'>,
  rules: Ruleset,
  unit: Unit,
  destination: unknown,
  profile: MovementProfile,
): MovementPathResult {
  if (!isWellFormedPosition(destination) || !isInsideBoard(destination, rules.board)) {
    return fail(gameError('INVALID_POSITION', 'destination is not a cell on the board'));
  }
  if (isSamePosition(destination, unit.position)) {
    return fail(gameError('ILLEGAL_DESTINATION', 'a unit cannot move to its own cell'));
  }
  const path = getStraightLinePath(unit.position, destination);
  if (path === null) {
    return fail(gameError('ILLEGAL_DESTINATION', 'destination is not on a straight line'));
  }
  const dx = destination.x - unit.position.x;
  const dy = destination.y - unit.position.y;
  if (!directionAllowed(profile, dx, dy)) {
    return fail(gameError('ILLEGAL_DESTINATION', `${profile.id} cannot move in that direction`));
  }
  const maxDistance = profile.pathMode === 'STEP' ? 1 : profile.maxDistance;
  if (path.length > maxDistance) {
    return fail(gameError('ILLEGAL_DESTINATION', `${profile.id} moves at most ${maxDistance}`));
  }
  const zocStop = profile.zoneOfControlApplies
    ? getFirstZoneOfControlStop(state, rules, path, unit.owner)
    : -1;
  for (let i = 0; i < path.length; i += 1) {
    const cell = path[i] as Position;
    const last = i === path.length - 1;
    if (getUnitAt(state, cell) !== undefined) {
      return fail(
        last
          ? gameError('DESTINATION_OCCUPIED', 'destination is occupied')
          : gameError('PATH_BLOCKED', 'a unit blocks the path'),
      );
    }
    if (!last && i === zocStop) {
      return fail(gameError('ZOC_VIOLATION', 'movement must stop at the first enemy ZoC cell'));
    }
  }
  return { ok: true, path, stoppedByZoneOfControl: zocStop === path.length - 1 };
}

/** Engine-computed path for `unitId` moving to `destination` with the given (internal) mode. */
export function getMovementPath(
  state: Pick<GameState, 'units'>,
  rules: Ruleset,
  unitId: string,
  destination: Position,
  mode: MoveMode = 'BASIC',
): MovementPathResult {
  const unit = getUnitById(state, unitId);
  if (unit === undefined) return fail(gameError('UNIT_NOT_FOUND', `no unit ${unitId}`));
  const profile = resolveMovementProfile(rules, unit.type, mode);
  if (isGameError(profile)) return fail(profile);
  return planMovement(state, rules, unit, destination, profile);
}

/**
 * Verify a caller-supplied path (e.g. from a replay or UI preview) equals the
 * engine path. The engine never trusts a supplied path for execution.
 */
export function validateMovementPath(
  state: Pick<GameState, 'units'>,
  rules: Ruleset,
  unitId: string,
  path: readonly Position[],
  mode: MoveMode = 'BASIC',
): MovementPathResult {
  const last = path[path.length - 1];
  if (last === undefined) return fail(gameError('ILLEGAL_DESTINATION', 'empty path'));
  const expected = getMovementPath(state, rules, unitId, last, mode);
  if (!expected.ok) return expected;
  const same =
    expected.path.length === path.length &&
    expected.path.every((p, i) => isSamePosition(p, path[i] as Position));
  return same ? expected : fail(gameError('ILLEGAL_DESTINATION', 'path does not match the rules'));
}

/**
 * Geometric / tactical destinations: board rules only (occupancy, path, ZoC).
 * Does NOT consider turn, AP, ownership or moves already used — see
 * `getExecutableMoves`. Sorted by (y, x), unique, start excluded.
 */
export function getLegalMoves(
  state: Pick<GameState, 'units'>,
  rules: Ruleset,
  unitId: string,
  mode: MoveMode = 'BASIC',
): Position[] {
  const unit = getUnitById(state, unitId);
  if (unit === undefined) return [];
  const profile = resolveMovementProfile(rules, unit.type, mode);
  if (isGameError(profile)) return [];
  const out: Position[] = [];
  for (let y = 0; y < rules.board.height; y += 1) {
    for (let x = 0; x < rules.board.width; x += 1) {
      if (planMovement(state, rules, unit, { x, y }, profile).ok) out.push({ x, y });
    }
  }
  return out.sort(comparePositions);
}

/**
 * Destinations the given seat could submit as BASIC_MOVE right now
 * (phase, turn, ownership, AP and per-unit move limit included).
 */
export function getExecutableMoves(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  unitId: string,
): Position[] {
  const unit = getUnitById(state, unitId);
  if (
    unit === undefined ||
    state.phase !== 'BATTLE' ||
    state.result !== null ||
    state.turn.phase !== 'ACTION' ||
    state.turn.activeSeat !== seat ||
    unit.owner !== seat ||
    state.turn.actionPoints < rules.turn.basicMoveCost ||
    state.turn.movedUnitIds.includes(unitId)
  ) {
    return [];
  }
  return getLegalMoves(state, rules, unitId, 'BASIC');
}

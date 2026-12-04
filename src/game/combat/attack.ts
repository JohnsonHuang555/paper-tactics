import { isInsideBoard } from '../board/coordinates';
import { chebyshevDistance, manhattanDistance } from '../board/distance';
import { getUnitById } from '../board/occupancy';
import type { AttackProfile, Ruleset } from '../config/ruleset';
import type { GameState } from '../domain/game-state';
import { comparePositions, type Position } from '../domain/position';
import type { Seat, Unit, UnitType } from '../domain/unit';

/** Attack geometry is independent of movement (archers move diagonally but shoot any direction). */
export function getAttackProfile(rules: Ruleset, unitType: UnitType): AttackProfile {
  return rules.units[unitType].attack;
}

export function isTargetInAttackRange(
  profile: AttackProfile,
  from: Position,
  to: Position,
): boolean {
  const d =
    profile.metric === 'CHEBYSHEV' ? chebyshevDistance(from, to) : manhattanDistance(from, to);
  return d >= profile.minDistance && d <= profile.maxDistance;
}

/**
 * Threatened cells: the unit's geometric attack range, empty cells included,
 * own cell excluded. Ranged attacks ignore blockers (no line of sight in MVP).
 */
export function getThreatenedCells(
  state: Pick<GameState, 'units'>,
  rules: Ruleset,
  unitId: string,
): Position[] {
  const unit = getUnitById(state, unitId);
  if (unit === undefined) return [];
  const profile = getAttackProfile(rules, unit.type);
  const out: Position[] = [];
  for (let y = 0; y < rules.board.height; y += 1) {
    for (let x = 0; x < rules.board.width; x += 1) {
      const p = { x, y };
      if (isInsideBoard(p, rules.board) && isTargetInAttackRange(profile, unit.position, p))
        out.push(p);
    }
  }
  return out.sort(comparePositions);
}

/** Attack targets: enemy units currently inside the threatened cells. Ignores turn/AP. */
export function getLegalAttackTargets(
  state: Pick<GameState, 'units'>,
  rules: Ruleset,
  unitId: string,
): Unit[] {
  const unit = getUnitById(state, unitId);
  if (unit === undefined) return [];
  const profile = getAttackProfile(rules, unit.type);
  return state.units
    .filter(
      (t) => t.owner !== unit.owner && isTargetInAttackRange(profile, unit.position, t.position),
    )
    .sort((a, b) => comparePositions(a.position, b.position));
}

/** Targets the seat could submit as BASIC_ATTACK right now (phase, turn, ownership, AP, attack limit). */
export function getExecutableAttackTargets(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  unitId: string,
): Unit[] {
  const unit = getUnitById(state, unitId);
  if (
    unit === undefined ||
    state.phase !== 'BATTLE' ||
    state.result !== null ||
    state.turn.phase !== 'ACTION' ||
    state.turn.activeSeat !== seat ||
    unit.owner !== seat ||
    state.turn.actionPoints < rules.turn.basicAttackCost ||
    state.turn.attackedUnitIds.includes(unitId)
  ) {
    return [];
  }
  return getLegalAttackTargets(state, rules, unitId);
}

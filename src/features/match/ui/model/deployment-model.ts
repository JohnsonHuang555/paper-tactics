/**
 * Secret deployment (Phase 3B §7) from the OWN DeploymentView and the legal action list only.
 * Which cells, types and presets are allowed is decided by the engine (legal actions).
 */
import type { MatchAction } from '../../../../game/domain/action';
import type { Position } from '../../../../game/domain/position';
import type { UnitType } from '../../../../game/domain/unit';

export const DEPLOY_ORDER: readonly UnitType[] = ['KING', 'INFANTRY', 'ARCHER', 'CAVALRY'];

export function placeCells(legal: readonly MatchAction[], unitType: UnitType): Position[] {
  return legal.flatMap((a) =>
    a.type === 'PLACE_UNIT' && a.unitType === unitType ? [a.position] : [],
  );
}

export function moveCells(legal: readonly MatchAction[], unitId: string): Position[] {
  return legal.flatMap((a) =>
    a.type === 'MOVE_DEPLOYED_UNIT' && a.unitId === unitId ? [a.position] : [],
  );
}

export const canPlaceType = (legal: readonly MatchAction[], t: UnitType): boolean =>
  legal.some((a) => a.type === 'PLACE_UNIT' && a.unitType === t);

export function presets(legal: readonly MatchAction[]): string[] {
  return legal.flatMap((a) => (a.type === 'APPLY_FORMATION_PRESET' ? [a.presetId] : []));
}

export const has = (legal: readonly MatchAction[], type: MatchAction['type']): boolean =>
  legal.some((a) => a.type === type);

/**
 * The action for a drop / click on `cell` while a palette type or a placed unit is held.
 * Returns null when the engine lists no such action (an illegal drop consumes nothing).
 */
export function deployActionAt(
  legal: readonly MatchAction[],
  held:
    | { readonly kind: 'TYPE'; readonly unitType: UnitType }
    | { readonly kind: 'UNIT'; readonly unitId: string },
  cell: Position,
): MatchAction | null {
  return (
    legal.find((a) =>
      held.kind === 'TYPE'
        ? a.type === 'PLACE_UNIT' &&
          a.unitType === held.unitType &&
          a.position.x === cell.x &&
          a.position.y === cell.y
        : a.type === 'MOVE_DEPLOYED_UNIT' &&
          a.unitId === held.unitId &&
          a.position.x === cell.x &&
          a.position.y === cell.y,
    ) ?? null
  );
}

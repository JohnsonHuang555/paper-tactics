/**
 * Basic unit interaction (Phase 3B §9): everything comes from the legal action list.
 * Click an own unit → its legal BASIC_MOVE destinations and BASIC_ATTACK targets → one more
 * click submits. Units, statuses and AP come from the PlayerView; nothing is recomputed.
 */
import type {
  BasicAttackAction,
  BasicMoveAction,
  MatchAction,
} from '../../../../game/domain/action';
import type { Position } from '../../../../game/domain/position';
import type { BattleView, ViewUnit } from '../../../../game/view/player-view';

export interface UnitOptions {
  readonly moves: readonly BasicMoveAction[];
  readonly attacks: readonly BasicAttackAction[];
}

export function unitOptions(legal: readonly MatchAction[], unitId: string): UnitOptions {
  return {
    moves: legal.filter(
      (a): a is BasicMoveAction => a.type === 'BASIC_MOVE' && a.unitId === unitId,
    ),
    attacks: legal.filter(
      (a): a is BasicAttackAction => a.type === 'BASIC_ATTACK' && a.unitId === unitId,
    ),
  };
}

/** Own units that have at least one legal basic action right now. */
export function actionableUnits(legal: readonly MatchAction[]): Set<string> {
  const s = new Set<string>();
  for (const a of legal) if (a.type === 'BASIC_MOVE' || a.type === 'BASIC_ATTACK') s.add(a.unitId);
  return s;
}

export function moveTo(o: UnitOptions, p: Position): BasicMoveAction | null {
  return o.moves.find((a) => a.destination.x === p.x && a.destination.y === p.y) ?? null;
}

export function attackOn(o: UnitOptions, targetId: string): BasicAttackAction | null {
  return o.attacks.find((a) => a.targetId === targetId) ?? null;
}

export interface UnitStatus {
  readonly moved: boolean;
  readonly attacked: boolean;
}

export function unitStatus(view: BattleView, u: ViewUnit): UnitStatus {
  const own = u.owner === view.turn.activeSeat;
  return {
    moved: own && view.turn.movedUnitIds.includes(u.id),
    attacked: own && view.turn.attackedUnitIds.includes(u.id),
  };
}

export const unitAt = (view: { units: readonly ViewUnit[] }, p: Position): ViewUnit | null =>
  view.units.find((u) => u.position.x === p.x && u.position.y === p.y) ?? null;

/**
 * A unit that is not actionable only because AP is spent (it has not moved or attacked):
 * shown as "AP 不足". Derived from the view and the legal list only.
 */
export function apBlocked(view: BattleView, u: ViewUnit, legal: readonly MatchAction[]): boolean {
  if (u.owner !== view.turn.activeSeat || view.turn.actionPoints > 0) return false;
  const st = unitStatus(view, u);
  return !st.moved && !st.attacked && !actionableUnits(legal).has(u.id);
}

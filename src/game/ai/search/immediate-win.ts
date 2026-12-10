import { loneKingRule } from '../../engine/lone-king';
import { isSamePosition } from '../../board/coordinates';
import type { GameAction } from '../../domain/action';
import type { Position } from '../../domain/position';
import { otherSeat } from '../../domain/unit';
import type { BattleEnv } from '../strategies/battle-context';
import { sandboxApply } from './search-sandbox';
import type { SearchWork } from './search-work';

const NO_IDS: ReadonlySet<string> = new Set();

/**
 * GUARANTEED immediate-win detection (Phase 1D.1a F04, AI_SEARCH_SPEC.md §3.1).
 *
 * A formal win this decision can only be (victory-resolver): the enemy king
 * reaches 0 HP — which needs an attack whose target is the enemy king — or one
 * of our units stands on the enemy's FIXED base — which needs a move whose
 * destination is that base. Every attack in every action shape names its
 * target in a `targetId` field and every move its cell in a `destination`
 * field (BASIC_*, all ten card param shapes, multi-step `moves` / `attacks`).
 * So the pre-filter "names the enemy king as a target or the enemy base as a
 * destination" is a SOUND over-approximation: no winning action is skipped.
 * Every pre-filtered candidate is then confirmed by the FORMAL resolver in the
 * observation sandbox (never by HP arithmetic, distance or card names); the
 * engine stops at the first winning atomic step (early victory).
 *
 * Phase 1D.3b: under the EXPERIMENTAL lone-king rule ARMY_ELIMINATED, killing
 * the enemy's last non-king unit also wins at once, so every enemy unit id is
 * added to the target set (a sound over-approximation again); under
 * v1.2-baseline the set is the king only (unchanged).
 *
 * All ROOT candidates are checked: this runs outside the heuristic budget
 * and is bounded by the root legal list (counted in `work`). The first
 * winning action in legal order is returned.
 */
export function couldWinImmediately(
  action: GameAction,
  enemyKingId: string | undefined,
  enemyBase: Position,
  /** Phase 1D.3b: further target ids whose attack may win (ARMY_ELIMINATED). */
  extraTargetIds: ReadonlySet<string> = NO_IDS,
): boolean {
  let hit = false;
  const walk = (v: unknown): void => {
    if (hit) return;
    if (Array.isArray(v)) {
      for (const x of v) walk(x);
      return;
    }
    if (v === null || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (
        k === 'targetId' &&
        ((enemyKingId !== undefined && x === enemyKingId) ||
          (typeof x === 'string' && extraTargetIds.has(x)))
      )
        hit = true;
      else if (k === 'destination' && x !== null && typeof x === 'object') {
        if (isSamePosition(x as Position, enemyBase)) hit = true;
      } else walk(x);
      if (hit) return;
    }
  };
  walk(action);
  return hit;
}

export function findImmediateWinningAction(
  env: BattleEnv,
  candidates: readonly GameAction[],
  work: SearchWork,
): GameAction | null {
  const op = otherSeat(env.seat);
  const king = env.root.units.find((u) => u.owner === op && u.type === 'KING')?.id;
  const base = env.root.bases[op];
  const armyRule =
    loneKingRule(env.rules)?.mode === 'ARMY_ELIMINATED' && env.root.loneKing?.exempt[op] === false;
  const extra: ReadonlySet<string> = armyRule
    ? new Set(env.root.units.filter((u) => u.owner === op && u.type !== 'KING').map((u) => u.id))
    : NO_IDS;
  for (const a of candidates) {
    work.winChecks += 1;
    if (!couldWinImmediately(a, king, base, extra)) continue;
    work.winResolves += 1;
    const step = sandboxApply(env.root, env.rules, a);
    if (step.kind !== 'NEXT') continue;
    const r = step.state.result;
    if (r !== null && r.kind === 'WIN' && r.winner === env.seat) return a;
  }
  return null;
}

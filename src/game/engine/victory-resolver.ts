import { isSamePosition } from '../board/coordinates';
import type { GameResult, GameState } from '../domain/game-state';
import { otherSeat, type Seat } from '../domain/unit';

/**
 * Checked after EVERY atomic action (basic or card step). Only KING_KILLED and
 * BASE_CAPTURED come from here; SURRENDER / AFK / DRAW_* come from the turn
 * manager (turn/turn-manager.ts). The acting seat is checked first, so the side that just acted
 * wins if (impossibly) both conditions held.
 *   KING_KILLED   — the opponent has no living king.
 *   BASE_CAPTURED — a unit of the seat stands on the opponent's FIXED base.
 *                   Units can only get there by a legal move ending there
 *                   (passing through is not standing on it).
 */
export function resolveVictory(
  state: Pick<GameState, 'units' | 'bases'>,
  actingSeat: Seat,
): GameResult | null {
  for (const seat of [actingSeat, otherSeat(actingSeat)] as const) {
    const enemy = otherSeat(seat);
    if (!state.units.some((u) => u.owner === enemy && u.type === 'KING')) {
      return Object.freeze({ kind: 'WIN', winner: seat, reason: 'KING_KILLED' });
    }
    const base = state.bases[enemy];
    if (state.units.some((u) => u.owner === seat && isSamePosition(u.position, base))) {
      return Object.freeze({ kind: 'WIN', winner: seat, reason: 'BASE_CAPTURED' });
    }
  }
  return null;
}

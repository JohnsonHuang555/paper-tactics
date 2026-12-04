import type { CardId } from '../../src/game/config/ruleset';
import type { CardMode } from '../../src/game/domain/card';
import type { Seat } from '../../src/game/domain/unit';
import { V1_2_BASELINE } from '../../src/game/config/v1.2-baseline';
import type { GameState } from '../../src/game/domain/game-state';
import type { Position } from '../../src/game/domain/position';
import { createBattleState, type UnitSpec } from '../../src/game/testing/fixtures';

export const RULES = V1_2_BASELINE;

export function must<T>(v: T | null | undefined, msg = 'unexpected null'): T {
  if (v === null || v === undefined) throw new Error(msg);
  return v;
}

export const P = (x: number, y: number): Position => ({ x, y });
export const keyOf = (p: Position): string => `${p.x},${p.y}`;
export const keys = (ps: readonly Position[]): string[] => ps.map(keyOf);

/** Two kings far apart at their default bases unless overridden. */
export const KING0: UnitSpec = { id: 'K0', owner: 0, type: 'KING', x: 0, y: 0 };
export const KING1: UnitSpec = { id: 'K1', owner: 1, type: 'KING', x: 6, y: 6 };

export function battle(
  units: readonly UnitSpec[],
  extra: Parameters<typeof createBattleState>[0] extends infer S ? Partial<S> : never = {},
): GameState {
  const hasK0 = units.some((u) => u.owner === 0 && u.type === 'KING');
  const hasK1 = units.some((u) => u.owner === 1 && u.type === 'KING');
  return createBattleState({
    bases: [P(0, 0), P(6, 6)],
    ...extra,
    units: [...(hasK0 ? [] : [KING0]), ...(hasK1 ? [] : [KING1]), ...units],
  });
}

/** Snapshot helper: JSON round-trip for deep equality / mutation checks. */
export const snapshot = (v: unknown): string => JSON.stringify(v);

/** Id of the first card of `def` in `seat`'s hand (throws if absent). */
export function cardId(state: GameState, seat: Seat, def: CardId): string {
  return must(
    state.players[seat].hand.find((c) => c.definitionId === def),
    `seat ${seat} has no ${def} in hand`,
  ).id;
}

export function playCard(
  state: GameState,
  seat: Seat,
  def: CardId,
  mode: CardMode,
  params: unknown,
): { type: 'PLAY_CARD'; seat: Seat; cardInstanceId: string; mode: CardMode; params: unknown } {
  return { type: 'PLAY_CARD', seat, cardInstanceId: cardId(state, seat, def), mode, params };
}

/** Battle state where seat 0 holds the given hand (by definition). */
export function cardBattle(
  units: readonly UnitSpec[],
  hand0: readonly CardId[],
  extra: Parameters<typeof battle>[1] = {},
): GameState {
  return battle(units, { hands: [hand0, []], ...extra });
}

/** Event types in order. */
export const types = (events: readonly { type: string }[]): string[] => events.map((e) => e.type);

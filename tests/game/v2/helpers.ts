import type { Position } from '../../../src/game/domain/position';
import type { Seat, Unit, UnitType } from '../../../src/game/domain/unit';
import type { CardIdV2 } from '../../../src/game/v2/config/card-ids';
import { V2_CORE_TEST } from '../../../src/game/v2/config/decks';
import { V2_0 } from '../../../src/game/v2/config/v2.0';
import type { PlayCardV2 } from '../../../src/game/v2/domain/action';
import type { CardInstanceV2, GameStateV2, PlayerStateV2 } from '../../../src/game/v2/domain/state';
import {
  applyActionV2,
  createBattleV2,
  type BattleSetupV2,
  type ResultV2,
} from '../../../src/game/v2/engine/apply';

export const R = V2_0;

export const unit = (
  id: string,
  owner: Seat,
  type: UnitType,
  x: number,
  y: number,
  hp?: number,
): Unit => ({
  id,
  owner,
  type,
  position: { x, y },
  hp: hp ?? R.units[type].hp,
  maxHp: R.units[type].hp,
  shield: 0,
});

/** A legal deployment: kings on their bases, a mixed army per seat. */
export function standardSetup(seed = 12345, firstSeat: Seat = 0): BattleSetupV2 {
  return {
    matchId: 'm-v2',
    seed,
    firstSeat,
    bases: [
      { x: 3, y: 0 },
      { x: 3, y: 6 },
    ],
    units: [
      unit('K0', 0, 'KING', 3, 0),
      unit('I0', 0, 'INFANTRY', 3, 1),
      unit('A0', 0, 'ARCHER', 1, 0),
      unit('C0', 0, 'CAVALRY', 5, 1),
      unit('K1', 1, 'KING', 3, 6),
      unit('I1', 1, 'INFANTRY', 3, 5),
      unit('A1', 1, 'ARCHER', 1, 6),
      unit('C1', 1, 'CAVALRY', 5, 5),
    ],
  };
}

export function battle(setup: BattleSetupV2 = standardSetup()): GameStateV2 {
  const r = createBattleV2(R, setup, { deck: V2_CORE_TEST });
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
}

export function must<T>(v: T | undefined | null): T {
  if (v === undefined || v === null) throw new Error('expected a value');
  return v;
}

export const thaw = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const setPlayer = (s: GameStateV2, seat: Seat, p: PlayerStateV2): GameStateV2 => ({
  ...s,
  players: seat === 0 ? [p, s.players[1]] : [s.players[0], p],
});

/** Replace the board (positions / HP free; the engine validates on commit). */
export const withUnits = (s: GameStateV2, units: Unit[]): GameStateV2 => ({ ...s, units });

/**
 * Rearrange a seat's 30 cards: `hand` kinds (first free instance of each), then `deckTop`
 * kinds on top of the deck, the rest below; `discard` kinds go to the discard pile.
 */
export function arrange(
  s: GameStateV2,
  seat: Seat,
  opts: { hand?: CardIdV2[]; deckTop?: CardIdV2[]; discard?: CardIdV2[]; deckOnly?: CardIdV2[] },
): GameStateV2 {
  const p = s.players[seat];
  const pool: CardInstanceV2[] = [...p.hand, ...p.deck, ...p.discardPile];
  const take = (kind: CardIdV2): CardInstanceV2 => {
    const i = pool.findIndex((c) => c.definitionId === kind);
    if (i < 0) throw new Error(`no ${kind} left`);
    return pool.splice(i, 1)[0] as CardInstanceV2;
  };
  const hand = (opts.hand ?? []).map(take);
  const top = (opts.deckTop ?? []).map(take);
  const discard = (opts.discard ?? []).map(take);
  const deck = opts.deckOnly !== undefined ? opts.deckOnly.map(take) : [...top, ...pool];
  const rest = opts.deckOnly !== undefined ? pool : [];
  return setPlayer(s, seat, { ...p, hand, deck, discardPile: [...discard, ...rest] });
}

export function withAP(s: GameStateV2, seat: Seat, ap: number, own = ap): GameStateV2 {
  const p = s.players[seat];
  return setPlayer(s, seat, { ...p, ownTurnNumber: own, maxAP: Math.min(own, 10), currentAP: ap });
}

export const handCard = (s: GameStateV2, seat: Seat, kind: CardIdV2): CardInstanceV2 => {
  const c = s.players[seat].hand.find((x) => x.definitionId === kind);
  if (c === undefined) throw new Error(`no ${kind} in hand`);
  return c;
};

export const play = (s: GameStateV2, seat: Seat, kind: CardIdV2, params: unknown): PlayCardV2 =>
  ({ type: 'PLAY_CARD', seat, cardInstanceId: handCard(s, seat, kind).id, params }) as PlayCardV2;

export function apply(s: GameStateV2, input: unknown): GameStateV2 {
  const r = applyActionV2(s, R, input);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.state;
}

export function reject(s: GameStateV2, input: unknown): string {
  const before = JSON.stringify(s);
  const r: ResultV2 = applyActionV2(s, R, input);
  if (r.ok) throw new Error('expected a rejection');
  if (JSON.stringify(s) !== before) throw new Error('state mutated by a rejection');
  return r.error.code;
}

export const at = (s: GameStateV2, id: string): Position | undefined =>
  s.units.find((u) => u.id === id)?.position;
export const hpOf = (s: GameStateV2, id: string): number | undefined =>
  s.units.find((u) => u.id === id)?.hp;
export const endTurn = (s: GameStateV2) => apply(s, { type: 'END_TURN', seat: s.turn.activeSeat });

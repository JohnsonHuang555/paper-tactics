/**
 * TEST-ONLY helpers. Not exported from `src/game/index.ts`.
 *
 * Tests construct BATTLE states directly (deployment arrives in Phase 1C).
 * `nextOwnTurnForTesting` simulates "the opponent passed" by resetting the
 * per-turn record; it is NOT a game rule and must never be exposed to
 * players (the real lifecycle is END_TURN / TIMEOUT in turn/turn-manager.ts).
 */
import { deepFreeze, type Ruleset } from '../config/ruleset';
import { V1_2_BASELINE } from '../config/v1.2-baseline';
import { cardInstanceId, deckDefinitions, generateCardIds } from '../cards/deck-manager';
import type { CardId } from '../config/ruleset';
import type { CardInstance, PlayerState } from '../domain/card';
import type { GameState, LoneKingState, TurnState } from '../domain/game-state';
import { initialLoneKingState } from '../engine/lone-king';
import type { Position } from '../domain/position';
import { otherSeat, type Seat, type Unit, type UnitType } from '../domain/unit';
import {
  ENGINE_RANDOM_VERSION,
  deriveSeatCardIdRngState,
  deriveSeatRngState,
} from '../random/prng';
import { validateGameState } from '../engine/state-validation';

export interface UnitSpec {
  readonly id: string;
  readonly owner: Seat;
  readonly type: UnitType;
  readonly x: number;
  readonly y: number;
  readonly hp?: number;
  readonly shield?: number;
}

export interface BattleSpec {
  readonly units: readonly UnitSpec[];
  readonly bases?: readonly [Position, Position];
  readonly activeSeat?: Seat;
  readonly turnNumber?: number;
  readonly actionPoints?: number;
  readonly movedUnitIds?: readonly string[];
  readonly attackedUnitIds?: readonly string[];
  readonly turnPhase?: 'ACTION' | 'DISCARD';
  readonly tacticalConversionUsed?: boolean;
  readonly hadPlayerActionThisTurn?: boolean;
  readonly hadProgressThisTurn?: boolean;
  readonly noProgressTurnCount?: number;
  /** Hand per seat, by card definition (taken from that seat's canonical deck). Default: 4 cards. */
  readonly hands?: readonly [readonly CardId[], readonly CardId[]];
  /** Cards (by definition) moved from the deck to the discard pile, per seat. */
  readonly discards?: readonly [readonly CardId[], readonly CardId[]];
  /** Keep only the first N deck cards; the rest go to the discard pile (deck-exhaustion tests). */
  readonly deckSizes?: readonly [number, number];
  readonly afk?: readonly [number, number];
  readonly seed?: number;
  /** Use the real opaque card-id generator instead of readable s{seat}-NN ids. */
  readonly opaqueIds?: boolean;
  readonly rules?: Ruleset;
  readonly validate?: boolean;
  /**
   * Phase 1D.3b: experimental lone-king state. Default under a lone-king ruleset: exempt =
   * seats without non-king units, no countdown; never set under v1.2-baseline.
   */
  readonly loneKing?: LoneKingState;
}

/**
 * Canonical, UNSHUFFLED deck of a seat, then `hand` / `discard` definitions are
 * pulled out of it (first matching card each time). Deterministic and easy to
 * reason about in tests. Ids are `s{seat}-01..30` in ruleset order (readable,
 * TEST-ONLY: they encode the definition) unless `opaqueIds` is set, in which
 * case the real opaque id generator is used (privacy tests).
 */
export function makePlayer(
  rules: Ruleset,
  seat: Seat,
  hand: readonly CardId[] | undefined,
  discard: readonly CardId[] = [],
  deckSize?: number,
  afk = 0,
  seed = 12345,
  opaqueIds = false,
): PlayerState {
  const defs = deckDefinitions(rules);
  const ids = opaqueIds
    ? generateCardIds(seat, defs.length, deriveSeatCardIdRngState(seed, seat)).ids
    : defs.map((_, i) => cardInstanceId(seat, i));
  let deck: CardInstance[] = defs.map((definitionId, i) => ({
    id: ids[i] ?? cardInstanceId(seat, i),
    definitionId,
  }));
  const take = (def: CardId): CardInstance => {
    const idx = deck.findIndex((c) => c.definitionId === def);
    if (idx < 0) throw new Error(`fixture: seat ${seat} has no ${def} left`);
    const card = deck[idx] as CardInstance;
    deck = deck.filter((_, i) => i !== idx);
    return card;
  };
  const handCards = hand === undefined ? deck.splice(0, rules.turn.initialHand) : hand.map(take);
  const discardPile = discard.map(take);
  if (deckSize !== undefined) discardPile.push(...deck.splice(deckSize));
  return {
    deck,
    hand: handCards,
    discardPile,
    consecutiveAfkTimeouts: afk,
    rngState: deriveSeatRngState(seed, seat),
  };
}

export function makeUnit(spec: UnitSpec, rules: Ruleset = V1_2_BASELINE): Unit {
  const maxHp = rules.units[spec.type].hp;
  return {
    id: spec.id,
    owner: spec.owner,
    type: spec.type,
    position: { x: spec.x, y: spec.y },
    hp: spec.hp ?? maxHp,
    maxHp,
    shield: spec.shield ?? 0,
  };
}

/** Bases default to each seat's king position. Throws if the result violates invariants (unless validate:false). */
export function createBattleState(spec: BattleSpec): GameState {
  const rules = spec.rules ?? V1_2_BASELINE;
  const units = spec.units.map((u) => makeUnit(u, rules));
  const kingPos = (seat: Seat): Position => {
    const k = spec.units.find((u) => u.owner === seat && u.type === 'KING');
    return k ? { x: k.x, y: k.y } : { x: 3, y: rules.deployment.kingRow[seat] };
  };
  const activeSeat = spec.activeSeat ?? 0;
  const turnNumber = spec.turnNumber ?? 2;
  const turn: TurnState = {
    activeSeat,
    turnNumber,
    actionPoints:
      spec.actionPoints ??
      (turnNumber === 1 ? rules.turn.firstTurnActionPoints : rules.turn.actionPoints),
    movedUnitIds: [...(spec.movedUnitIds ?? [])].sort(),
    attackedUnitIds: [...(spec.attackedUnitIds ?? [])].sort(),
    phase: spec.turnPhase ?? 'ACTION',
    hadProgressThisTurn: spec.hadProgressThisTurn ?? false,
    tacticalConversionUsed: spec.tacticalConversionUsed ?? false,
    hadPlayerActionThisTurn: spec.hadPlayerActionThisTurn ?? spec.turnPhase === 'DISCARD',
  };
  const firstSeat = turnNumber % 2 === 1 ? activeSeat : otherSeat(activeSeat);
  const players: GameState['players'] = [
    makePlayer(
      rules,
      0,
      spec.hands?.[0],
      spec.discards?.[0],
      spec.deckSizes?.[0],
      spec.afk?.[0],
      spec.seed,
      spec.opaqueIds,
    ),
    makePlayer(
      rules,
      1,
      spec.hands?.[1],
      spec.discards?.[1],
      spec.deckSizes?.[1],
      spec.afk?.[1],
      spec.seed,
      spec.opaqueIds,
    ),
  ];
  const state: GameState = {
    matchId: 'test-match',
    rulesetVersion: rules.version,
    engineRandomVersion: ENGINE_RANDOM_VERSION,
    stateVersion: 0,
    phase: 'BATTLE',
    turn,
    units,
    bases: spec.bases ?? [kingPos(0), kingPos(1)],
    firstSeat,
    players,
    noProgressTurnCount: spec.noProgressTurnCount ?? 0,
    result: null,
  };
  const loneKing = spec.loneKing ?? initialLoneKingState(rules, units);
  if (loneKing !== undefined) (state as { loneKing?: LoneKingState }).loneKing = loneKing;
  if (spec.validate !== false) {
    const issues = validateGameState(state, rules);
    if (issues.length > 0) throw new Error(`invalid fixture: ${issues.join('; ')}`);
  }
  return deepFreeze(state);
}

/** TEST-ONLY: same seat acts again after an assumed passive opponent turn. */
export function nextOwnTurnForTesting(state: GameState, rules: Ruleset = V1_2_BASELINE): GameState {
  return deepFreeze({
    ...state,
    turn: {
      ...state.turn,
      turnNumber: state.turn.turnNumber + 2,
      actionPoints: rules.turn.actionPoints,
      movedUnitIds: [],
      attackedUnitIds: [],
      hadProgressThisTurn: false,
      tacticalConversionUsed: false,
      hadPlayerActionThisTurn: false,
    },
  });
}

import type { CardId, Ruleset } from '../config/ruleset';
import type { CardInstance } from '../domain/card';
import type { GameResult, LoneKingState, TurnPhase } from '../domain/game-state';
import { getMatchStateVersion, type MatchState } from '../domain/match';
import type { Position } from '../domain/position';
import type { Seat, Unit, UnitType } from '../domain/unit';
import { normalizeViewer, type ViewerSeat } from './event-projection';

/**
 * Player-facing state projection (Phase 1C).
 *
 * ALLOWLIST: every view is built field by field from the authoritative
 * MatchState; nothing is spread, so a field added to the internal state later
 * is NOT exposed until it is added here. The output shares no objects with
 * the input and the input is never modified. Deterministic.
 *
 * Never contains: the seed, any RNG state, deck order (own or opponent's),
 * the opponent's hand contents or card instance ids, the opponent's secret
 * formation (DEPLOYMENT), unit-id counters, edit revisions of the opponent,
 * or the authoritative stateVersion while deployment is secret.
 *
 * `viewer` must be decided by the trusted server from the authenticated
 * participant (never by the client). Anything that is not exactly 0 or 1 is
 * treated as a SPECTATOR (public information only).
 */
export interface ViewUnit {
  readonly id: string;
  readonly owner: Seat;
  readonly type: UnitType;
  readonly position: Position;
  readonly hp: number;
  readonly maxHp: number;
  readonly shield: number;
}

export interface UnitCounts {
  readonly KING: number;
  readonly INFANTRY: number;
  readonly ARCHER: number;
  readonly CAVALRY: number;
}

export interface OwnDeploymentView {
  readonly seat: Seat;
  readonly units: readonly ViewUnit[];
  readonly counts: UnitCounts;
  readonly unitCount: number;
  readonly budget: number;
  readonly usedBudget: number;
  readonly remainingBudget: number;
  readonly kingPosition: Position | null;
  /** The king's current cell: it becomes the permanent base only at reveal. */
  readonly candidateBase: Position | null;
  readonly locked: boolean;
  /** Own successful edits (for client sync; the opponent never sees it). */
  readonly revision: number;
}

export interface DeploymentView {
  readonly phase: 'DEPLOYMENT';
  readonly viewer: ViewerSeat;
  readonly matchId: string;
  readonly rulesetVersion: string;
  readonly durationSeconds: number;
  /** Public: whether each seat has confirmed (nothing else about the opponent). */
  readonly locked: readonly [boolean, boolean];
  /** null for spectators. */
  readonly own: OwnDeploymentView | null;
}

export interface RevealView {
  readonly phase: 'REVEAL';
  readonly viewer: ViewerSeat;
  readonly matchId: string;
  readonly rulesetVersion: string;
  /** Public version counted from the reveal (0 here); see PLAYER_STATE_PROJECTION.md §5. */
  readonly publicVersion: number;
  readonly units: readonly ViewUnit[];
  readonly bases: readonly [Position, Position];
  readonly firstSeat: Seat;
  readonly armies: readonly [UnitCounts, UnitCounts];
  readonly revealSeconds: number;
}

export interface SeatCardsPublicView {
  readonly seat: Seat;
  readonly handCount: number;
  readonly deckCount: number;
  /** Discard pile card types (GAME_RULES §6.3: public), oldest first. */
  readonly discardPile: readonly CardId[];
  readonly consecutiveAfkTimeouts: number;
}

export interface OwnCardsView {
  readonly seat: Seat;
  /** Own hand with instance ids, acquisition order. */
  readonly hand: readonly CardInstance[];
  /** Own discard pile with instance ids. Deck order is never included (count only). */
  readonly discardPile: readonly CardInstance[];
}

export interface BattleView {
  readonly phase: 'BATTLE' | 'FINISHED';
  readonly viewer: ViewerSeat;
  readonly matchId: string;
  readonly rulesetVersion: string;
  readonly publicVersion: number;
  readonly units: readonly ViewUnit[];
  readonly bases: readonly [Position, Position];
  readonly firstSeat: Seat;
  readonly turn: {
    readonly activeSeat: Seat;
    readonly turnNumber: number;
    readonly phase: TurnPhase;
    readonly actionPoints: number;
    readonly movedUnitIds: readonly string[];
    readonly attackedUnitIds: readonly string[];
    readonly tacticalConversionUsed: boolean;
    /**
     * Phase 1D.1 (public facts both players observe): a unit lost real HP this
     * turn (no-progress draw rule) / the active player acted this turn (AFK).
     * Needed so an observation-only search sandbox can rebuild a valid board.
     */
    readonly hadProgressThisTurn: boolean;
    readonly hadPlayerActionThisTurn: boolean;
  };
  readonly noProgressTurnCount: number;
  /** Phase 1D.3b: experimental lone-king state (public); absent under v1.2-baseline. */
  readonly loneKing?: LoneKingState;
  readonly seats: readonly [SeatCardsPublicView, SeatCardsPublicView];
  /** null for spectators. */
  readonly own: OwnCardsView | null;
  readonly result: GameResult | null;
}

export type PlayerView = DeploymentView | RevealView | BattleView;

const pos = (p: Position): Position => ({ x: p.x, y: p.y });
const unit = (u: Unit): ViewUnit => ({
  id: u.id,
  owner: u.owner,
  type: u.type,
  position: pos(u.position),
  hp: u.hp,
  maxHp: u.maxHp,
  shield: u.shield,
});
const card = (c: CardInstance): CardInstance => ({ id: c.id, definitionId: c.definitionId });
const counts = (units: readonly Unit[]): UnitCounts => {
  const n = (t: UnitType) => units.filter((u) => u.type === t).length;
  return { KING: n('KING'), INFANTRY: n('INFANTRY'), ARCHER: n('ARCHER'), CAVALRY: n('CAVALRY') };
};
const result = (r: GameResult): GameResult =>
  r.kind === 'WIN'
    ? { kind: 'WIN', winner: r.winner, reason: r.reason }
    : { kind: 'DRAW', reason: r.reason };

export function projectPlayerState(
  state: MatchState,
  rules: Ruleset,
  viewerSeat: unknown,
): PlayerView {
  const viewer = normalizeViewer(viewerSeat);
  switch (state.kind) {
    case 'DEPLOYMENT': {
      const d = state.deployments;
      let own: OwnDeploymentView | null = null;
      if (viewer !== 'SPECTATOR') {
        const mine = d[viewer];
        const used = mine.units.reduce((s, u) => s + rules.units[u.type].cost, 0);
        const king = mine.units.find((u) => u.type === 'KING');
        own = {
          seat: viewer,
          units: mine.units.map(unit),
          counts: counts(mine.units),
          unitCount: mine.units.length,
          budget: rules.army.budget,
          usedBudget: used,
          remainingBudget: rules.army.budget - used,
          kingPosition: king === undefined ? null : pos(king.position),
          candidateBase: king === undefined ? null : pos(king.position),
          locked: mine.locked,
          revision: mine.revision,
        };
      }
      return {
        phase: 'DEPLOYMENT',
        viewer,
        matchId: state.matchId,
        rulesetVersion: state.rulesetVersion,
        durationSeconds: rules.deployment.durationSeconds,
        locked: [d[0].locked, d[1].locked],
        own,
      };
    }
    case 'REVEAL':
      return {
        phase: 'REVEAL',
        viewer,
        matchId: state.matchId,
        rulesetVersion: state.rulesetVersion,
        publicVersion: state.stateVersion - state.revealVersion,
        units: state.units.map(unit),
        bases: [pos(state.bases[0]), pos(state.bases[1])],
        firstSeat: state.firstSeat,
        armies: [
          counts(state.units.filter((u) => u.owner === 0)),
          counts(state.units.filter((u) => u.owner === 1)),
        ],
        revealSeconds: rules.deployment.revealSeconds,
      };
    case 'BATTLE':
    case 'FINISHED': {
      const b = state.battle;
      const seatView = (seat: Seat): SeatCardsPublicView => {
        const p = b.players[seat];
        return {
          seat,
          handCount: p.hand.length,
          deckCount: p.deck.length,
          discardPile: p.discardPile.map((c) => c.definitionId),
          consecutiveAfkTimeouts: p.consecutiveAfkTimeouts,
        };
      };
      return {
        phase: state.kind,
        viewer,
        matchId: state.matchId,
        rulesetVersion: state.rulesetVersion,
        publicVersion: getMatchStateVersion(state) - state.revealVersion,
        units: b.units.map(unit),
        bases: [pos(b.bases[0]), pos(b.bases[1])],
        firstSeat: b.firstSeat,
        turn: {
          activeSeat: b.turn.activeSeat,
          turnNumber: b.turn.turnNumber,
          phase: b.turn.phase,
          actionPoints: b.turn.actionPoints,
          movedUnitIds: [...b.turn.movedUnitIds],
          attackedUnitIds: [...b.turn.attackedUnitIds],
          tacticalConversionUsed: b.turn.tacticalConversionUsed,
          hadProgressThisTurn: b.turn.hadProgressThisTurn,
          hadPlayerActionThisTurn: b.turn.hadPlayerActionThisTurn,
        },
        noProgressTurnCount: b.noProgressTurnCount,
        ...(b.loneKing === undefined
          ? {}
          : {
              loneKing: {
                exempt: [b.loneKing.exempt[0], b.loneKing.exempt[1]],
                deadline: [b.loneKing.deadline[0], b.loneKing.deadline[1]],
              },
            }),
        seats: [seatView(0), seatView(1)],
        own:
          viewer === 'SPECTATOR'
            ? null
            : {
                seat: viewer,
                hand: b.players[viewer].hand.map(card),
                discardPile: b.players[viewer].discardPile.map(card),
              },
        result: b.result === null ? null : result(b.result),
      };
    }
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

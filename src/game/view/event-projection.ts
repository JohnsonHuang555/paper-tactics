import type { CardId } from '../config/ruleset';
import type { CardInstance, CardMode } from '../domain/card';
import type { MatchEvent } from '../domain/match-event';
import type { GameResult } from '../domain/game-state';
import type { Position } from '../domain/position';
import type { Seat, Unit, UnitType } from '../domain/unit';

/**
 * Player-facing event projection (Phase 1B.1 F05).
 *
 * Engine events are INTERNAL and authoritative (card instance ids, drawn cards,
 * full resolution data) — for the engine, replay, server audit, simulator and
 * debugging. Anything sent to a player must go through `projectEventsForPlayer`.
 *
 * Built as an ALLOWLIST: every projected event is constructed field by field;
 * nothing is spread from the internal event, so a field added to an engine
 * event later is NOT leaked until it is explicitly added here.
 *
 * Information policy (GAME_RULES §6.3: the opponent sees hand size, deck size
 * and the discard pile contents; never hand contents, deck order or the card
 * drawn by a tactical conversion):
 *   CARDS_DRAWN        owner: ids + definitions │ others: CARDS_DRAWN_COUNT (count only)
 *   CARD_PLAYED        owner: id + definition   │ others: definition + mode, no id
 *   CARDS_DISCARDED    owner: ids + definitions │ others: definitions (discard pile is public), no ids
 *   TACTICAL_CONVERTED owner: source id + def   │ others: source definition, no id
 *                      (the replacement only appears in the owner's CARDS_DRAWN)
 *   everything else    public, copied field by field.
 * RNG state and deck order never appear in any event.
 *
 * This is the EVENT boundary only. Full state projection (hiding the opponent's
 * hand / deck / rngState in GameState) is Phase 1C `projectPlayerState`.
 */
export type ViewerSeat = Seat | 'SPECTATOR';

export type PlayerEvent =
  | {
      readonly type: 'AP_SPENT';
      readonly seat: Seat;
      readonly amount: number;
      readonly remaining: number;
    }
  | {
      readonly type: 'UNIT_MOVED';
      readonly unitId: string;
      readonly seat: Seat;
      readonly from: Position;
      readonly to: Position;
      readonly path: readonly Position[];
      readonly stoppedByZoneOfControl: boolean;
    }
  | {
      readonly type: 'UNIT_ATTACKED';
      readonly seat: Seat;
      readonly attackerId: string;
      readonly targetId: string;
    }
  | {
      readonly type: 'DAMAGE_RESOLVED';
      readonly attackerId: string;
      readonly targetId: string;
      readonly baseDamage: number;
      readonly counterBonus: number;
      readonly cardBonus: number;
      readonly rawDamage: number;
      readonly absorbedDamage: number;
      readonly hpLoss: number;
      readonly remainingHp: number;
      readonly remainingShield: number;
      readonly killed: boolean;
    }
  | {
      readonly type: 'UNIT_REMOVED';
      readonly unitId: string;
      readonly owner: Seat;
      readonly unitType: UnitType;
      readonly position: Position;
      readonly reason: 'KILLED';
    }
  | { readonly type: 'GAME_FINISHED'; readonly result: GameResult }
  | {
      readonly type: 'SHIELD_GRANTED';
      readonly unitId: string;
      readonly previousShield: number;
      readonly shield: number;
    }
  | { readonly type: 'SHIELD_EXPIRED'; readonly unitId: string; readonly expiredShield: number }
  | { readonly type: 'DECK_INITIALIZED'; readonly seat: Seat; readonly size: number }
  | {
      readonly type: 'DECK_SHUFFLED';
      readonly seat: Seat;
      readonly reason: 'INITIAL' | 'RESHUFFLE';
      readonly size: number;
    }
  | { readonly type: 'CARDS_DRAWN'; readonly seat: Seat; readonly cards: readonly CardInstance[] }
  | { readonly type: 'CARDS_DRAWN_COUNT'; readonly seat: Seat; readonly count: number }
  | {
      readonly type: 'CARD_PLAYED';
      readonly seat: Seat;
      readonly definitionId: CardId;
      readonly mode: CardMode;
      /** Only for the card's owner; null for everyone else. */
      readonly cardInstanceId: string | null;
    }
  | {
      readonly type: 'CARDS_DISCARDED';
      readonly seat: Seat;
      readonly reason: 'HAND_LIMIT' | 'TIMEOUT_HAND_LIMIT';
      readonly definitionIds: readonly CardId[];
      /** Only for the cards' owner; null for everyone else. */
      readonly cardInstanceIds: readonly string[] | null;
    }
  | {
      readonly type: 'TACTICAL_CONVERTED';
      readonly seat: Seat;
      readonly sourceDefinitionId: CardId;
      /** Only for the card's owner; null for everyone else. */
      readonly sourceCardInstanceId: string | null;
    }
  | {
      readonly type: 'TURN_STARTED';
      readonly seat: Seat;
      readonly turnNumber: number;
      readonly actionPoints: number;
    }
  | {
      readonly type: 'TURN_ENDED';
      readonly seat: Seat;
      readonly turnNumber: number;
      readonly endedBy: 'PLAYER' | 'TIMEOUT';
      readonly hadProgress: boolean;
      readonly noProgressTurnCount: number;
    }
  | { readonly type: 'DISCARD_REQUIRED'; readonly seat: Seat; readonly count: number }
  | {
      readonly type: 'TURN_TIMED_OUT';
      readonly seat: Seat;
      readonly turnNumber: number;
      readonly afk: boolean;
    }
  | {
      readonly type: 'AFK_COUNT_UPDATED';
      readonly seat: Seat;
      readonly consecutiveAfkTimeouts: number;
    }
  | { readonly type: 'PLAYER_SURRENDERED'; readonly seat: Seat }
  // ---- Phase 1C deployment / lifecycle
  | { readonly type: 'MATCH_CREATED'; readonly matchId: string; readonly rulesetVersion: string }
  | { readonly type: 'DEPLOYMENT_STARTED'; readonly durationSeconds: number }
  /** Owner only while deployment is secret. */
  | { readonly type: 'UNIT_DEPLOYED'; readonly seat: Seat; readonly unit: ProjectedUnit }
  | {
      readonly type: 'DEPLOYED_UNIT_MOVED';
      readonly seat: Seat;
      readonly unitId: string;
      readonly from: Position;
      readonly to: Position;
    }
  | { readonly type: 'DEPLOYED_UNIT_REMOVED'; readonly seat: Seat; readonly unit: ProjectedUnit }
  | {
      readonly type: 'DEPLOYMENT_CLEARED';
      readonly seat: Seat;
      readonly removed: readonly ProjectedUnit[];
    }
  | {
      readonly type: 'FORMATION_PRESET_APPLIED';
      readonly seat: Seat;
      readonly presetId: string;
      readonly removed: readonly ProjectedUnit[];
      readonly units: readonly ProjectedUnit[];
    }
  | {
      readonly type: 'DEPLOYMENT_AUTO_COMPLETED';
      readonly seat: Seat;
      readonly reason: 'MANUAL' | 'TIMEOUT';
      readonly usedPreset: boolean;
      readonly added: readonly ProjectedUnit[];
    }
  /** Public. */
  | { readonly type: 'DEPLOYMENT_LOCKED'; readonly seat: Seat }
  | { readonly type: 'DEPLOYMENT_TIMED_OUT' }
  | { readonly type: 'FORMATIONS_REVEALED'; readonly units: readonly ProjectedUnit[] }
  | { readonly type: 'BASES_INITIALIZED'; readonly bases: readonly [Position, Position] }
  | { readonly type: 'FIRST_SEAT_SELECTED'; readonly firstSeat: Seat }
  | { readonly type: 'BATTLE_STARTED'; readonly firstSeat: Seat };

export interface ProjectedUnit {
  readonly id: string;
  readonly owner: Seat;
  readonly type: UnitType;
  readonly position: Position;
  readonly hp: number;
  readonly maxHp: number;
  readonly shield: number;
}

/** Anything that is not exactly seat 0 or 1 is treated as a spectator (public view only). */
export function normalizeViewer(viewer: unknown): ViewerSeat {
  return viewer === 0 || viewer === 1 ? viewer : 'SPECTATOR';
}

const pos = (p: Position): Position => ({ x: p.x, y: p.y });
const card = (c: CardInstance): CardInstance => ({ id: c.id, definitionId: c.definitionId });
const unit = (u: Unit): ProjectedUnit => ({
  id: u.id,
  owner: u.owner,
  type: u.type,
  position: pos(u.position),
  hp: u.hp,
  maxHp: u.maxHp,
  shield: u.shield,
});
const result = (r: GameResult): GameResult =>
  r.kind === 'WIN'
    ? { kind: 'WIN', winner: r.winner, reason: r.reason }
    : { kind: 'DRAW', reason: r.reason };

/**
 * Project one internal event for `viewer`. Returns null when the viewer must
 * not receive anything for it (secret deployment edits of the other seat,
 * and — FAIL-CLOSED — any event type this allowlist does not know).
 */
export function projectEventForPlayer(e: MatchEvent, viewer: ViewerSeat): PlayerEvent | null {
  switch (e.type) {
    case 'AP_SPENT':
      return { type: e.type, seat: e.seat, amount: e.amount, remaining: e.remaining };
    case 'UNIT_MOVED':
      return {
        type: e.type,
        unitId: e.unitId,
        seat: e.seat,
        from: pos(e.from),
        to: pos(e.to),
        path: e.path.map(pos),
        stoppedByZoneOfControl: e.stoppedByZoneOfControl,
      };
    case 'UNIT_ATTACKED':
      return { type: e.type, seat: e.seat, attackerId: e.attackerId, targetId: e.targetId };
    case 'DAMAGE_RESOLVED':
      return {
        type: e.type,
        attackerId: e.attackerId,
        targetId: e.targetId,
        baseDamage: e.baseDamage,
        counterBonus: e.counterBonus,
        cardBonus: e.cardBonus,
        rawDamage: e.rawDamage,
        absorbedDamage: e.absorbedDamage,
        hpLoss: e.hpLoss,
        remainingHp: e.remainingHp,
        remainingShield: e.remainingShield,
        killed: e.killed,
      };
    case 'UNIT_REMOVED':
      return {
        type: e.type,
        unitId: e.unitId,
        owner: e.owner,
        unitType: e.unitType,
        position: pos(e.position),
        reason: e.reason,
      };
    case 'GAME_FINISHED':
      return { type: e.type, result: result(e.result) };
    case 'SHIELD_GRANTED':
      return { type: e.type, unitId: e.unitId, previousShield: e.previousShield, shield: e.shield };
    case 'SHIELD_EXPIRED':
      return { type: e.type, unitId: e.unitId, expiredShield: e.expiredShield };
    case 'DECK_INITIALIZED':
      return { type: e.type, seat: e.seat, size: e.size };
    case 'DECK_SHUFFLED':
      return { type: e.type, seat: e.seat, reason: e.reason, size: e.size };
    case 'CARDS_DRAWN':
      return viewer === e.seat
        ? { type: 'CARDS_DRAWN', seat: e.seat, cards: e.cards.map(card) }
        : { type: 'CARDS_DRAWN_COUNT', seat: e.seat, count: e.cards.length };
    case 'CARD_PLAYED':
      return {
        type: e.type,
        seat: e.seat,
        definitionId: e.card.definitionId,
        mode: e.mode,
        cardInstanceId: viewer === e.seat ? e.card.id : null,
      };
    case 'CARDS_DISCARDED':
      return {
        type: e.type,
        seat: e.seat,
        reason: e.reason,
        definitionIds: e.cards.map((c) => c.definitionId),
        cardInstanceIds: viewer === e.seat ? e.cards.map((c) => c.id) : null,
      };
    case 'TACTICAL_CONVERTED':
      return {
        type: e.type,
        seat: e.seat,
        sourceDefinitionId: e.source.definitionId,
        sourceCardInstanceId: viewer === e.seat ? e.source.id : null,
      };
    case 'TURN_STARTED':
      return { type: e.type, seat: e.seat, turnNumber: e.turnNumber, actionPoints: e.actionPoints };
    case 'TURN_ENDED':
      return {
        type: e.type,
        seat: e.seat,
        turnNumber: e.turnNumber,
        endedBy: e.endedBy,
        hadProgress: e.hadProgress,
        noProgressTurnCount: e.noProgressTurnCount,
      };
    case 'DISCARD_REQUIRED':
      return { type: e.type, seat: e.seat, count: e.count };
    case 'TURN_TIMED_OUT':
      return { type: e.type, seat: e.seat, turnNumber: e.turnNumber, afk: e.afk };
    case 'AFK_COUNT_UPDATED':
      return { type: e.type, seat: e.seat, consecutiveAfkTimeouts: e.consecutiveAfkTimeouts };
    case 'PLAYER_SURRENDERED':
      return { type: e.type, seat: e.seat };
    // ---- Phase 1C. Secret deployment edits: owner only. They are NOT turned
    // into "a unit was placed" counters for others (that would leak too).
    case 'UNIT_DEPLOYED':
      return viewer === e.seat ? { type: e.type, seat: e.seat, unit: unit(e.unit) } : null;
    case 'DEPLOYED_UNIT_MOVED':
      return viewer === e.seat
        ? { type: e.type, seat: e.seat, unitId: e.unitId, from: pos(e.from), to: pos(e.to) }
        : null;
    case 'DEPLOYED_UNIT_REMOVED':
      return viewer === e.seat ? { type: e.type, seat: e.seat, unit: unit(e.unit) } : null;
    case 'DEPLOYMENT_CLEARED':
      return viewer === e.seat
        ? { type: e.type, seat: e.seat, removed: e.removed.map(unit) }
        : null;
    case 'FORMATION_PRESET_APPLIED':
      return viewer === e.seat
        ? {
            type: e.type,
            seat: e.seat,
            presetId: e.presetId,
            removed: e.removed.map(unit),
            units: e.units.map(unit),
          }
        : null;
    case 'DEPLOYMENT_AUTO_COMPLETED':
      return viewer === e.seat
        ? {
            type: e.type,
            seat: e.seat,
            reason: e.reason,
            usedPreset: e.usedPreset,
            added: e.added.map(unit),
          }
        : null;
    case 'MATCH_CREATED':
      return { type: e.type, matchId: e.matchId, rulesetVersion: e.rulesetVersion };
    case 'DEPLOYMENT_STARTED':
      return { type: e.type, durationSeconds: e.durationSeconds };
    case 'DEPLOYMENT_LOCKED':
      return { type: e.type, seat: e.seat };
    case 'DEPLOYMENT_TIMED_OUT':
      return { type: e.type };
    case 'FORMATIONS_REVEALED':
      return { type: e.type, units: e.units.map(unit) };
    case 'BASES_INITIALIZED':
      return { type: e.type, bases: [pos(e.bases[0]), pos(e.bases[1])] };
    case 'FIRST_SEAT_SELECTED':
      return { type: e.type, firstSeat: e.firstSeat };
    case 'BATTLE_STARTED':
      return { type: e.type, firstSeat: e.firstSeat };
    default:
      // Fail-closed: an event type unknown to this allowlist is never forwarded.
      return null;
  }
}

/**
 * Project internal events for one viewer (seat 0, seat 1, or anything else =
 * spectator). Pure and deterministic; never mutates the input events; the
 * output shares no objects with them.
 */
export function projectEventsForPlayer(
  events: readonly MatchEvent[],
  viewerSeat: unknown,
): PlayerEvent[] {
  const viewer = normalizeViewer(viewerSeat);
  const out: PlayerEvent[] = [];
  for (const e of events) {
    const p = projectEventForPlayer(e, viewer);
    if (p !== null) out.push(p);
  }
  return out;
}

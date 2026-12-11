/**
 * Phase 3C — projected events → animation steps (pure; no DOM, no timers).
 *
 * Input: ONE action batch of the viewer's projected events (`ProjectedEventEntry`, already
 * filtered by projectEventsForPlayer) and the units the viewer saw BEFORE that batch.
 * Output: ordered steps. Every number on a step is copied from an engine event field: path
 * from UNIT_MOVED, damage / counter / card bonus / absorbed / remaining HP and shield from
 * DAMAGE_RESOLVED, removals from UNIT_REMOVED, result from GAME_FINISHED. Nothing is computed:
 * no damage, AP or win logic lives here. The engine emits nothing after GAME_FINISHED and
 * nothing for a cancelled attack, so those are never played.
 *
 * `reduceStep` is the presentation reducer: applying all steps of a batch to the "before" units
 * gives the units of the new PlayerView (tested for every card).
 */
import type { CardId } from '../../../../game/config/ruleset';
import type { CardMode } from '../../../../game/domain/card';
import type { GameResult } from '../../../../game/domain/game-state';
import type { Position } from '../../../../game/domain/position';
import type { Seat, UnitType } from '../../../../game/domain/unit';
import type { ViewUnit } from '../../../../game/view/player-view';
import type { ProjectedEventEntry, ViewerKey } from '../../runtime/runtime-types';

export type AttackStyle = 'KING' | 'MELEE' | 'ARROW' | 'CHARGE';

export type AnimStep =
  | {
      readonly kind: 'CAST';
      readonly seat: Seat;
      readonly definitionId: CardId;
      readonly mode: CardMode;
      /** Own cards only (the hand slot the card flew from); null for the opponent. */
      readonly cardInstanceId: string | null;
      /** Where the card lands: the first acting unit / target of the batch (or null). */
      readonly anchor: Position | null;
    }
  | {
      readonly kind: 'MOVE';
      readonly unitId: string;
      readonly unitType: UnitType;
      readonly owner: Seat;
      readonly from: Position;
      readonly path: readonly Position[];
      readonly to: Position;
      readonly zoc: boolean;
      /** Visual only: a cavalry line move of ≥ 2 cells or a GALLOP (speed lines, trail). */
      readonly fast: boolean;
    }
  | {
      readonly kind: 'ATTACK';
      readonly attackerId: string;
      readonly attackerType: UnitType;
      readonly owner: Seat;
      readonly from: Position;
      readonly targetId: string;
      readonly to: Position;
      readonly style: AttackStyle;
    }
  | {
      readonly kind: 'DAMAGE';
      readonly targetId: string;
      readonly at: Position;
      readonly hpLoss: number;
      readonly absorbed: number;
      readonly counterBonus: number;
      readonly cardBonus: number;
      readonly remainingHp: number;
      readonly remainingShield: number;
      readonly killed: boolean;
      /** The shield was absorbing and is now gone (break effect). */
      readonly shieldBroken: boolean;
    }
  | {
      readonly kind: 'DEATH';
      readonly unitId: string;
      readonly unitType: UnitType;
      readonly owner: Seat;
      readonly at: Position;
    }
  | {
      readonly kind: 'SHIELD';
      readonly unitId: string;
      readonly at: Position;
      readonly shield: number;
    }
  | { readonly kind: 'SHIELD_OFF'; readonly unitId: string }
  | {
      readonly kind: 'DRAW';
      readonly seat: Seat;
      readonly count: number;
      /** Own draws only (ids of the new hand cards); never present for the opponent. */
      readonly cardIds: readonly string[];
    }
  | {
      readonly kind: 'CONVERT';
      readonly seat: Seat;
      readonly source: CardId;
      /** Own conversion only: the replacement card drawn just before; null for the opponent. */
      readonly replacement: CardId | null;
    }
  | { readonly kind: 'DISCARD'; readonly seat: Seat; readonly definitionIds: readonly CardId[] }
  | { readonly kind: 'TURN'; readonly seat: Seat; readonly turnNumber: number }
  | { readonly kind: 'FINISH'; readonly result: GameResult };

export interface TimedStep {
  readonly seq: number;
  readonly batch: number;
  readonly step: AnimStep;
}

const pos = (p: Position): Position => ({ x: p.x, y: p.y });

const styleOf = (t: UnitType): AttackStyle =>
  t === 'KING' ? 'KING' : t === 'ARCHER' ? 'ARROW' : t === 'CAVALRY' ? 'CHARGE' : 'MELEE';

/** Units of the viewer before the batch, mutable working copy. */
function workingCopy(units: readonly ViewUnit[]): Map<string, ViewUnit> {
  return new Map(units.map((u) => [u.id, { ...u, position: pos(u.position) }]));
}

/** Presentation reducer: the units after one step (pure). */
export function reduceStep(units: readonly ViewUnit[], step: AnimStep): ViewUnit[] {
  switch (step.kind) {
    case 'MOVE':
      return units.map((u) => (u.id === step.unitId ? { ...u, position: pos(step.to) } : u));
    case 'DAMAGE':
      return units.map((u) =>
        u.id === step.targetId ? { ...u, hp: step.remainingHp, shield: step.remainingShield } : u,
      );
    case 'DEATH':
      return units.filter((u) => u.id !== step.unitId);
    case 'SHIELD':
      return units.map((u) => (u.id === step.unitId ? { ...u, shield: step.shield } : u));
    case 'SHIELD_OFF':
      return units.map((u) => (u.id === step.unitId ? { ...u, shield: 0 } : u));
    case 'CAST':
    case 'ATTACK':
    case 'DRAW':
    case 'CONVERT':
    case 'DISCARD':
    case 'TURN':
    case 'FINISH':
      return [...units];
  }
}

export const reduceAll = (units: readonly ViewUnit[], steps: readonly TimedStep[]): ViewUnit[] =>
  steps.reduce<ViewUnit[]>((u, s) => reduceStep(u, s.step), [...units]);

/**
 * Build the steps of one batch. `before` = units shown before the batch. Unknown or purely
 * bookkeeping events (AP_SPENT, TURN_ENDED, DISCARD_REQUIRED, DECK_*, …) produce no step; the
 * panels already show the official values.
 */
export function buildSteps(
  entries: readonly ProjectedEventEntry[],
  before: readonly ViewUnit[],
  viewer: ViewerKey,
): TimedStep[] {
  const units = workingCopy(before);
  const out: TimedStep[] = [];
  const own = (seat: Seat) => viewer === seat;
  let gallop = false;
  let lastOwnDraw: { cards: readonly { definitionId: CardId }[] } | null = null;
  const push = (e: ProjectedEventEntry, step: AnimStep) => {
    out.push({ seq: e.seq, batch: e.batch, step });
    // keep the working copy in step with what the board shows
    const next = reduceStep([...units.values()], step);
    units.clear();
    for (const u of next) units.set(u.id, u);
  };
  for (const [i, e] of entries.entries()) {
    const ev = e.event;
    switch (ev.type) {
      case 'CARD_PLAYED': {
        gallop = ev.definitionId === 'GALLOP' && ev.mode === 'EXCLUSIVE';
        push(e, {
          kind: 'CAST',
          seat: ev.seat,
          definitionId: ev.definitionId,
          mode: ev.mode,
          cardInstanceId: own(ev.seat) ? ev.cardInstanceId : null,
          anchor: anchorAfter(entries.slice(i + 1), units),
        });
        break;
      }
      case 'UNIT_MOVED': {
        const u = units.get(ev.unitId);
        const line = Math.abs(ev.to.x - ev.from.x) + Math.abs(ev.to.y - ev.from.y);
        push(e, {
          kind: 'MOVE',
          unitId: ev.unitId,
          unitType: u?.type ?? 'INFANTRY',
          owner: ev.seat,
          from: pos(ev.from),
          path: ev.path.map(pos),
          to: pos(ev.to),
          zoc: ev.stoppedByZoneOfControl,
          fast: u?.type === 'CAVALRY' && (gallop || line >= 2),
        });
        break;
      }
      case 'UNIT_ATTACKED': {
        const a = units.get(ev.attackerId);
        const t = units.get(ev.targetId);
        if (a === undefined || t === undefined) break;
        push(e, {
          kind: 'ATTACK',
          attackerId: a.id,
          attackerType: a.type,
          owner: ev.seat,
          from: pos(a.position),
          targetId: t.id,
          to: pos(t.position),
          style: styleOf(a.type),
        });
        break;
      }
      case 'DAMAGE_RESOLVED': {
        const t = units.get(ev.targetId);
        if (t === undefined) break;
        push(e, {
          kind: 'DAMAGE',
          targetId: t.id,
          at: pos(t.position),
          hpLoss: ev.hpLoss,
          absorbed: ev.absorbedDamage,
          counterBonus: ev.counterBonus,
          cardBonus: ev.cardBonus,
          remainingHp: ev.remainingHp,
          remainingShield: ev.remainingShield,
          killed: ev.killed,
          shieldBroken: ev.absorbedDamage > 0 && ev.remainingShield === 0,
        });
        break;
      }
      case 'UNIT_REMOVED':
        push(e, {
          kind: 'DEATH',
          unitId: ev.unitId,
          unitType: ev.unitType,
          owner: ev.owner,
          at: pos(ev.position),
        });
        break;
      case 'SHIELD_GRANTED': {
        const u = units.get(ev.unitId);
        if (u === undefined) break;
        push(e, { kind: 'SHIELD', unitId: u.id, at: pos(u.position), shield: ev.shield });
        break;
      }
      case 'SHIELD_EXPIRED':
        push(e, { kind: 'SHIELD_OFF', unitId: ev.unitId });
        break;
      case 'CARDS_DRAWN':
        lastOwnDraw = ev;
        push(e, {
          kind: 'DRAW',
          seat: ev.seat,
          count: ev.cards.length,
          cardIds: ev.cards.map((c) => c.id),
        });
        break;
      case 'CARDS_DRAWN_COUNT':
        push(e, { kind: 'DRAW', seat: ev.seat, count: ev.count, cardIds: [] });
        break;
      case 'TACTICAL_CONVERTED':
        push(e, {
          kind: 'CONVERT',
          seat: ev.seat,
          source: ev.sourceDefinitionId,
          replacement:
            own(ev.seat) && lastOwnDraw !== null
              ? (lastOwnDraw.cards[0]?.definitionId ?? null)
              : null,
        });
        break;
      case 'CARDS_DISCARDED':
        push(e, { kind: 'DISCARD', seat: ev.seat, definitionIds: [...ev.definitionIds] });
        break;
      case 'TURN_STARTED':
        push(e, { kind: 'TURN', seat: ev.seat, turnNumber: ev.turnNumber });
        break;
      case 'GAME_FINISHED':
        push(e, { kind: 'FINISH', result: { ...ev.result } });
        return out; // the engine emits nothing after the end; nothing more is played
      // bookkeeping only: the panels already show the official values
      case 'AFK_COUNT_UPDATED':
      case 'AP_SPENT':
      case 'BASES_INITIALIZED':
      case 'BATTLE_STARTED':
      case 'DECK_INITIALIZED':
      case 'DECK_SHUFFLED':
      case 'DEPLOYED_UNIT_MOVED':
      case 'DEPLOYED_UNIT_REMOVED':
      case 'DEPLOYMENT_AUTO_COMPLETED':
      case 'DEPLOYMENT_CLEARED':
      case 'DEPLOYMENT_LOCKED':
      case 'DEPLOYMENT_STARTED':
      case 'DEPLOYMENT_TIMED_OUT':
      case 'DISCARD_REQUIRED':
      case 'FIRST_SEAT_SELECTED':
      case 'FORMATION_PRESET_APPLIED':
      case 'FORMATIONS_REVEALED':
      case 'MATCH_CREATED':
      case 'PLAYER_SURRENDERED':
      case 'TURN_ENDED':
      case 'TURN_TIMED_OUT':
      case 'UNIT_DEPLOYED':
        break;
    }
  }
  return out;
}

/** Card landing point: the first unit that acts / moves / is shielded after the card. */
function anchorAfter(
  rest: readonly ProjectedEventEntry[],
  units: ReadonlyMap<string, ViewUnit>,
): Position | null {
  for (const e of rest) {
    const ev = e.event;
    if (ev.type === 'UNIT_MOVED') return pos(ev.from);
    if (ev.type === 'UNIT_ATTACKED') {
      const a = units.get(ev.attackerId);
      return a === undefined ? null : pos(a.position);
    }
    if (ev.type === 'SHIELD_GRANTED') {
      const u = units.get(ev.unitId);
      return u === undefined ? null : pos(u.position);
    }
    if (ev.type === 'CARD_PLAYED' || ev.type === 'TURN_STARTED') return null;
  }
  return null;
}

/** Group consecutive entries by action batch, in order. */
export function splitBatches(entries: readonly ProjectedEventEntry[]): ProjectedEventEntry[][] {
  const out: ProjectedEventEntry[][] = [];
  for (const e of entries) {
    const last = out.at(-1);
    if (last !== undefined && last[0]?.batch === e.batch) last.push(e);
    else out.push([e]);
  }
  return out;
}

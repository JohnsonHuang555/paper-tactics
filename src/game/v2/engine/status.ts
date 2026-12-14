import type { Seat, Unit } from '../../domain/unit';
import type { RulesetV2 } from '../config/ruleset-v2';
import type { GameEventV2 } from '../domain/event';
import type { GameStateV2 } from '../domain/state';
import type { StatusKindV2, StatusV2 } from '../domain/status';

/**
 * V2 status-effect lifecycle (STATUS_EFFECTS_V2 §7), the ONLY place statuses are granted, used,
 * cleaned up or expired. Callers:
 * - atomic effects (atomic.ts): VALOR grant, VALOR use inside `attackV2`, death cleanup when a unit
 *   is removed, SHIELD gain;
 * - turn flow (apply.ts): `statusesAtTurnStart` / `statusesAtTurnEnd`.
 * Cards never touch statuses directly, so every card, the legal enumeration and the preview (all
 * of which run the same atomic effects) see the same status behaviour (V2-C.2 F03).
 */
export interface StatusRuleV2 {
  /** Who holds it. */
  readonly holder: 'UNIT' | 'SEAT';
  /** When its effect starts. */
  readonly takesEffect: 'IMMEDIATE' | 'NEXT_TURN';
  /** When it ends (whichever comes first). */
  readonly expires: readonly ('HOLDER_NEXT_EXECUTED_ATTACK' | 'HOLDER_SEAT_TURN_END')[];
  /** A holder that already has it cannot receive it again (OD-15 for VALOR). */
  readonly stacking: 'REJECT';
  /** Removed together with its holder unit. */
  readonly clearedOnDeath: boolean;
}

export const STATUS_RULES_V2: Readonly<Record<StatusKindV2, StatusRuleV2>> = Object.freeze({
  FOG: {
    holder: 'SEAT',
    takesEffect: 'NEXT_TURN',
    expires: ['HOLDER_SEAT_TURN_END'],
    stacking: 'REJECT',
    clearedOnDeath: false,
  },
  FROST: {
    holder: 'UNIT',
    takesEffect: 'NEXT_TURN',
    expires: ['HOLDER_SEAT_TURN_END'],
    stacking: 'REJECT',
    clearedOnDeath: true,
  },
  VALOR: {
    holder: 'UNIT',
    takesEffect: 'IMMEDIATE',
    expires: ['HOLDER_NEXT_EXECUTED_ATTACK', 'HOLDER_SEAT_TURN_END'],
    stacking: 'REJECT',
    clearedOnDeath: true,
  },
});

export const unitStatus = (
  s: Pick<GameStateV2, 'statuses'>,
  kind: string,
  unitId: string,
): StatusV2 | undefined => s.statuses.find((x) => x.kind === kind && x.unitId === unitId);

/**
 * Grant a unit status; null when the holder already has it (every kind is `stacking: 'REJECT'`
 * in STATUS_RULES_V2 — a kind with another stacking rule must extend this function).
 */
export function addUnitStatus(
  s: GameStateV2,
  status: Exclude<StatusV2, { kind: 'FOG' }>,
): GameStateV2 | null {
  if (unitStatus(s, status.kind, status.unitId) !== undefined) return null;
  return { ...s, statuses: [...s.statuses, status] };
}

/** Death cleanup: statuses of a removed unit disappear with it. */
export function clearStatusesOfUnit(s: GameStateV2, unitId: string): GameStateV2 {
  const kept = s.statuses.filter(
    (x) => !(x.unitId === unitId && STATUS_RULES_V2[x.kind].clearedOnDeath),
  );
  return kept.length === s.statuses.length ? s : { ...s, statuses: kept };
}

/**
 * The status-derived attack bonus of an attack that IS EXECUTED (called by `attackV2` only,
 * after every legality check — a rejected or B-cancelled attack never reaches it, so it never
 * uses VALOR). The VALOR is used up whatever the damage outcome (fully shield-absorbed included).
 * Fixed (disaster) damage is not an attack and must never call this.
 */
export function useAttackStatuses(
  s: GameStateV2,
  rules: RulesetV2,
  attacker: Unit,
): { readonly state: GameStateV2; readonly bonus: number } {
  const valor = unitStatus(s, 'VALOR', attacker.id);
  if (valor === undefined) return { state: s, bonus: 0 };
  return {
    state: { ...s, statuses: s.statuses.filter((x) => x !== valor) },
    bonus: rules.cardValues.valorBonus,
  };
}

/** TURN_START(seat) step 2: the seat's shields expire (all set to 0). */
export function statusesAtTurnStart(
  s: GameStateV2,
  seat: Seat,
  events: GameEventV2[],
): GameStateV2 {
  const shielded = s.units.filter((u) => u.owner === seat && u.shield > 0).map((u) => u.id);
  if (shielded.length === 0) return s;
  events.push({ type: 'SHIELDS_EXPIRED', seat, unitIds: shielded });
  return { ...s, units: s.units.map((u) => (u.owner === seat ? { ...u, shield: 0 } : u)) };
}

/** TURN_END(seat) step 1: the seat's unused turn-limited statuses expire. */
export function statusesAtTurnEnd(s: GameStateV2, seat: Seat, events: GameEventV2[]): GameStateV2 {
  const ending = s.statuses.filter(
    (x) => x.seat === seat && STATUS_RULES_V2[x.kind].expires.includes('HOLDER_SEAT_TURN_END'),
  );
  if (ending.length === 0) return s;
  const unitIds = ending.flatMap((x) => (x.kind === 'VALOR' ? [x.unitId] : []));
  if (unitIds.length) events.push({ type: 'VALOR_EXPIRED', seat, unitIds });
  for (const x of ending) {
    if (x.kind === 'FOG') events.push({ type: 'FOG_EXPIRED', seat });
    if (x.kind === 'FROST') events.push({ type: 'FROST_EXPIRED', seat, unitId: x.unitId });
  }
  return { ...s, statuses: s.statuses.filter((x) => !ending.includes(x)) };
}

type StatusContext = Pick<GameStateV2, 'statuses' | 'turn'>;
export function frozen(s: StatusContext, unit: Unit): boolean {
  const effect = unitStatus(s, 'FROST', unit.id);
  return (
    effect !== undefined &&
    s.turn.activeSeat === unit.owner &&
    effect.grantedOnTurn + 1 === s.turn.turnNumber
  );
}
export function foggy(s: StatusContext, seat: Seat): boolean {
  return (
    s.turn.activeSeat === seat &&
    s.statuses.some(
      (x) => x.kind === 'FOG' && x.seat === seat && x.grantedOnTurn + 1 === s.turn.turnNumber,
    )
  );
}
export function addFog(s: GameStateV2, seat: Seat): GameStateV2 | null {
  if (s.statuses.some((x) => x.kind === 'FOG' && x.seat === seat)) return null;
  return {
    ...s,
    statuses: [...s.statuses, { kind: 'FOG', seat, grantedOnTurn: s.turn.turnNumber }],
  };
}

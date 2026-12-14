import { isInsideBoard } from '../../board/coordinates';
import { manhattanDistance } from '../../board/distance';
import { otherSeat, type Seat, type Unit } from '../../domain/unit';
import type { RulesetV2 } from '../config/ruleset-v2';
import type { AreaParams, LineParams, UnitTargetParams } from '../domain/action';
import { errV2 } from '../domain/error';
import type { GameEventV2 } from '../domain/event';
import type { GameStateV2 } from '../domain/state';
import { settleLoneKing, unitById, type AtomicV2 } from './atomic';
import { addFog, addUnitStatus, clearStatusesOfUnit } from './status';

const invalid = (message: string): AtomicV2 => ({
  ok: false,
  error: errV2('INVALID_CARD_TARGET', message),
});
const duplicate = (): AtomicV2 => ({
  ok: false,
  error: errV2('STATUS_ALREADY_ACTIVE', 'Disaster statuses cannot stack'),
});

// Select from the original board. No hit can change a later target or start a countdown early.
export function fixedDamageV2(
  s: GameStateV2,
  rules: RulesetV2,
  seat: Seat,
  p: AreaParams | LineParams | UnitTargetParams,
): AtomicV2 {
  let targets: Unit[];
  if ('center' in p) {
    if (!isInsideBoard(p.center, rules.board)) return invalid('Center outside board');
    targets = s.units.filter((u) => manhattanDistance(u.position, p.center) <= 1);
  } else if ('axis' in p) {
    const axis = p.axis === 'ROW' ? 'y' : 'x';
    targets = s.units.filter((u) => u.position[axis] === p.index);
  } else targets = s.units.filter((u) => u.id === p.unitId);
  if (!targets.some((u) => u.type !== 'KING' && u.owner !== seat))
    return invalid('An enemy non-king is required');
  const events: GameEventV2[] = [];
  const changes = new Map<string, Unit>();
  const rawDamage = rules.cardValues.disasterDamage;
  let progress = false;
  for (const u of targets.sort(
    (a, b) => a.position.y - b.position.y || a.position.x - b.position.x,
  )) {
    if (u.type === 'KING') {
      events.push({ type: 'KING_IMMUNE', targetId: u.id });
      continue;
    }
    const absorbedDamage = Math.min(u.shield, rawDamage);
    const hpLoss = Math.min(u.hp, rawDamage - absorbedDamage);
    const remainingHp = u.hp - hpLoss;
    const remainingShield = u.shield - absorbedDamage;
    progress ||= hpLoss > 0;
    changes.set(u.id, { ...u, hp: remainingHp, shield: remainingShield });
    events.push({
      type: 'FIXED_DAMAGE',
      targetId: u.id,
      rawDamage,
      absorbedDamage,
      hpLoss,
      remainingHp,
      remainingShield,
      killed: remainingHp === 0,
    });
  }
  const units = s.units.map((u) => changes.get(u.id) ?? u).filter((u) => u.hp > 0);
  let next: GameStateV2 = {
    ...s,
    units,
    turn: progress ? { ...s.turn, hadProgressThisTurn: true } : s.turn,
  };
  for (const u of changes.values()) if (u.hp === 0) next = clearStatusesOfUnit(next, u.id);
  return { ok: true, state: settleLoneKing(next, rules, events), events };
}

export function fogV2(s: GameStateV2, caster: Seat): AtomicV2 {
  const seat = otherSeat(caster);
  const state = addFog(s, seat);
  return state === null
    ? duplicate()
    : { ok: true, state, events: [{ type: 'FOG_APPLIED', seat }] };
}
export function frostV2(s: GameStateV2, caster: Seat, ids: readonly string[]): AtomicV2 {
  const seat = otherSeat(caster);
  const events: GameEventV2[] = [];
  let state = s;
  for (const unitId of ids) {
    const u = unitById(s, unitId);
    if (u === undefined || u.owner !== seat || u.type === 'KING')
      return invalid('FROST needs enemy non-kings');
    const next = addUnitStatus(state, {
      kind: 'FROST',
      seat,
      unitId,
      grantedOnTurn: s.turn.turnNumber,
    });
    if (next === null) return duplicate();
    state = next;
    events.push({ type: 'FROST_APPLIED', seat, unitId });
  }
  return { ok: true, state, events };
}

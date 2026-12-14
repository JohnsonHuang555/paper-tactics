import {
  hasExactKeys,
  isNonEmptyString,
  isPlainRecord,
  parsePositionInput,
} from '../../domain/input';
import type { Position } from '../../domain/position';
import type {
  AreaParams,
  LineParams,
  MultiUnitParams,
  AttackThenMoveParams,
  DiscardsParams,
  DoubleAttackParams,
  DoubleMoveParams,
  MoveThenAttackParams,
  MultiAttackParams,
  MultiMoveParams,
  SwapParams,
  NoParams,
  PincerParams,
  UnitAttackParams,
  UnitMoveParams,
  UnitTargetParams,
} from '../domain/action';

/**
 * Strict TYPE-level parsing of card parameters (CARD_CATALOG_V2 §2.1 / §2.6): exact keys, dense
 * arrays, integer positions, `null` only where the schema allows it (a missing nullable key is
 * rejected). Semantic rules (terminal prefix, ghost targets) are the resolver's job.
 */
const id = isNonEmptyString;

export function parseUnitMove(v: unknown): UnitMoveParams | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['unitId', 'destination']) || !id(v['unitId']))
    return null;
  const destination = parsePositionInput(v['destination']);
  return destination === null ? null : { unitId: v['unitId'], destination };
}

export function parseUnitAttack(v: unknown): UnitAttackParams | null {
  return isPlainRecord(v) &&
    hasExactKeys(v, ['attackerId', 'targetId']) &&
    id(v['attackerId']) &&
    id(v['targetId'])
    ? { attackerId: v['attackerId'], targetId: v['targetId'] }
    : null;
}

export function parsePincer(v: unknown): PincerParams | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['attackerIds', 'targetId']) || !id(v['targetId'])) {
    return null;
  }
  const a: unknown = v['attackerIds'];
  if (!Array.isArray(a) || (a.length !== 1 && a.length !== 2)) return null;
  const first: unknown = 0 in a ? a[0] : undefined;
  if (!id(first)) return null;
  if (a.length === 1) return { attackerIds: [first], targetId: v['targetId'] };
  const second: unknown = 1 in a ? a[1] : undefined;
  return id(second) ? { attackerIds: [first, second], targetId: v['targetId'] } : null;
}

export function parseMoveThenAttack(v: unknown): MoveThenAttackParams | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['unitId', 'destination', 'targetId'])) return null;
  if (!id(v['unitId'])) return null;
  const destination = parsePositionInput(v['destination']);
  const t: unknown = v['targetId'];
  if (destination === null || (t !== null && !id(t))) return null;
  return { unitId: v['unitId'], destination, targetId: t };
}

export function parseUnitTarget(v: unknown): UnitTargetParams | null {
  return isPlainRecord(v) && hasExactKeys(v, ['unitId']) && id(v['unitId'])
    ? { unitId: v['unitId'] }
    : null;
}

export function parseNoParams(v: unknown): NoParams | null {
  return isPlainRecord(v) && hasExactKeys(v, []) ? {} : null;
}

/** Dense array of length 1..max, every element accepted by `item` (holes / extras rejected). */
function denseList<T>(v: unknown, max: number, item: (e: unknown) => T | null): T[] | null {
  if (!Array.isArray(v) || v.length < 1 || v.length > max) return null;
  const out: T[] = [];
  for (let i = 0; i < v.length; i += 1) {
    const p = i in v ? item(v[i] as unknown) : null;
    if (p === null) return null;
    out.push(p);
  }
  return out;
}

export const parseMultiMove =
  (max: number) =>
  (v: unknown): MultiMoveParams | null => {
    if (!isPlainRecord(v) || !hasExactKeys(v, ['moves'])) return null;
    const moves = denseList(v['moves'], max, parseUnitMove);
    return moves === null ? null : { moves };
  };

export function parseDoubleMove(v: unknown): DoubleMoveParams | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['unitId', 'path']) || !id(v['unitId'])) return null;
  const path = denseList<Position>(v['path'], 2, parsePositionInput);
  if (path === null) return null;
  const [p1, p2] = path as [Position, Position | undefined];
  return { unitId: v['unitId'], path: p2 === undefined ? [p1] : [p1, p2] };
}

export function parseSwap(v: unknown): SwapParams | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['unitIds'])) return null;
  const ids: unknown = v['unitIds'];
  if (!Array.isArray(ids) || ids.length !== 2 || !(0 in ids) || !(1 in ids)) return null;
  const [a, b] = ids as unknown[];
  return id(a) && id(b) ? { unitIds: [a, b] } : null;
}

export const parseMultiAttack =
  (max: number) =>
  (v: unknown): MultiAttackParams | null => {
    if (!isPlainRecord(v) || !hasExactKeys(v, ['attacks'])) return null;
    const attacks = denseList(v['attacks'], max, parseUnitAttack);
    return attacks === null ? null : { attacks };
  };

export function parseAttackThenMove(v: unknown): AttackThenMoveParams | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['unitId', 'targetId', 'destination'])) return null;
  const unitId = v['unitId'];
  const targetId = v['targetId'];
  if (!id(unitId) || !id(targetId)) return null;
  const raw = v['destination'];
  if (raw === null) return { unitId, targetId, destination: null };
  const destination = parsePositionInput(raw);
  return destination === null ? null : { unitId, targetId, destination };
}

export function parseDoubleAttack(v: unknown): DoubleAttackParams | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['unitId', 'targetIds']) || !id(v['unitId']))
    return null;
  const targets = denseList<string>(v['targetIds'], 2, (t) => (id(t) ? t : null));
  if (targets === null) return null;
  const [t1, t2] = targets as [string, string | undefined];
  return { unitId: v['unitId'], targetIds: t2 === undefined ? [t1] : [t1, t2] };
}

/** REGROUP: exact keys, one or two distinct, non-empty instance IDs. */
export function parseDiscards(v: unknown): DiscardsParams | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['cardInstanceIds'])) return null;
  const ids = denseList<string>(v['cardInstanceIds'], 2, (x) => (id(x) ? x : null));
  if (ids === null || new Set(ids).size !== ids.length) return null;
  return { cardInstanceIds: ids };
}

export function parseArea(v: unknown): AreaParams | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['center'])) return null;
  const center = parsePositionInput(v['center']);
  return center === null ? null : { center };
}
export function parseLine(v: unknown): LineParams | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['axis', 'index'])) return null;
  const axis = v['axis'],
    index = v['index'];
  return (axis === 'ROW' || axis === 'COLUMN') &&
    typeof index === 'number' &&
    Number.isInteger(index) &&
    index >= 0 &&
    index < 7
    ? { axis, index }
    : null;
}
export function parseMultiUnit(v: unknown): MultiUnitParams | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['unitIds'])) return null;
  const unitIds = denseList<string>(v['unitIds'], 2, (x) => (id(x) ? x : null));
  return unitIds === null || new Set(unitIds).size !== unitIds.length ? null : { unitIds };
}

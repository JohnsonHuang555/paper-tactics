import {
  hasExactKeys,
  isNonEmptyString,
  isPlainRecord,
  parsePositionInput,
} from '../../domain/input';
import type {
  MoveThenAttackParams,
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

import type { DeploymentAction, MatchAction, MatchSystemCommand } from '../domain/action';
import { gameError, type GameError } from '../domain/error';
import { hasExactKeys, isNonEmptyString, isPlainRecord, parsePositionInput } from '../domain/input';
import type { Position } from '../domain/position';
import { UNIT_TYPES, type UnitType } from '../domain/unit';
import { isFormationPresetId } from '../deployment/presets';
import { parseAction, parseTimeoutCommand } from '../engine/parse-action';

/**
 * Strict parsing of Phase 1C player input (Phase 1B.1 runtime guards).
 * The player supplies only seat, unit type / unit id, a cell and a preset id.
 * Any extra key (hp, maxHp, shield, cost, owner, phase, locked, range, …) or
 * non-integer coordinate (NaN, Infinity, 1.5) → MALFORMED_ACTION.
 * System command types are never accepted as player actions.
 */
const SYSTEM_TYPES = ['DEPLOYMENT_TIMEOUT', 'REVEAL_COMPLETE', 'TIMEOUT'];
const DEPLOYMENT_TYPES = [
  'PLACE_UNIT',
  'MOVE_DEPLOYED_UNIT',
  'REMOVE_DEPLOYED_UNIT',
  'CLEAR_DEPLOYMENT',
  'APPLY_FORMATION_PRESET',
  'AUTO_COMPLETE_DEPLOYMENT',
  'LOCK_DEPLOYMENT',
];

const bad = (m: string): GameError => gameError('MALFORMED_ACTION', m);

function parseCell(v: unknown): Position | null {
  const p = parsePositionInput(v);
  return p !== null && Number.isSafeInteger(p.x) && Number.isSafeInteger(p.y) ? p : null;
}
const isUnitType = (v: unknown): v is UnitType =>
  typeof v === 'string' && (UNIT_TYPES as readonly string[]).includes(v);

function parseDeploymentAction(o: Readonly<Record<string, unknown>>): DeploymentAction | GameError {
  const seat = o['seat'];
  if (seat !== 0 && seat !== 1) return bad('seat must be 0 or 1');
  switch (o['type']) {
    case 'PLACE_UNIT': {
      if (!hasExactKeys(o, ['type', 'seat', 'unitType', 'position'])) {
        return bad('PLACE_UNIT accepts only type, seat, unitType, position');
      }
      if (!isUnitType(o['unitType'])) return bad('unknown unit type');
      const position = parseCell(o['position']);
      if (position === null) return bad('position must be {x, y} integers');
      return { type: 'PLACE_UNIT', seat, unitType: o['unitType'], position };
    }
    case 'MOVE_DEPLOYED_UNIT': {
      if (!hasExactKeys(o, ['type', 'seat', 'unitId', 'position'])) {
        return bad('MOVE_DEPLOYED_UNIT accepts only type, seat, unitId, position');
      }
      if (!isNonEmptyString(o['unitId'])) return bad('unitId must be a string');
      const position = parseCell(o['position']);
      if (position === null) return bad('position must be {x, y} integers');
      return { type: 'MOVE_DEPLOYED_UNIT', seat, unitId: o['unitId'], position };
    }
    case 'REMOVE_DEPLOYED_UNIT':
      if (!hasExactKeys(o, ['type', 'seat', 'unitId'])) {
        return bad('REMOVE_DEPLOYED_UNIT accepts only type, seat, unitId');
      }
      if (!isNonEmptyString(o['unitId'])) return bad('unitId must be a string');
      return { type: 'REMOVE_DEPLOYED_UNIT', seat, unitId: o['unitId'] };
    case 'APPLY_FORMATION_PRESET':
      if (!hasExactKeys(o, ['type', 'seat', 'presetId'])) {
        return bad('APPLY_FORMATION_PRESET accepts only type, seat, presetId');
      }
      if (!isFormationPresetId(o['presetId'])) return bad('unknown formation preset');
      return { type: 'APPLY_FORMATION_PRESET', seat, presetId: o['presetId'] };
    case 'CLEAR_DEPLOYMENT':
    case 'AUTO_COMPLETE_DEPLOYMENT':
    case 'LOCK_DEPLOYMENT':
      if (!hasExactKeys(o, ['type', 'seat'])) return bad(`${o['type']} accepts only type, seat`);
      return { type: o['type'], seat };
    default:
      return bad('unsupported action type');
  }
}

/** Parse any player action of the match (deployment or battle). */
export function parseMatchAction(input: unknown): MatchAction | GameError {
  if (!isPlainRecord(input)) return bad('action must be an object');
  const type = input['type'];
  if (typeof type === 'string' && SYSTEM_TYPES.includes(type)) {
    return bad(`${type} is a trusted system command, not a player action`);
  }
  if (typeof type === 'string' && DEPLOYMENT_TYPES.includes(type)) {
    return parseDeploymentAction(input);
  }
  return parseAction(input);
}

export function isDeploymentAction(a: MatchAction): a is DeploymentAction {
  return DEPLOYMENT_TYPES.includes(a.type);
}

/** Parse a trusted system command (shape only; identity is checked against the state). */
export function parseMatchSystemCommand(input: unknown): MatchSystemCommand | GameError {
  if (!isPlainRecord(input)) return bad('command must be an object');
  switch (input['type']) {
    case 'DEPLOYMENT_TIMEOUT':
    case 'REVEAL_COMPLETE': {
      if (!hasExactKeys(input, ['type', 'matchId', 'phase'])) {
        return bad(`${input['type']} accepts only type, matchId, phase`);
      }
      const phase = input['type'] === 'DEPLOYMENT_TIMEOUT' ? 'DEPLOYMENT' : 'REVEAL';
      if (typeof input['matchId'] !== 'string') return bad('matchId must be a string');
      if (input['phase'] !== phase) return bad(`phase must be ${phase}`);
      return input['type'] === 'DEPLOYMENT_TIMEOUT'
        ? { type: 'DEPLOYMENT_TIMEOUT', matchId: input['matchId'], phase: 'DEPLOYMENT' }
        : { type: 'REVEAL_COMPLETE', matchId: input['matchId'], phase: 'REVEAL' };
    }
    case 'TIMEOUT':
      return parseTimeoutCommand(input);
    default:
      return bad('unsupported system command');
  }
}

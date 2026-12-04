import type { CardParams, GameAction, TimeoutCommand } from '../domain/action';
import { gameError, type GameError } from '../domain/error';

/**
 * Strict parser for untrusted player input. Any extra field (damage,
 * cardBonus, apCost, movementProfile, maxDistance, hp, shield, rng, …) makes
 * the action MALFORMED: clients cannot inject bonuses or rule overrides.
 *
 * PLAY_CARD: only the outer shape is checked here; `params` must be an
 * object and is parsed strictly against the card definition + mode once the
 * card is known (INVALID_CARD_PARAMS, see cards/card-resolution.ts).
 */
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
function hasExactKeys(o: Obj, keys: readonly string[]): boolean {
  const own = Object.keys(o).sort();
  const want = [...keys].sort();
  return own.length === want.length && own.every((k, i) => k === want[i]);
}
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

export function parseAction(input: unknown): GameAction | GameError {
  const bad = (m: string) => gameError('MALFORMED_ACTION', m);
  if (!isObj(input)) return bad('action must be an object');
  const o = input;
  if (o['type'] === 'TIMEOUT')
    return bad('TIMEOUT is a trusted system command, not a player action');
  if (o['seat'] !== 0 && o['seat'] !== 1) return bad('seat must be 0 or 1');
  const seat = o['seat'];
  switch (o['type']) {
    case 'BASIC_MOVE': {
      if (!hasExactKeys(o, ['type', 'seat', 'unitId', 'destination'])) {
        return bad('BASIC_MOVE accepts only type, seat, unitId, destination');
      }
      if (!isId(o['unitId'])) return bad('unitId must be a string');
      const d = o['destination'];
      if (!isObj(d) || !hasExactKeys(d, ['x', 'y'])) return bad('destination must be {x, y}');
      const { x, y } = d;
      if (typeof x !== 'number' || typeof y !== 'number') {
        return bad('destination coordinates must be numbers');
      }
      return { type: 'BASIC_MOVE', seat, unitId: o['unitId'], destination: { x, y } };
    }
    case 'BASIC_ATTACK': {
      if (!hasExactKeys(o, ['type', 'seat', 'unitId', 'targetId'])) {
        return bad('BASIC_ATTACK accepts only type, seat, unitId, targetId');
      }
      if (!isId(o['unitId'])) return bad('unitId must be a string');
      if (!isId(o['targetId'])) return bad('targetId must be a string');
      return { type: 'BASIC_ATTACK', seat, unitId: o['unitId'], targetId: o['targetId'] };
    }
    case 'PLAY_CARD': {
      if (!hasExactKeys(o, ['type', 'seat', 'cardInstanceId', 'mode', 'params'])) {
        return bad('PLAY_CARD accepts only type, seat, cardInstanceId, mode, params');
      }
      if (!isId(o['cardInstanceId'])) return bad('cardInstanceId must be a string');
      if (o['mode'] !== 'EXCLUSIVE' && o['mode'] !== 'GENERIC')
        return bad('mode must be EXCLUSIVE or GENERIC');
      if (!isObj(o['params'])) return bad('params must be an object');
      return {
        type: 'PLAY_CARD',
        seat,
        cardInstanceId: o['cardInstanceId'],
        mode: o['mode'],
        params: o['params'] as unknown as CardParams,
      };
    }
    case 'TACTICAL_CONVERSION': {
      if (!hasExactKeys(o, ['type', 'seat', 'cardInstanceId'])) {
        return bad('TACTICAL_CONVERSION accepts only type, seat, cardInstanceId');
      }
      if (!isId(o['cardInstanceId'])) return bad('cardInstanceId must be a string');
      return { type: 'TACTICAL_CONVERSION', seat, cardInstanceId: o['cardInstanceId'] };
    }
    case 'END_TURN':
      if (!hasExactKeys(o, ['type', 'seat'])) return bad('END_TURN accepts only type, seat');
      return { type: 'END_TURN', seat };
    case 'SELECT_DISCARDS': {
      if (!hasExactKeys(o, ['type', 'seat', 'cardInstanceIds'])) {
        return bad('SELECT_DISCARDS accepts only type, seat, cardInstanceIds');
      }
      const ids = o['cardInstanceIds'];
      if (!Array.isArray(ids) || !ids.every(isId))
        return bad('cardInstanceIds must be a string array');
      return { type: 'SELECT_DISCARDS', seat, cardInstanceIds: [...ids] };
    }
    case 'SURRENDER':
      if (!hasExactKeys(o, ['type', 'seat'])) return bad('SURRENDER accepts only type, seat');
      return { type: 'SURRENDER', seat };
    default:
      return bad('unsupported action type');
  }
}

/** Strict parser for the trusted TIMEOUT command (shape only; identity is checked against the state). */
export function parseTimeoutCommand(input: unknown): TimeoutCommand | GameError {
  const bad = (m: string) => gameError('MALFORMED_ACTION', m);
  if (!isObj(input) || !hasExactKeys(input, ['type', 'matchId', 'turnNumber', 'seat'])) {
    return bad('TIMEOUT accepts only type, matchId, turnNumber, seat');
  }
  if (input['type'] !== 'TIMEOUT') return bad('type must be TIMEOUT');
  if (typeof input['matchId'] !== 'string') return bad('matchId must be a string');
  if (!Number.isSafeInteger(input['turnNumber'])) return bad('turnNumber must be an integer');
  if (input['seat'] !== 0 && input['seat'] !== 1) return bad('seat must be 0 or 1');
  return {
    type: 'TIMEOUT',
    matchId: input['matchId'],
    turnNumber: input['turnNumber'] as number,
    seat: input['seat'],
  };
}

/**
 * Phase 1C — strict parsing of deployment actions and system commands.
 */
import { describe, expect, it } from 'vitest';
import { applyMatchAction, applyMatchSystemCommand } from '../../../src/game';
import {
  parseMatchAction,
  parseMatchSystemCommand,
} from '../../../src/game/match/parse-match-input';
import { RULES, snapshot } from '../helpers';
import { newMatch } from './match-helpers';

const code = (r: unknown) =>
  r !== null && typeof r === 'object' && 'code' in r ? (r as { code: string }).code : 'OK';
const P = (x: number, y: number) => ({ x, y });

describe('deployment action parsing', () => {
  it.each<[string, unknown]>([
    ['PLACE_UNIT', { type: 'PLACE_UNIT', seat: 0, unitType: 'ARCHER', position: P(1, 1) }],
    [
      'MOVE_DEPLOYED_UNIT',
      { type: 'MOVE_DEPLOYED_UNIT', seat: 1, unitId: 'u1-0', position: P(1, 5) },
    ],
    ['REMOVE_DEPLOYED_UNIT', { type: 'REMOVE_DEPLOYED_UNIT', seat: 0, unitId: 'u0-0' }],
    ['CLEAR_DEPLOYMENT', { type: 'CLEAR_DEPLOYMENT', seat: 0 }],
    ['APPLY_FORMATION_PRESET', { type: 'APPLY_FORMATION_PRESET', seat: 0, presetId: 'DEFENSIVE' }],
    ['AUTO_COMPLETE_DEPLOYMENT', { type: 'AUTO_COMPLETE_DEPLOYMENT', seat: 1 }],
    ['LOCK_DEPLOYMENT', { type: 'LOCK_DEPLOYMENT', seat: 1 }],
    ['battle action still parsed', { type: 'END_TURN', seat: 0 }],
  ])('accepts %s', (_n, input) => {
    expect(parseMatchAction(input)).toEqual(input);
  });

  it.each<[string, unknown]>([
    ['unknown unit type', { type: 'PLACE_UNIT', seat: 0, unitType: 'DRAGON', position: P(1, 1) }],
    ['unknown preset', { type: 'APPLY_FORMATION_PRESET', seat: 0, presetId: 'TURTLE' }],
    ['bad seat', { type: 'PLACE_UNIT', seat: 2, unitType: 'ARCHER', position: P(1, 1) }],
    ['string seat', { type: 'LOCK_DEPLOYMENT', seat: '0' }],
    ['NaN', { type: 'PLACE_UNIT', seat: 0, unitType: 'ARCHER', position: P(Number.NaN, 1) }],
    ['Infinity', { type: 'PLACE_UNIT', seat: 0, unitType: 'ARCHER', position: P(Infinity, 1) }],
    ['decimal', { type: 'PLACE_UNIT', seat: 0, unitType: 'ARCHER', position: P(1.5, 1) }],
    ['position array', { type: 'PLACE_UNIT', seat: 0, unitType: 'ARCHER', position: [1, 1] }],
    [
      'position extra key',
      { type: 'PLACE_UNIT', seat: 0, unitType: 'ARCHER', position: { x: 1, y: 1, z: 0 } },
    ],
    [
      'sparse position-like',
      { type: 'PLACE_UNIT', seat: 0, unitType: 'ARCHER', position: new Array(2) },
    ],
    ['injected hp', { type: 'PLACE_UNIT', seat: 0, unitType: 'ARCHER', position: P(1, 1), hp: 9 }],
    [
      'injected shield',
      { type: 'PLACE_UNIT', seat: 0, unitType: 'ARCHER', position: P(1, 1), shield: 2 },
    ],
    [
      'injected cost',
      { type: 'PLACE_UNIT', seat: 0, unitType: 'ARCHER', position: P(1, 1), cost: 0 },
    ],
    [
      'injected owner',
      { type: 'PLACE_UNIT', seat: 0, unitType: 'ARCHER', position: P(1, 1), owner: 1 },
    ],
    [
      'injected id',
      { type: 'PLACE_UNIT', seat: 0, unitType: 'ARCHER', position: P(1, 1), id: 'x' },
    ],
    ['injected phase', { type: 'LOCK_DEPLOYMENT', seat: 0, phase: 'REVEAL' }],
    ['injected locked', { type: 'CLEAR_DEPLOYMENT', seat: 0, locked: false }],
    ['empty unit id', { type: 'REMOVE_DEPLOYED_UNIT', seat: 0, unitId: '' }],
    ['move without position', { type: 'MOVE_DEPLOYED_UNIT', seat: 0, unitId: 'a' }],
    [
      'forged DEPLOYMENT_TIMEOUT',
      { type: 'DEPLOYMENT_TIMEOUT', matchId: 'm', phase: 'DEPLOYMENT' },
    ],
    ['forged REVEAL_COMPLETE', { type: 'REVEAL_COMPLETE', matchId: 'm', phase: 'REVEAL' }],
    ['forged TIMEOUT', { type: 'TIMEOUT', matchId: 'm', turnNumber: 1, seat: 0 }],
    ['not an object', 'PLACE_UNIT'],
    ['array', [1, 2]],
  ])('rejects %s → MALFORMED_ACTION without side effects', (_n, input) => {
    expect(code(parseMatchAction(input))).toBe('MALFORMED_ACTION');
    const s = newMatch().state;
    const before = snapshot(s);
    const r = applyMatchAction(s, RULES, input);
    expect(r.ok ? 'OK' : r.error.code).toBe('MALFORMED_ACTION');
    expect(r.state).toBe(s);
    expect(snapshot(s)).toBe(before); // no id consumed, no revision, no version
  });
});

describe('system command parsing', () => {
  it.each<[unknown, string]>([
    [{ type: 'DEPLOYMENT_TIMEOUT', matchId: 'm', phase: 'DEPLOYMENT' }, 'OK'],
    [{ type: 'REVEAL_COMPLETE', matchId: 'm', phase: 'REVEAL' }, 'OK'],
    [{ type: 'TIMEOUT', matchId: 'm', turnNumber: 3, seat: 1 }, 'OK'],
    [{ type: 'DEPLOYMENT_TIMEOUT', matchId: 'm', phase: 'REVEAL' }, 'MALFORMED_ACTION'],
    [{ type: 'REVEAL_COMPLETE', matchId: 7, phase: 'REVEAL' }, 'MALFORMED_ACTION'],
    [{ type: 'DEPLOYMENT_TIMEOUT', matchId: 'm' }, 'MALFORMED_ACTION'],
    [{ type: 'END_TURN', seat: 0 }, 'MALFORMED_ACTION'],
    [null, 'MALFORMED_ACTION'],
  ])('%j → %s', (input, expected) => {
    expect(code(parseMatchSystemCommand(input))).toBe(expected);
  });
  it('rejected commands do not change the match', () => {
    const s = newMatch().state;
    const r = applyMatchSystemCommand(s, RULES, { type: 'NOPE' });
    expect(r.ok ? 'OK' : r.error.code).toBe('MALFORMED_ACTION');
    expect(r.state).toBe(s);
  });
});

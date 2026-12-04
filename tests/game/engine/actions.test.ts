import { describe, expect, it } from 'vitest';
import { applyAction, parseAction, validateAction, type GameState } from '../../../src/game';
import { P, RULES, battle, must, snapshot } from '../helpers';

const move = (unitId: string, x: number, y: number, seat: 0 | 1 = 0) => ({
  type: 'BASIC_MOVE' as const,
  seat,
  unitId,
  destination: { x, y },
});
const attack = (unitId: string, targetId: string, seat: 0 | 1 = 0) => ({
  type: 'BASIC_ATTACK' as const,
  seat,
  unitId,
  targetId,
});

function base(): GameState {
  return battle([
    { id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 2 },
    { id: 'C', owner: 0, type: 'CAVALRY', x: 1, y: 2 },
    { id: 'e', owner: 1, type: 'ARCHER', x: 3, y: 3 },
    { id: 'f', owner: 1, type: 'INFANTRY', x: 5, y: 5 },
  ]);
}

/** Expect a rejected action: same state object, no events, exact code. */
function rejects(state: GameState, action: unknown, code: string) {
  const before = snapshot(state);
  const r = applyAction(state, RULES, action);
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.error.code).toBe(code);
  expect(r.state).toBe(state);
  expect(r.events).toEqual([]);
  expect(snapshot(state)).toBe(before);
  expect(r.state.stateVersion).toBe(state.stateVersion);
}

describe('validation order and error codes', () => {
  it('malformed input', () => {
    const s = base();
    for (const bad of [
      null,
      42,
      [],
      {},
      { type: 'BASIC_MOVE', seat: 2, unitId: 'I', destination: P(3, 3) },
      { type: 'BASIC_MOVE', seat: 0, unitId: '', destination: P(3, 3) },
      { type: 'BASIC_MOVE', seat: 0, unitId: 'I' },
      { type: 'BASIC_MOVE', seat: 0, unitId: 'I', destination: { x: 3 } },
      { type: 'BASIC_MOVE', seat: 0, unitId: 'I', destination: { x: '3', y: 3 } },
      { type: 'BASIC_MOVE', seat: 0, unitId: 'I', destination: { x: 3, y: 3, z: 0 } },
      { type: 'BASIC_ATTACK', seat: 0, unitId: 'I', targetId: 7 },
      { type: 'PLAY_CARD', seat: 0, unitId: 'I' },
      { type: 'END_TURN', seat: 0, unitId: 'I' },
      { ...attack('I', 'e'), damage: 99 },
      { ...attack('I', 'e'), cardBonus: 2 },
      { ...attack('I', 'e'), counterBonus: 1 },
      { ...attack('I', 'e'), targetHp: 0 },
      { ...attack('I', 'e'), remainingHp: 0 },
      { ...move('C', 1, 5), movementProfile: 'GALLOP' },
      { ...move('C', 1, 5), maxDistance: 4 },
      { ...move('C', 1, 5), mode: 'GALLOP' },
    ]) {
      rejects(s, bad, 'MALFORMED_ACTION');
    }
    expect(parseAction(attack('I', 'e'))).toEqual(attack('I', 'e'));
  });

  it('INVALID_STATE before anything else', () => {
    const s = base();
    rejects({ ...s, rulesetVersion: 'v1.1-original' }, attack('I', 'e'), 'INVALID_STATE');
  });

  it('1 GAME_FINISHED, 2 INVALID_PHASE, 3 INVALID_TURN_PHASE, 4 NOT_YOUR_TURN', () => {
    const s = base();
    rejects(
      // a consistent finished state: the loser's king is gone
      {
        ...s,
        units: s.units.filter((u) => u.id !== 'K1'),
        phase: 'FINISHED',
        result: { kind: 'WIN', winner: 0, reason: 'KING_KILLED' },
      },
      attack('I', 'e'),
      'GAME_FINISHED',
    );
    rejects({ ...s, phase: 'DEPLOYMENT' }, attack('I', 'e'), 'INVALID_PHASE');
    rejects({ ...s, phase: 'REVEAL' }, attack('I', 'e'), 'INVALID_PHASE');
    // Phase 1B: a DISCARD state must really need a discard (hand > 6, after END_TURN).
    const discarding = {
      ...s,
      // Phase 1B.1: END_TURN forfeits AP, so a stored DISCARD state has 0 AP.
      turn: {
        ...s.turn,
        phase: 'DISCARD' as const,
        actionPoints: 0,
        hadPlayerActionThisTurn: true,
      },
      players: [
        {
          ...s.players[0],
          hand: [...s.players[0].hand, ...s.players[0].deck.slice(0, 3)],
          deck: s.players[0].deck.slice(3),
        },
        s.players[1],
      ] as const,
    };
    rejects(discarding, attack('I', 'e'), 'INVALID_TURN_PHASE');
    // TURN_START / TURN_END are transient and can never be stored (Phase 1B).
    rejects({ ...s, turn: { ...s.turn, phase: 'TURN_START' } }, move('I', 2, 2), 'INVALID_STATE');
    rejects(s, attack('e', 'I', 1), 'NOT_YOUR_TURN');
  });

  it('5 UNIT_NOT_FOUND, 6 UNIT_NOT_OWNED, 7 INSUFFICIENT_AP, 8 ALREADY_*', () => {
    const s = base();
    rejects(s, attack('ghost', 'e'), 'UNIT_NOT_FOUND');
    rejects(s, attack('e', 'I'), 'UNIT_NOT_OWNED');
    rejects(s, move('f', 5, 4), 'UNIT_NOT_OWNED');
    const noAp = { ...s, turn: { ...s.turn, actionPoints: 0 } };
    rejects(noAp, attack('I', 'e'), 'INSUFFICIENT_AP');
    rejects(noAp, move('I', 2, 2), 'INSUFFICIENT_AP');
    rejects({ ...s, turn: { ...s.turn, movedUnitIds: ['I'] } }, move('I', 2, 2), 'ALREADY_MOVED');
    rejects(
      { ...s, turn: { ...s.turn, attackedUnitIds: ['I'] } },
      attack('I', 'e'),
      'ALREADY_ATTACKED',
    );
  });

  it('9 target / position, 10 path / range', () => {
    const s = base();
    rejects(s, move('I', 3, 7), 'INVALID_POSITION');
    rejects(s, move('I', -1, 2), 'INVALID_POSITION');
    rejects(s, move('I', Number.NaN, 2), 'INVALID_POSITION');
    rejects(s, move('I', 2.5, 2), 'INVALID_POSITION');
    rejects(s, move('I', Number.POSITIVE_INFINITY, 2), 'INVALID_POSITION');
    rejects(s, move('I', 4, 3), 'ILLEGAL_DESTINATION');
    rejects(s, move('I', 3, 2), 'ILLEGAL_DESTINATION');
    rejects(s, move('I', 3, 3), 'DESTINATION_OCCUPIED');
    rejects(s, attack('I', 'I'), 'INVALID_TARGET');
    rejects(s, attack('I', 'ghost'), 'TARGET_NOT_FOUND');
    rejects(s, attack('I', 'C'), 'FRIENDLY_TARGET');
    rejects(s, attack('I', 'f'), 'TARGET_OUT_OF_RANGE');
  });

  it('validateAction mirrors applyAction without changing state', () => {
    const s = base();
    expect(validateAction(s, RULES, attack('I', 'e')).ok).toBe(true);
    const v = validateAction(s, RULES, attack('I', 'f'));
    expect(v.ok ? 'ok' : v.error.code).toBe('TARGET_OUT_OF_RANGE');
  });
});

describe('AP and per-unit limits', () => {
  it('move then attack with the same unit; AP 0 does not end the turn', () => {
    const s = battle([
      { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 1 },
      { id: 'a', owner: 1, type: 'ARCHER', x: 3, y: 3 },
    ]);
    const r1 = applyAction(s, RULES, move('C', 3, 2));
    const s1 = must(r1.ok ? r1.state : null);
    expect(s1.turn.actionPoints).toBe(1);
    const r2 = applyAction(s1, RULES, attack('C', 'a'));
    const s2 = must(r2.ok ? r2.state : null);
    expect(s2.turn.actionPoints).toBe(0);
    expect(s2.turn.activeSeat).toBe(0);
    expect(s2.turn.phase).toBe('ACTION');
    expect(s2.units.some((u) => u.id === 'a')).toBe(false);
    rejects(s2, move('C', 2, 2), 'INSUFFICIENT_AP');
  });

  it('attack then move with the same unit', () => {
    const s = battle([
      { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 2 },
      { id: 'a', owner: 1, type: 'INFANTRY', x: 3, y: 3 },
    ]);
    const r1 = applyAction(s, RULES, attack('C', 'a'));
    const s1 = must(r1.ok ? r1.state : null);
    const r2 = applyAction(s1, RULES, move('C', 2, 2));
    expect(r2.ok).toBe(true);
  });

  it('no two moves and no two attacks with one unit', () => {
    const s = battle([
      { id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 2 },
      { id: 'e', owner: 1, type: 'INFANTRY', x: 3, y: 3 },
    ]);
    const s1 = must(((r) => (r.ok ? r.state : null))(applyAction(s, RULES, move('I', 2, 2))));
    rejects(s1, move('I', 2, 3), 'ALREADY_MOVED');
    const t1 = must(((r) => (r.ok ? r.state : null))(applyAction(s, RULES, attack('I', 'e'))));
    rejects(t1, attack('I', 'e'), 'ALREADY_ATTACKED');
  });

  it('first-turn fixtures carry 1 AP', () => {
    const s = battle([{ id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 2 }], { turnNumber: 1 });
    expect(s.turn.actionPoints).toBe(RULES.turn.firstTurnActionPoints);
    const s1 = must(((r) => (r.ok ? r.state : null))(applyAction(s, RULES, move('I', 3, 3))));
    rejects(s1, move('K0', 1, 0), 'INSUFFICIENT_AP');
  });
});

describe('state version and progress flag', () => {
  it('+1 per successful action, unchanged on failure', () => {
    const s = base();
    const r = applyAction(s, RULES, attack('I', 'e'));
    const s1 = must(r.ok ? r.state : null);
    expect(s1.stateVersion).toBe(s.stateVersion + 1);
    const bad = applyAction(s1, RULES, attack('I', 'e'));
    expect(bad.state.stateVersion).toBe(s1.stateVersion);
  });

  it('hadProgressThisTurn only on real HP loss', () => {
    const shielded = battle([
      { id: 'K', owner: 0, type: 'INFANTRY', x: 3, y: 2 },
      { id: 'e', owner: 1, type: 'INFANTRY', x: 3, y: 3, shield: 2 },
    ]);
    const r = applyAction(shielded, RULES, attack('K', 'e'));
    expect(must(r.ok ? r.state : null).turn.hadProgressThisTurn).toBe(false);
    const open = battle([
      { id: 'K', owner: 0, type: 'INFANTRY', x: 3, y: 2 },
      { id: 'e', owner: 1, type: 'INFANTRY', x: 3, y: 3 },
    ]);
    const r2 = applyAction(open, RULES, attack('K', 'e'));
    expect(must(r2.ok ? r2.state : null).turn.hadProgressThisTurn).toBe(true);
    const moved = applyAction(open, RULES, move('K', 2, 2));
    expect(must(moved.ok ? moved.state : null).turn.hadProgressThisTurn).toBe(false);
  });

  it('a removed unit never remains in per-turn records or legal lists', () => {
    const s = battle([
      { id: 'A', owner: 0, type: 'ARCHER', x: 3, y: 1 },
      { id: 'e', owner: 1, type: 'INFANTRY', x: 3, y: 3, hp: 1 },
    ]);
    const s1 = must(((r) => (r.ok ? r.state : null))(applyAction(s, RULES, attack('A', 'e'))));
    expect(s1.units.map((u) => u.id)).not.toContain('e');
    expect([...s1.turn.movedUnitIds, ...s1.turn.attackedUnitIds]).not.toContain('e');
    rejects(s1, attack('A', 'e'), 'ALREADY_ATTACKED');
  });
});

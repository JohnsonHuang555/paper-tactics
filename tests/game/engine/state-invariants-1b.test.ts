/**
 * Section I — Phase 1B GameState invariants (cards, turn, AFK, draw, RNG, results).
 */
import { describe, expect, it } from 'vitest';
import { validateGameState, type GameState } from '../../../src/game';
import type { PlayerState } from '../../../src/game/domain/card';
import { P, RULES, battle, must } from '../helpers';

const s = battle([{ id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 1 }]);
const issues = (st: GameState) => validateGameState(st, RULES).join(' | ');
const withP0 = (p: Partial<PlayerState>): GameState => ({
  ...s,
  players: [{ ...s.players[0], ...p }, s.players[1]],
});
const finished = (st: GameState, result: GameState['result']): GameState => ({
  ...st,
  phase: 'FINISHED',
  result,
});
const handOf = (n: number): Partial<PlayerState> => ({
  hand: [...s.players[0].hand, ...s.players[0].deck].slice(0, n),
  deck: [...s.players[0].hand, ...s.players[0].deck].slice(n),
});

describe('Phase 1B invariants', () => {
  it('the default fixture is valid', () => {
    expect(issues(s)).toBe('');
  });

  it.each<[string, GameState, RegExp]>([
    ['card lost', withP0({ deck: s.players[0].deck.slice(1) }), /29 cards/],
    [
      'card duplicated',
      withP0({
        hand: [...s.players[0].hand, must(s.players[0].hand[0])],
        deck: s.players[0].deck.slice(1),
      }),
      /more than one place/,
    ],
    [
      'foreign card',
      {
        ...s,
        players: [
          s.players[0],
          { ...s.players[1], hand: [must(s.players[0].hand[0])], deck: s.players[1].deck },
        ],
      },
      /foreign card id/,
    ],
    ['bad rng', withP0({ rngState: -1 }), /rngState/],
    ['bad rng (float)', withP0({ rngState: 1.5 }), /rngState/],
    [
      'afk at limit without result',
      withP0({ consecutiveAfkTimeouts: 3 }),
      /consecutiveAfkTimeouts/,
    ],
    ['afk negative', withP0({ consecutiveAfkTimeouts: -1 }), /consecutiveAfkTimeouts/],
    ['active hand 9', withP0(handOf(9)), /max 8 during ACTION/],
    [
      'inactive hand 7',
      {
        ...s,
        players: [
          s.players[0],
          {
            ...s.players[1],
            hand: [...s.players[1].hand, ...s.players[1].deck].slice(0, 7),
            deck: [...s.players[1].hand, ...s.players[1].deck].slice(7),
          },
        ],
      },
      /inactive seat 1 holds 7/,
    ],
    [
      'DISCARD with 6',
      {
        ...withP0(handOf(6)),
        turn: { ...s.turn, phase: 'DISCARD', hadPlayerActionThisTurn: true },
      },
      /DISCARD phase requires 7..8/,
    ],
    [
      'DISCARD without action',
      {
        ...withP0(handOf(7)),
        turn: { ...s.turn, phase: 'DISCARD', hadPlayerActionThisTurn: false },
      },
      /requires a player action/,
    ],
    ['TURN_END stored', { ...s, turn: { ...s.turn, phase: 'TURN_END' } }, /transient/],
    ['wrong parity', { ...s, firstSeat: 0 }, /parity/],
    ['bad firstSeat', { ...s, firstSeat: 3 as 0 }, /firstSeat/],
    ['turn > 60', { ...s, turn: { ...s.turn, turnNumber: 62 } }, /total turn limit/],
    ['no-progress at limit in BATTLE', { ...s, noProgressTurnCount: 20 }, /noProgressTurnCount 20/],
    ['no-progress negative', { ...s, noProgressTurnCount: -1 }, /non-negative/],
    [
      'conversion flag not boolean',
      { ...s, turn: { ...s.turn, tacticalConversionUsed: 1 as unknown as boolean } },
      /tacticalConversionUsed/,
    ],
    [
      'action flag not boolean',
      { ...s, turn: { ...s.turn, hadPlayerActionThisTurn: 'y' as unknown as boolean } },
      /hadPlayerActionThisTurn/,
    ],
    [
      'AFK result without counter',
      finished(s, { kind: 'WIN', winner: 1, reason: 'AFK' }),
      /AFK result requires seat 0/,
    ],
    [
      'DRAW_NO_PROGRESS below 20',
      finished(s, { kind: 'DRAW', reason: 'DRAW_NO_PROGRESS' }),
      /DRAW_NO_PROGRESS requires/,
    ],
    [
      'DRAW_TURN_LIMIT with no-progress 20',
      finished(
        { ...s, turn: { ...s.turn, turnNumber: 60 }, noProgressTurnCount: 20 },
        { kind: 'DRAW', reason: 'DRAW_TURN_LIMIT' },
      ),
      /cannot hold/,
    ],
    [
      'players missing',
      { ...s, players: [s.players[0]] as unknown as GameState['players'] },
      /exactly two seats/,
    ],
  ])('%s is rejected', (_n, st, pattern) => {
    expect(issues(st)).toMatch(pattern);
  });

  it('legal finished states', () => {
    const afkLoser: GameState = finished(
      // Phase 1C: AFK = turn end (AP 0) after 3 completed own turns (turn 6).
      {
        ...s,
        turn: { ...s.turn, turnNumber: 6, actionPoints: 0 },
        players: [{ ...s.players[0], consecutiveAfkTimeouts: 3 }, s.players[1]],
      },
      { kind: 'WIN', winner: 1, reason: 'AFK' },
    );
    expect(issues(afkLoser)).toBe('');
    expect(
      issues(
        // 20 passive turns need at least 20 completed turns (Phase 1B.1 counter invariant).
        finished(
          { ...s, turn: { ...s.turn, turnNumber: 20, actionPoints: 0 }, noProgressTurnCount: 20 },
          { kind: 'DRAW', reason: 'DRAW_NO_PROGRESS' },
        ),
      ),
    ).toBe('');
    expect(issues(finished(s, { kind: 'WIN', winner: 0, reason: 'SURRENDER' }))).toBe('');
  });

  it('both seats on the enemy base is never valid', () => {
    const both = battle(
      [
        { id: 'a', owner: 0, type: 'INFANTRY', x: 5, y: 6 },
        { id: 'b', owner: 1, type: 'INFANTRY', x: 1, y: 0 },
      ],
      { bases: [P(1, 0), P(5, 6)], validate: false },
    );
    expect(issues(finished(both, { kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' }))).toMatch(
      /both seats stand on the enemy base/,
    );
  });
});

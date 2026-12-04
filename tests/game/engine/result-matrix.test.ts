/**
 * Phase 1B.1 F04 — result invariant matrix (snapshot invariants).
 * Each legal row is a state the engine can produce; each illegal row is a
 * contradiction that must be rejected by validateGameState.
 */
import { describe, expect, it } from 'vitest';
import { validateGameState, type GameState } from '../../../src/game';
import type { CardId } from '../../../src/game/config/ruleset';
import { P, RULES, battle } from '../helpers';

type Result = NonNullable<GameState['result']>;
type BattleOpts = Parameters<typeof battle>[1];

/** Unfinished base state (seat 0 active unless stated). Kings K0 (0,0) / K1 (6,6). */
const base = (opts: BattleOpts = {}, extraUnits: Parameters<typeof battle>[0] = []) =>
  battle([{ id: 'I0', owner: 0, type: 'INFANTRY', x: 2, y: 2 }, ...extraUnits], {
    validate: false,
    ...opts,
  });
const finish = (s: GameState, result: Result, patch: Partial<GameState> = {}): GameState => ({
  ...s,
  ...patch,
  phase: 'FINISHED',
  result,
});
const withoutUnit = (s: GameState, id: string): GameState => ({
  ...s,
  units: s.units.filter((u) => u.id !== id),
});
const withAfk = (s: GameState, a0: number, a1: number): GameState => ({
  ...s,
  players: [
    { ...s.players[0], consecutiveAfkTimeouts: a0 },
    { ...s.players[1], consecutiveAfkTimeouts: a1 },
  ],
});
/** Seat 0 cavalry standing on seat 1's base (5,6); kings elsewhere. */
const onEnemyBase = (opts: BattleOpts = {}) =>
  base({ bases: [P(0, 0), P(5, 6)], ...opts }, [
    { id: 'Cb', owner: 0, type: 'CAVALRY', x: 5, y: 6 },
  ]);
/** Both seats on the other's base. */
const bothOnBases = () =>
  base({ bases: [P(1, 0), P(5, 6)] }, [
    { id: 'Cb', owner: 0, type: 'CAVALRY', x: 5, y: 6 },
    { id: 'Cr', owner: 1, type: 'CAVALRY', x: 1, y: 0 },
  ]);

const W = (winner: 0 | 1, reason: Extract<Result, { kind: 'WIN' }>['reason']): Result => ({
  kind: 'WIN',
  winner,
  reason,
});
const D = (reason: Extract<Result, { kind: 'DRAW' }>['reason']): Result => ({
  kind: 'DRAW',
  reason,
});
const DISCARD_HAND: CardId[] = [
  'ASSAULT',
  'ASSAULT',
  'MARCH',
  'MARCH',
  'FORTIFY',
  'FORTIFY',
  'PINCER',
];

const LEGAL: [string, GameState][] = [
  ['1. KING_KILLED', finish(withoutUnit(base(), 'K1'), W(0, 'KING_KILLED'))],
  ['2. BASE_CAPTURED', finish(onEnemyBase(), W(0, 'BASE_CAPTURED'))],
  ['3. SURRENDER by the active seat', finish(base(), W(1, 'SURRENDER'))],
  ['3b. SURRENDER by the inactive seat', finish(base(), W(0, 'SURRENDER'))],
  [
    '3c. SURRENDER during DISCARD',
    finish(
      base({ hands: [DISCARD_HAND, []], turnPhase: 'DISCARD', actionPoints: 0 }),
      W(0, 'SURRENDER'),
    ),
  ],
  // Turn-end results (AFK / DRAW) are stored with AP 0; an AFK streak of 3 needs 3 completed own turns.
  ['4. AFK', finish(withAfk(base({ turnNumber: 6, actionPoints: 0 }), 3, 2), W(1, 'AFK'))],
  [
    '5. DRAW_NO_PROGRESS',
    finish(
      base({ turnNumber: 20, noProgressTurnCount: 20, actionPoints: 0 }),
      D('DRAW_NO_PROGRESS'),
    ),
  ],
  [
    '6. DRAW_TURN_LIMIT',
    finish(base({ turnNumber: 60, noProgressTurnCount: 7, actionPoints: 0 }), D('DRAW_TURN_LIMIT')),
  ],
  [
    '18. turn 60 KING_KILLED',
    finish(withoutUnit(base({ turnNumber: 60 }), 'K1'), W(0, 'KING_KILLED')),
  ],
  ['19. turn 60 BASE_CAPTURED', finish(onEnemyBase({ turnNumber: 60 }), W(0, 'BASE_CAPTURED'))],
  ['20. turn 60 SURRENDER', finish(base({ turnNumber: 60 }), W(1, 'SURRENDER'))],
  [
    '21. AFK while a draw would also hold (AFK wins; counter not updated)',
    finish(
      withAfk(base({ turnNumber: 60, noProgressTurnCount: 19, actionPoints: 0 }), 3, 0),
      W(1, 'AFK'),
    ),
  ],
  [
    '22. no-progress and turn limit both hold → DRAW_NO_PROGRESS',
    finish(
      base({ turnNumber: 60, noProgressTurnCount: 20, actionPoints: 0 }),
      D('DRAW_NO_PROGRESS'),
    ),
  ],
  [
    'KING_KILLED with an AFK streak below the limit',
    finish(withAfk(withoutUnit(base({ turnNumber: 6 }), 'K1'), 2, 2), W(0, 'KING_KILLED')),
  ],
];

const ILLEGAL: [string, GameState, RegExp][] = [
  [
    '7a. DRAW_NO_PROGRESS without king',
    finish(
      withoutUnit(base({ turnNumber: 20, noProgressTurnCount: 20 }), 'K0'),
      D('DRAW_NO_PROGRESS'),
    ),
    /requires both kings/,
  ],
  [
    '7b. DRAW_TURN_LIMIT without king',
    finish(withoutUnit(base({ turnNumber: 60 }), 'K1'), D('DRAW_TURN_LIMIT')),
    /requires both kings/,
  ],
  [
    '8. DRAW with an occupied base',
    finish(onEnemyBase({ turnNumber: 60 }), D('DRAW_TURN_LIMIT')),
    /occupied enemy base/,
  ],
  [
    '9. SURRENDER without king',
    finish(withoutUnit(base(), 'K1'), W(0, 'SURRENDER')),
    /requires both kings/,
  ],
  [
    '9b. SURRENDER with an occupied base',
    finish(onEnemyBase(), W(0, 'SURRENDER')),
    /occupied enemy base/,
  ],
  [
    '10. AFK without king',
    finish(withAfk(withoutUnit(base(), 'K0'), 3, 0), W(1, 'AFK')),
    /requires both kings/,
  ],
  [
    '11. AFK with an occupied base',
    finish(withAfk(onEnemyBase(), 3, 0), W(1, 'AFK')),
    /occupied enemy base/,
  ],
  [
    '12. KING_KILLED and a captured base',
    finish(withoutUnit(onEnemyBase(), 'K1'), W(0, 'KING_KILLED')),
    /occupied enemy base/,
  ],
  [
    '13. both seats on the enemy base',
    finish(bothOnBases(), W(0, 'BASE_CAPTURED')),
    /both seats stand on the enemy base/,
  ],
  [
    '14. invalid winner seat',
    finish(base(), { kind: 'WIN', winner: 2 as 0, reason: 'SURRENDER' }),
    /winner must be 0 or 1/,
  ],
  [
    '15a. DRAW kind with a win reason',
    finish(base(), { kind: 'DRAW', reason: 'AFK' as 'DRAW_TURN_LIMIT' }),
    /valid draw reason/,
  ],
  [
    '15b. WIN kind with a draw reason',
    finish(base(), { kind: 'WIN', winner: 0, reason: 'DRAW_TURN_LIMIT' as 'AFK' }),
    /valid win reason/,
  ],
  [
    '15c. unknown kind',
    finish(base(), { kind: 'LOSS' } as unknown as Result),
    /kind must be WIN or DRAW/,
  ],
  [
    '16. AFK counter below the limit',
    finish(withAfk(base(), 2, 0), W(1, 'AFK')),
    /requires seat 0 to have 3/,
  ],
  [
    '17a. DRAW_NO_PROGRESS counter below the limit',
    finish(base({ turnNumber: 20, noProgressTurnCount: 19 }), D('DRAW_NO_PROGRESS')),
    /DRAW_NO_PROGRESS requires/,
  ],
  [
    '17b. DRAW_TURN_LIMIT before turn 60',
    finish(base({ turnNumber: 58 }), D('DRAW_TURN_LIMIT')),
    /DRAW_TURN_LIMIT requires turnNumber/,
  ],
  [
    '22b. DRAW_TURN_LIMIT while no-progress holds',
    finish(base({ turnNumber: 60, noProgressTurnCount: 20 }), D('DRAW_TURN_LIMIT')),
    /out of range|cannot hold/,
  ],
  [
    'AFK and no-progress counter at the limit',
    finish(withAfk(base({ turnNumber: 60, noProgressTurnCount: 20 }), 3, 0), W(1, 'AFK')),
    /noProgressTurnCount 20 out of range/,
  ],
  [
    'KING_KILLED winner is not the active seat',
    finish(withoutUnit(base(), 'K0'), W(1, 'KING_KILLED')),
    /winner must be the active seat/,
  ],
  ['KING_KILLED but loser king alive', finish(base(), W(0, 'KING_KILLED')), /loser king is alive/],
  [
    'KING_KILLED but winner king missing',
    finish(withoutUnit(withoutUnit(base(), 'K1'), 'K0'), W(0, 'KING_KILLED')),
    /winner has no king/,
  ],
  [
    'KING_KILLED in DISCARD',
    finish(
      withoutUnit(base({ hands: [DISCARD_HAND, []], turnPhase: 'DISCARD', actionPoints: 0 }), 'K1'),
      W(0, 'KING_KILLED'),
    ),
    /must end in the ACTION phase/,
  ],
  [
    'BASE_CAPTURED by the inactive seat',
    finish(onEnemyBase({ turnNumber: 3, activeSeat: 1 }), W(0, 'BASE_CAPTURED')),
    /winner must be the active seat/,
  ],
  [
    'BASE_CAPTURED with nobody on the base',
    finish(base(), W(0, 'BASE_CAPTURED')),
    /no winner unit stands/,
  ],
  [
    'AFK loser is not the active seat',
    finish(withAfk(base(), 0, 3), W(0, 'AFK')),
    /AFK loser must be the seat/,
  ],
  [
    'AFK winner also at the limit',
    finish(withAfk(base(), 3, 3), W(1, 'AFK')),
    /seat 1 consecutiveAfkTimeouts out of range/,
  ],
  [
    'non-AFK result with an AFK counter at the limit',
    finish(withAfk(base(), 3, 0), W(1, 'SURRENDER')),
    /consecutiveAfkTimeouts out of range/,
  ],
  ['FINISHED without result', { ...base(), phase: 'FINISHED', result: null }, /must have a result/],
  ['BATTLE with a result', { ...base(), result: W(0, 'SURRENDER') }, /only a FINISHED game/],
];

describe('F04: result invariant matrix', () => {
  it.each(LEGAL)('legal: %s', (_n, state) => {
    expect(validateGameState(state, RULES)).toEqual([]);
  });
  it.each(ILLEGAL)('illegal: %s', (_n, state, pattern) => {
    const issues = validateGameState(state, RULES);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.join(' | ')).toMatch(pattern);
  });
});

describe('F04: counter snapshot invariants', () => {
  it.each<[string, GameState, boolean]>([
    ['no-progress 1 on turn 2 (one completed turn)', base({ noProgressTurnCount: 1 }), true],
    ['no-progress 2 on turn 2', base({ noProgressTurnCount: 2 }), false],
    ['no-progress 19 on turn 20', base({ turnNumber: 20, noProgressTurnCount: 19 }), true],
    ['no-progress 20 in BATTLE', base({ turnNumber: 30, noProgressTurnCount: 20 }), false],
    [
      'no-progress 20 at turn 20 in a DRAW_NO_PROGRESS (turn completed)',
      finish(
        base({ turnNumber: 20, noProgressTurnCount: 20, actionPoints: 0 }),
        D('DRAW_NO_PROGRESS'),
      ),
      true,
    ],
    [
      'no-progress 2 at turn 2 when surrendering mid-turn (turn not completed)',
      finish(base({ noProgressTurnCount: 2 }), W(1, 'SURRENDER')),
      false,
    ],
  ])('%s → valid=%s', (_n, state, valid) => {
    expect(validateGameState(state, RULES).length === 0).toBe(valid);
  });
});

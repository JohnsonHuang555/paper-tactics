/**
 * Phase 1E.1 F01: the shared lone-king countdown display contract
 * (UI_DESIGN_BRIEF §11). Display only — engine semantics are untouched.
 */
import { describe, expect, it } from 'vitest';
import { V1_2_BASELINE, V1_3 } from '../../../src/game/config';
import { deepFreeze, type Ruleset } from '../../../src/game/config/ruleset';
import type { GameState } from '../../../src/game/domain/game-state';
import type { BattleMatchState } from '../../../src/game/domain/match';
import { applyAction } from '../../../src/game/engine/apply-action';
import { validateMatchState } from '../../../src/game/match/match-validation';
import { deriveFirstSeat } from '../../../src/game/random/prng';
import { createBattleState, type UnitSpec } from '../../../src/game/testing/fixtures';
import { completeTurn } from '../../../src/game/turn/turn-manager';
import {
  getLoneKingCountdowns,
  type LoneKingCountdownSource,
} from '../../../src/game/view/lone-king-countdown';
import { projectPlayerState } from '../../../src/game/view/player-view';
import { P } from '../helpers';

const K0: UnitSpec = { id: 'K0', owner: 0, type: 'KING', x: 0, y: 0 };
const K1: UnitSpec = { id: 'K1', owner: 1, type: 'KING', x: 6, y: 6 };

function wrap(g: GameState, rules: Ruleset): BattleMatchState {
  let seed = 1000;
  while (deriveFirstSeat(seed) !== g.firstSeat) seed += 1;
  const m: BattleMatchState = {
    kind: g.phase === 'FINISHED' ? 'FINISHED' : 'BATTLE',
    matchId: 'm-1',
    rulesetVersion: g.rulesetVersion,
    engineRandomVersion: g.engineRandomVersion,
    seed,
    revealVersion: 3,
    battle: { ...g, matchId: 'm-1', stateVersion: 12 },
  };
  const issues = validateMatchState(m, rules);
  if (issues.length > 0) throw new Error(issues.join('; '));
  return deepFreeze(m);
}

/** Countdown as every viewer (both seats + spectator) sees it — must be identical. */
function seen(g: GameState, rules: Ruleset) {
  const m = wrap(g, rules);
  const views = [0, 1, 'SPECTATOR'].map((v) => {
    const pv = projectPlayerState(m, rules, v);
    if (pv.phase !== 'BATTLE' && pv.phase !== 'FINISHED') throw new Error('phase');
    return getLoneKingCountdowns(pv, rules);
  });
  expect(views[1]).toEqual(views[0]);
  expect(views[2]).toEqual(views[0]);
  return views[0] ?? [];
}

const src = (o: Partial<LoneKingCountdownSource>): LoneKingCountdownSource => ({
  phase: 'BATTLE',
  turn: { activeSeat: 0, turnNumber: 1, phase: 'ACTION' },
  result: null,
  ...o,
});

describe('Phase 1E.1 lone-king countdown display', () => {
  it('legal v1.3 play: 5 → 4 → 3 → 2 → 1 over the lone seat’s own turns, then TIMED_OUT', () => {
    // seat 0 kills seat 1's last non-king unit on seat 0's turn 5
    const s = createBattleState({
      rules: V1_3,
      units: [
        K0,
        K1,
        { id: 'I0', owner: 0, type: 'INFANTRY', x: 3, y: 3 },
        { id: 'A1', owner: 1, type: 'ARCHER', x: 3, y: 4, hp: 1 },
      ],
      bases: [P(0, 0), P(6, 6)],
      activeSeat: 0,
      turnNumber: 5,
    });
    expect(seen(s, V1_3)).toEqual([]);
    const r = applyAction(s, V1_3, { type: 'BASIC_ATTACK', seat: 0, unitId: 'I0', targetId: 'A1' });
    if (!r.ok) throw new Error(r.error.message);
    let st = r.state;
    // PlayerView (every viewer) and the raw state give the same countdown
    expect(seen(st, V1_3)).toEqual(getLoneKingCountdowns(st, V1_3));
    const timeline: [number, number | null, boolean, boolean][] = [];
    for (;;) {
      // (hands are not discarded here, so later states are only checked raw)
      const c = getLoneKingCountdowns(st, V1_3);
      expect(c).toHaveLength(1);
      const x = c[0];
      if (x === undefined) throw new Error('countdown');
      expect(x.seat).toBe(1);
      expect(x.deadlineTurn).toBe(14);
      if (st.result !== null) {
        expect(x.status).toBe('TIMED_OUT');
        expect(x.remainingOwnTurns).toBeNull();
        break;
      }
      expect(x.status).toBe('COUNTING');
      expect(x.turnLimitFirst).toBe(false);
      timeline.push([
        st.turn.turnNumber,
        x.remainingOwnTurns,
        x.includesCurrentTurn,
        x.isFinalOwnTurn,
      ]);
      st = completeTurn(st, V1_3, 'PLAYER').state;
    }
    expect(timeline).toEqual([
      [5, 5, false, false], // the turn it happened (opponent's) never counts
      [6, 5, true, false],
      [7, 4, false, false],
      [8, 4, true, false],
      [9, 3, false, false],
      [10, 3, true, false],
      [11, 2, false, false],
      [12, 2, true, false],
      [13, 1, false, false],
      [14, 1, true, true], // last own turn: loses at its TURN_END
    ]);
  });

  it('DISCARD and TURN_END of the lone seat’s turn still count the current turn', () => {
    const lk = { exempt: [false, false] as const, deadline: [null, 14] as const };
    for (const phase of ['DISCARD', 'TURN_END', 'TURN_START'] as const) {
      const [c] = getLoneKingCountdowns(
        src({ turn: { activeSeat: 1, turnNumber: 14, phase }, loneKing: lk }),
        V1_3,
      );
      expect(c).toMatchObject({
        remainingOwnTurns: 1,
        includesCurrentTurn: true,
        isFinalOwnTurn: true,
      });
    }
  });

  it('both seats lone: one entry per seat, each with its own count', () => {
    const c = getLoneKingCountdowns(
      src({
        turn: { activeSeat: 0, turnNumber: 13, phase: 'ACTION' },
        loneKing: { exempt: [false, false], deadline: [15, 14] },
      }),
      V1_3,
    );
    expect(
      c.map((x) => [x.seat, x.remainingOwnTurns, x.includesCurrentTurn, x.isFinalOwnTurn]),
    ).toEqual([
      [0, 2, true, false],
      [1, 1, false, false],
    ]);
  });

  it('turn limit first: the deadline lies after the 60-turn limit', () => {
    const [c] = getLoneKingCountdowns(
      src({
        turn: { activeSeat: 1, turnNumber: 57, phase: 'ACTION' },
        loneKing: { exempt: [false, false], deadline: [null, 65] },
      }),
      V1_3,
    );
    expect(c).toMatchObject({
      remainingOwnTurns: 5,
      turnLimitFirst: true,
      ownTurnsBeforeTurnLimit: 2, // turns 57 and 59
    });
    const [atLimit] = getLoneKingCountdowns(
      src({
        turn: { activeSeat: 0, turnNumber: 60, phase: 'ACTION' },
        loneKing: { exempt: [false, false], deadline: [null, 69] },
      }),
      V1_3,
    );
    expect(atLimit?.ownTurnsBeforeTurnLimit).toBe(0);
    const [exact] = getLoneKingCountdowns(
      src({
        turn: { activeSeat: 0, turnNumber: 59, phase: 'ACTION' },
        loneKing: { exempt: [false, false], deadline: [60, null] },
      }),
      V1_3,
    );
    expect(exact).toMatchObject({ turnLimitFirst: false, ownTurnsBeforeTurnLimit: null });
  });

  it('FINISHED keeps the deadline as history; other endings are ENDED_OTHERWISE', () => {
    const lk = { exempt: [false, false] as const, deadline: [null, 14] as const };
    const fin = (result: LoneKingCountdownSource['result']) =>
      getLoneKingCountdowns(
        src({
          phase: 'FINISHED',
          turn: { activeSeat: 1, turnNumber: 12, phase: 'ACTION' },
          loneKing: lk,
          result,
        }),
        V1_3,
      );
    expect(fin({ kind: 'WIN', winner: 1, reason: 'KING_KILLED' })[0]).toMatchObject({
      status: 'ENDED_OTHERWISE',
      deadlineTurn: 14,
      remainingOwnTurns: null,
      isFinalOwnTurn: false,
    });
    expect(fin({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' })[0]?.status).toBe(
      'ENDED_OTHERWISE',
    );
    expect(fin({ kind: 'DRAW', reason: 'DRAW_TURN_LIMIT' })[0]?.status).toBe('ENDED_OTHERWISE');
    expect(fin({ kind: 'WIN', winner: 0, reason: 'LONE_KING_TIMEOUT' })[0]?.status).toBe(
      'TIMED_OUT',
    );
  });

  it('no countdown: v1.2 views, exempt (initial King-only) seats', () => {
    expect(getLoneKingCountdowns(src({}), V1_2_BASELINE)).toEqual([]);
    expect(
      getLoneKingCountdowns(
        src({ loneKing: { exempt: [true, false], deadline: [null, null] } }),
        V1_3,
      ),
    ).toEqual([]);
  });
});

/**
 * Host-side ENDGAME diagnostics (Phase 1D.3b, LONE_KING_EXPERIMENT.md).
 * Read-only: collected only when `execution.endgameDiagnostics` is on; a match
 * plays identically with it on or off (only the result gains `endgame`).
 * Works under EVERY ruleset (the baseline too, so lone-king frequencies can be
 * compared with the experimental rules).
 *
 * Per seat (observed after every battle action):
 *   armyAtStart     non-king units when the battle started (0 = initial King-only).
 *   loneAtTurn      global player turn after whose action the seat first became a
 *                   lone king (living king, no non-king unit) having started with
 *                   an army; null = never (or King-only from the start).
 *   loneTurns       player turns from loneAtTurn to the last turn of the match
 *                   (inclusive of neither end's remaining actions); null if never lone.
 */
import type { GameState } from '../domain/game-state';
import type { MatchState } from '../domain/match';
import type { Seat } from '../domain/unit';
import { isLoneKing } from '../engine/lone-king';

export const ENDGAME_SCHEMA_VERSION = 1;

export interface SeatEndgame {
  armyAtStart: number;
  loneAtTurn: number | null;
  loneTurns: number | null;
}

export interface EndgameReport {
  readonly schemaVersion: number;
  readonly seats: readonly [SeatEndgame, SeatEndgame];
}

export const SEAT_ENDGAME_KEYS: readonly (keyof SeatEndgame)[] = [
  'armyAtStart',
  'loneAtTurn',
  'loneTurns',
];

const battleOf = (s: MatchState): GameState | null =>
  s.kind === 'BATTLE' || s.kind === 'FINISHED' ? s.battle : null;
const army = (b: GameState, s: Seat) =>
  b.units.filter((u) => u.owner === s && u.type !== 'KING').length;

export class EndgameAnalytics {
  private readonly seats: [SeatEndgame, SeatEndgame] = [
    { armyAtStart: 0, loneAtTurn: null, loneTurns: null },
    { armyAtStart: 0, loneAtTurn: null, loneTurns: null },
  ];
  private started = false;

  onTransition(before: MatchState, after: MatchState): void {
    const b = battleOf(before);
    const a = battleOf(after);
    if (b === null || a === null) return;
    if (!this.started) {
      this.started = true;
      for (const s of [0, 1] as const) this.seats[s].armyAtStart = army(b, s);
    }
    for (const s of [0, 1] as const) {
      const e = this.seats[s];
      if (e.loneAtTurn === null && e.armyAtStart > 0 && isLoneKing(a.units, s))
        e.loneAtTurn = b.turn.turnNumber;
    }
  }

  report(final: MatchState | null): EndgameReport {
    const f = final === null ? null : battleOf(final);
    const last = f?.turn.turnNumber ?? 0;
    if (!this.started && f !== null)
      for (const s of [0, 1] as const) this.seats[s].armyAtStart = army(f, s);
    for (const e of this.seats)
      e.loneTurns = e.loneAtTurn === null ? null : Math.max(0, last - e.loneAtTurn);
    return {
      schemaVersion: ENDGAME_SCHEMA_VERSION,
      seats: [{ ...this.seats[0] }, { ...this.seats[1] }],
    };
  }
}

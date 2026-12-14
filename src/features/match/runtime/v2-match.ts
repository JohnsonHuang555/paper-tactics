import { V1_4_PLAYTEST } from '../../../game/config';
import {
  validatePartialDeployment,
  validateCompleteDeployment,
} from '../../../game/deployment/army';
import { autoCompletePlacements, type Placement } from '../../../game/deployment/auto-complete';
import { presetPlacements, type FormationPresetId } from '../../../game/deployment/presets';
import { deriveFirstSeat } from '../../../game/random/prng';
import { V2_ADAPTER } from '../../../game/engine-adapter';
import type { Position } from '../../../game/domain/position';
import type { Seat, Unit } from '../../../game/domain/unit';
import {
  V2_0 as rules,
  projectEventV2,
  projectPlayerStateV2,
  type GameStateV2,
  type GameEventV2,
  type TimeoutCommandV2,
  type ProjectedEventV2,
  type GameActionV2,
  type ResultV2,
} from '../../../game/v2';
import { TURN_TIME_OPTIONS, type TurnTimeLimit, type MatchMode } from './match-settings';
import type { Clock } from './time-source';
import type { V2AiAnswer } from './v2-ai-runner';

export function army(seat: Seat, placements: readonly Placement[]): Unit[] {
  return placements.map(({ type, position }, i) => {
    const hp = rules.units[type].hp;
    return { id: `u${seat}-${i}`, owner: seat, type, position, hp, maxHp: hp, shield: 0 };
  });
}
// Only placement geometry and budget use the inherited deployment helpers.
export const formation = (seat: Seat, id: FormationPresetId) =>
  presetPlacements(V1_4_PLAYTEST, seat, id);
export function fill(seat: Seat, placed: readonly Placement[]): readonly Placement[] {
  const r = autoCompletePlacements(V1_4_PLAYTEST, seat, army(seat, placed));
  return r.ok ? [...placed, ...r.added] : placed;
}
const base = (units: readonly Unit[]): Position => {
  const king = units.find((u) => u.type === 'KING');
  if (!king) throw new Error('Missing commander');
  return king.position;
};
type Stage = 'DEPLOY' | 'REVEAL' | 'BATTLE' | 'FINISHED';
export interface SessionOptions {
  readonly clock: Clock;
  readonly mode: MatchMode;
  readonly limit: TurnTimeLimit;
  readonly seed: number;
  readonly matchId: string;
}

type Command = GameActionV2 | TimeoutCommandV2;
interface Save {
  mode: MatchMode;
  seed: number;
  matchId: string;
  limit: TurnTimeLimit;
  stage: Stage;
  seat: Seat;
  expires: number | null;
  formations: LocalV2Match['formations'];
  commands: Command[];
}

/** Authority stays here. Public snapshots never include either deck, seed or unconfirmed hand. */
export class LocalV2Match {
  private stage: Stage = 'DEPLOY';
  private seat: Seat = 0;
  private covered = false;
  private revision = 0;
  private deadline: number | null;
  private readonly formations: [readonly Placement[], readonly Placement[]] = [
    formation(0, 'BALANCED'),
    formation(1, 'BALANCED'),
  ];
  private state: GameStateV2 | null = null;
  private before: readonly Unit[] = [];
  private events: GameEventV2[] = [];
  private readonly commands: Command[] = [];
  private readonly log: { turn: number; seat: Seat; events: ProjectedEventV2[] }[] = [];
  private readonly hot: boolean;
  constructor(private readonly options: SessionOptions) {
    this.hot = options.mode === 'HOT_SEAT';
    this.deadline = this.after(rules.deployment.durationSeconds);
  }
  // Host-only save. Rebuild via the same rules, never trust a serialized board or hand.
  save(now: number) {
    if (this.stage === 'FINISHED') return null;
    const { mode, seed, matchId, limit } = this.options;
    return JSON.stringify({
      mode,
      seed,
      matchId,
      limit,
      stage: this.stage,
      seat: this.seat,
      expires:
        this.deadline === null ? null : now + Math.max(0, this.deadline - this.options.clock.now()),
      formations: this.formations,
      commands: this.commands,
    } satisfies Save);
  }
  static resume(raw: string, mode: MatchMode, clock: Clock, now: number): LocalV2Match | null {
    try {
      const d = JSON.parse(raw) as Save;
      const limit = TURN_TIME_OPTIONS.find((t) => JSON.stringify(t) === JSON.stringify(d.limit));
      if (
        !limit ||
        d.mode !== mode ||
        !Number.isInteger(d.seed) ||
        typeof d.matchId !== 'string' ||
        ![0, 1].includes(d.seat) ||
        !Array.isArray(d.commands) ||
        d.commands.length > 1024 ||
        !['DEPLOY', 'REVEAL', 'BATTLE'].includes(d.stage)
      )
        return null;
      const game = new LocalV2Match({ clock, mode, limit, seed: d.seed, matchId: d.matchId });
      for (const seat of [0, 1] as const) {
        const placements = d.formations[seat];
        const check =
          d.stage === 'DEPLOY' && seat >= d.seat
            ? validatePartialDeployment
            : validateCompleteDeployment;
        if (check(army(seat, placements), rules, seat).length) return null;
        game.formations[seat] = placements;
      }
      if (d.stage === 'DEPLOY') {
        if (d.commands.length || (!game.hot && d.seat === 1)) return null;
        game.seat = d.seat;
      } else {
        game.seat = game.hot ? 1 : 0;
        game.finishDeployment();
        if (d.stage === 'REVEAL' && d.commands.length) return null;
        game.stage = d.stage;
        for (const a of d.commands) {
          const state = game.state;
          if (
            !state ||
            !game.commit(
              a.type === 'TIMEOUT'
                ? V2_ADAPTER.applyTimeout(rules, state, a)
                : V2_ADAPTER.applyAction(rules, state, a),
              a,
            )
          )
            return null;
        }
        if (game.state?.result !== null || game.seat !== d.seat) return null;
      }
      const untimed = d.stage === 'BATTLE' && limit.kind === 'UNLIMITED';
      const awaitingDeployment =
        d.stage === 'DEPLOY' && game.hot && d.seat === 1 && d.expires === null;
      if (untimed || awaitingDeployment) game.deadline = null;
      else {
        if (d.expires === null || !Number.isFinite(d.expires)) return null;
        game.deadline = clock.now() + Math.max(0, d.expires - now);
      }
      game.covered = game.hot && d.stage !== 'REVEAL';
      game.tick();
      return game;
    } catch {
      return null;
    }
  }
  private after(seconds: number) {
    return this.options.clock.now() + seconds * 1000;
  }
  private turnDeadline() {
    const limit = this.options.limit;
    return limit.kind === 'UNLIMITED' ? null : this.after(limit.seconds);
  }
  remaining() {
    return this.deadline === null
      ? null
      : Math.max(0, Math.ceil((this.deadline - this.options.clock.now()) / 1000));
  }
  snapshot() {
    const viewer = this.hot ? this.seat : 0;
    const masked = this.covered || this.stage === 'REVEAL' || this.stage === 'FINISHED';
    return {
      stage: this.stage,
      seat: this.seat,
      viewer,
      covered: this.covered,
      revision: this.revision,
      ai: this.stage === 'BATTLE' && !this.hot && this.seat === 1,
      placed: this.stage === 'DEPLOY' && !this.covered ? this.formations[this.seat] : [],
      view:
        this.state && !this.covered
          ? projectPlayerStateV2(this.state, masked ? 'SPECTATOR' : viewer)
          : null,
      before: masked ? [] : this.before,
      events: masked ? [] : this.events.map((e) => projectEventV2(e, 'SPECTATOR')),
      log: this.covered ? [] : this.log.slice(),
      acquired: masked
        ? []
        : this.events
            .slice(
              Math.max(
                0,
                this.events.findIndex((e) => e.type === 'TURN_STARTED'),
              ),
            )
            .flatMap((e) => {
              if (e.type === 'CARDS_DRAWN' && e.seat === viewer) return e.cards;
              if (e.type === 'CARD_TAKEN' && e.seat === viewer) return [e.card];
              return [];
            }),
    };
  }
  private current(revision: number) {
    return !this.tick() && revision === this.revision;
  }
  confirm(revision: number) {
    if (!this.current(revision) || !this.covered) return false;
    this.covered = false;
    if (this.stage === 'DEPLOY' && this.deadline === null)
      this.deadline = this.after(rules.deployment.durationSeconds);
    this.revision++;
    return true;
  }
  edit(revision: number, placed: readonly Placement[]) {
    if (
      !this.current(revision) ||
      this.stage !== 'DEPLOY' ||
      this.covered ||
      validatePartialDeployment(army(this.seat, placed), rules, this.seat).length
    )
      return false;
    this.formations[this.seat] = placed;
    this.revision++;
    return true;
  }
  lock(revision: number) {
    if (
      !this.current(revision) ||
      this.stage !== 'DEPLOY' ||
      this.covered ||
      validateCompleteDeployment(army(this.seat, this.formations[this.seat]), rules, this.seat)
        .length
    )
      return false;
    this.finishDeployment();
    return true;
  }
  private finishDeployment() {
    this.revision++;
    if (this.hot && this.seat === 0) {
      this.seat = 1;
      this.covered = true;
      this.deadline = null;
      return;
    }
    const a = army(0, this.formations[0]),
      b = army(1, this.formations[1]);
    const { seed, matchId } = this.options;
    const r = V2_ADAPTER.createBattle(rules, {
      seed,
      matchId,
      firstSeat: deriveFirstSeat(seed),
      units: [...a, ...b],
      bases: [base(a), base(b)],
    });
    if (!r.ok) throw new Error(r.error.message);
    this.state = r.state;
    this.seat = r.state.turn.activeSeat;
    this.events = [...r.events];
    this.stage = 'REVEAL';
    this.deadline = this.after(rules.deployment.revealSeconds);
  }
  private commit(r: ResultV2, command: Command) {
    if (!r.ok) return false;
    this.commands.push(command);
    if (this.state) {
      this.log.unshift({
        turn: this.state.turn.turnNumber,
        seat: this.seat,
        events: r.events.map((e) => projectEventV2(e, 'SPECTATOR')),
      });
      if (this.log.length > 16) this.log.pop();
    }
    this.before = this.state?.units ?? [];
    const switched = r.state.turn.turnNumber !== this.state?.turn.turnNumber;
    this.state = r.state;
    this.seat = r.state.turn.activeSeat;
    this.revision++;
    this.events = [...r.events];
    if (r.state.result !== null) {
      this.stage = 'FINISHED';
      this.covered = false;
      this.deadline = null;
    } else if (switched) {
      this.covered = this.hot;
      this.deadline = this.turnDeadline();
    }
    return true;
  }
  submit(revision: number, action: GameActionV2) {
    if (
      !this.current(revision) ||
      this.stage !== 'BATTLE' ||
      !this.state ||
      this.covered ||
      (!this.hot && this.seat === 1) ||
      action.seat !== this.seat ||
      action.expectedStateVersion !== this.state.stateVersion
    )
      return false;
    return this.commit(V2_ADAPTER.applyAction(rules, this.state, action), action);
  }
  startAI(
    revision: number,
    run: (s: GameStateV2, watchdog: number) => { result: Promise<V2AiAnswer>; cancel: () => void },
    refresh: () => void,
  ) {
    if (this.tick()) {
      refresh();
      return;
    }
    if (
      revision !== this.revision ||
      !this.state ||
      this.hot ||
      this.seat !== 1 ||
      this.stage !== 'BATTLE'
    )
      return;
    const request = run(this.state, 5000);
    let live = true;
    void request.result.then((answer) => {
      if (!live || !this.state || revision !== this.revision) return;
      if (
        !this.tick() &&
        this.state.matchId === answer.matchId &&
        this.state.stateVersion === answer.stateVersion &&
        answer.decision
      ) {
        this.commit(
          V2_ADAPTER.applyAction(rules, this.state, answer.decision.action),
          answer.decision.action,
        );
      }
      refresh();
    });
    return () => {
      live = false;
      request.cancel();
    };
  }
  tick() {
    if (this.remaining() !== 0) return false;
    if (this.stage === 'DEPLOY') {
      this.formations[this.seat] = fill(this.seat, this.formations[this.seat]);
      this.finishDeployment();
      return true;
    }
    if (this.stage === 'REVEAL') {
      this.stage = 'BATTLE';
      this.covered = this.hot;
      this.deadline = this.turnDeadline();
      this.revision++;
      return true;
    }
    if (this.stage !== 'BATTLE' || !this.state) return false;
    const timeout: TimeoutCommandV2 = {
      type: 'TIMEOUT',
      matchId: this.state.matchId,
      seat: this.seat,
      turnNumber: this.state.turn.turnNumber,
    };
    return this.commit(V2_ADAPTER.applyTimeout(rules, this.state, timeout), timeout);
  }
}
export type V2Snapshot = ReturnType<LocalV2Match['snapshot']>;

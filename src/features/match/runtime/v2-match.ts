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
  type ProjectedEventV2,
  type GameActionV2,
  type ResultV2,
} from '../../../game/v2';
import type { TurnTimeLimit, MatchMode } from './match-settings';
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
  private events: ProjectedEventV2[] = [];
  private readonly hot: boolean;
  constructor(private readonly options: SessionOptions) {
    this.hot = options.mode === 'HOT_SEAT';
    this.deadline = this.after(rules.deployment.durationSeconds);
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
      events: masked ? [] : this.events,
    };
  }
  private current(revision: number) {
    return !this.tick() && revision === this.revision;
  }
  confirm(revision: number) {
    if (!this.current(revision) || !this.covered) return false;
    this.covered = false;
    if (this.stage === 'DEPLOY') this.deadline = this.after(rules.deployment.durationSeconds);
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
    this.events = r.events.map((e) => projectEventV2(e, 'SPECTATOR'));
    this.stage = 'REVEAL';
    this.deadline = this.after(rules.deployment.revealSeconds);
  }
  private commit(r: ResultV2) {
    if (!r.ok) return false;
    this.before = this.state?.units ?? [];
    const switched = r.state.turn.turnNumber !== this.state?.turn.turnNumber;
    this.state = r.state;
    this.seat = r.state.turn.activeSeat;
    this.revision++;
    this.events = r.events.map((e) => projectEventV2(e, 'SPECTATOR'));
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
    return this.commit(V2_ADAPTER.applyAction(rules, this.state, action));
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
        this.commit(V2_ADAPTER.applyAction(rules, this.state, answer.decision.action));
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
    return this.commit(
      V2_ADAPTER.applyTimeout(rules, this.state, {
        type: 'TIMEOUT',
        matchId: this.state.matchId,
        seat: this.seat,
        turnNumber: this.state.turn.turnNumber,
      }),
    );
  }
}
export type V2Snapshot = ReturnType<LocalV2Match['snapshot']>;

/**
 * Phase 3C — the animation player ("director"). Pure TS: time comes from an injected
 * Clock + Scheduler (browser timers in the app, ManualTimeSource in tests).
 *
 * Pipeline: Engine → LocalMatchController → projected events (per viewer, with action batch)
 * → Presentation Store queue → steps (animation-timeline) → Presentation board → React.
 *
 * Isolation: one director per (event stream = runtime instance + generation + viewer). It
 * subscribes to the Match View Store; a snapshot of any other stream is ignored, and every
 * timer callback checks the director's token, so an old callback can never touch a new match,
 * a new viewer or a new selection. Dispose / skip bump the token.
 *
 * Authority: the director never writes the Match View or Interaction store and never computes
 * game results; the board it publishes is display-only and is dropped (official PlayerView
 * shown) when the queue is empty, on skip, on failure and on dispose.
 *
 * Catch-up: with several batches waiting (AI turn, own turn already started) playback speeds
 * up; past MAX_BACKLOG batches the oldest are applied without animation. The runtime never
 * waits for the director (no presentation barrier), so a stuck animation cannot stall the game.
 *
 * Phase 3C.1:
 *  F01 ownership — the director CLAIMS the active stream in the Presentation Store (owner
 *      generation). Every destructive store call (dequeue, skip, setBoard, markThrough) and
 *      every timer callback is guarded by (stream, owner): an old director (other stream, or
 *      the same stream after a newer director claimed it) can neither consume, skip nor clear
 *      the new playback; its dispose only cleans its own timers, subscriptions and data.
 *  F02 speed — switching to OFF while playing skips at once (official view, result dialog);
 *      NORMAL / FAST / SIMPLE take effect from the next step. Nothing played while OFF replays.
 *  F03 render failures — `renderFailed()` (WAAPI missing / throwing, FX error boundary) skips
 *      and disables rendering for this director (remaining batches apply instantly).
 *  F04 hidden tab — while `isHidden()` the queue is applied instantly (no board, no replay).
 *  F05 human-turn budget — when the viewer's own turn begins while old animations still play,
 *      the rest is skipped after HUMAN_TURN_BUDGET_MS (UX setting, not a rule).
 *  F07 bounded diagnostics — `played` keeps the last `historyLimit` steps; card origins are
 *      dropped on refusal, skip, OFF, failure and dispose.
 */
import type { PlayerView, ViewUnit } from '../../../../game/view/player-view';
import type { ProjectedEventEntry, ViewerKey } from '../../runtime/runtime-types';
import type { Clock, Scheduler, TimerHandle } from '../../runtime/time-source';
import type { MatchViewStore } from '../../store/match-view-store';
import type {
  ActiveEffect,
  AnimationSpeed,
  PresentationStore,
  ScreenRect,
} from '../../store/presentation-store';
import {
  buildSteps,
  reduceAll,
  reduceStep,
  type AnimStep,
  type AttackStyle,
  type TimedStep,
} from './animation-timeline';

export interface StepTiming {
  /** How long the queue waits before the next step starts. */
  readonly blockMs: number;
  /** How long the step's effect stays visible (may overlap the next steps). */
  readonly showMs: number;
}

const NONE: StepTiming = { blockMs: 0, showMs: 0 };

/** NORMAL ATTACK timing: blockMs = when the blow lands and the DAMAGE step starts. */
function attackTiming(style: AttackStyle): StepTiming {
  return style === 'ARROW'
    ? { blockMs: 300, showMs: 420 }
    : style === 'CHARGE'
      ? { blockMs: 240, showMs: 460 }
      : { blockMs: 160, showMs: 320 };
}

/** NORMAL timings (ms) — Gameplay UX V2.1 / ANIMATION_SPEC §3. */
export function normalTiming(step: AnimStep): StepTiming {
  switch (step.kind) {
    case 'CAST':
      return { blockMs: 300, showMs: 560 };
    case 'MOVE': {
      const ms = step.fast ? 260 : Math.min(350, 150 + 60 * (step.path.length - 1));
      return { blockMs: ms, showMs: ms };
    }
    case 'ATTACK':
      return attackTiming(step.style);
    case 'DAMAGE':
      return { blockMs: step.killed ? 120 : 280, showMs: 720 };
    case 'DEATH':
      return { blockMs: 200, showMs: 440 };
    case 'SHIELD':
      return { blockMs: 300, showMs: 480 };
    case 'SHIELD_OFF':
      return NONE;
    case 'DRAW':
      return { blockMs: 150, showMs: 620 };
    case 'CONVERT':
      return { blockMs: 450, showMs: 950 };
    case 'DISCARD':
      return { blockMs: 250, showMs: 700 };
    case 'TURN':
      return { blockMs: 420, showMs: 720 };
    case 'FINISH':
      return { blockMs: 1200, showMs: 1400 };
  }
}

/**
 * Phase 3D F09: the moment (fraction of the ATTACK effect's `showMs`) the blow lands — the arrow
 * arrives / the lunge peaks. It equals blockMs / showMs, i.e. exactly when the DAMAGE step (HP
 * change, hit flash) starts. FAST halves both values, so the fraction is speed-independent;
 * SIMPLE / OFF draw no ATTACK effect.
 */
export function impactFraction(style: AttackStyle): number {
  const t = attackTiming(style);
  return t.blockMs / t.showMs;
}

/** Timing for a speed. SIMPLE keeps only essential feedback; OFF plays nothing. */
export function stepTiming(step: AnimStep, speed: AnimationSpeed): StepTiming {
  if (speed === 'OFF') return NONE;
  const n = normalTiming(step);
  if (speed === 'NORMAL') return n;
  if (speed === 'FAST') return { blockMs: n.blockMs * 0.5, showMs: n.showMs * 0.5 };
  switch (step.kind) {
    case 'MOVE':
      return { blockMs: 120, showMs: 120 };
    case 'DAMAGE':
      return { blockMs: 150, showMs: 600 };
    case 'DEATH':
      return { blockMs: 200, showMs: 200 };
    case 'SHIELD':
      return { blockMs: 0, showMs: 300 };
    case 'FINISH':
      return { blockMs: 500, showMs: 500 };
    case 'CAST':
    case 'ATTACK':
    case 'SHIELD_OFF':
    case 'DRAW':
    case 'CONVERT':
    case 'DISCARD':
    case 'TURN':
      return NONE;
  }
}

/** Effective speed: OFF stays OFF; reduce-motion (setting or OS) turns motion into SIMPLE. */
export function effectiveSpeed(chosen: AnimationSpeed, reduceMotion: boolean): AnimationSpeed {
  if (chosen === 'OFF') return 'OFF';
  return reduceMotion ? 'SIMPLE' : chosen;
}

/** Above this many waiting batches the oldest are applied without animation. */
export const MAX_BACKLOG = 6;

/**
 * Phase 3C.1 F05 (UX configuration, not a ruleset value): the longest a player waits, after
 * their own turn started, for animations of earlier actions before the rest is skipped.
 */
export const HUMAN_TURN_BUDGET_MS = 1000;

/** Card origins older than this are not used for a flight (stale layout). */
export const CAST_ORIGIN_TTL_MS = 4000;

export interface DirectorDeps {
  readonly time: Clock & Scheduler;
  readonly view: MatchViewStore;
  readonly presentation: PresentationStore;
  /** runtime.getEvents for the bound viewer (projected events only). */
  readonly events: (viewer: ViewerKey, afterSeq: number) => readonly ProjectedEventEntry[];
  /** F04: true while the page is hidden (background tab). Default: never hidden. */
  readonly isHidden?: () => boolean;
  /** F07: steps kept in `played` (diagnostics / tests). Default 64. */
  readonly historyLimit?: number;
}

/** A card's hand slot captured right before submission (+ the viewport it belongs to). */
export interface CastOrigin {
  readonly rect: ScreenRect;
  readonly viewport: {
    readonly w: number;
    readonly h: number;
    readonly sx: number;
    readonly sy: number;
  };
}

const unitsOf = (v: PlayerView | null): readonly ViewUnit[] =>
  v === null || v.phase === 'DEPLOYMENT' ? [] : v.units;

/** Units hidden on the board while an effect draws them (mover, lunging attacker). */
function hiddenBy(e: ActiveEffect): string | null {
  const s = e.step;
  if (s.kind === 'MOVE') return s.unitId;
  if (s.kind === 'ATTACK' && s.style !== 'ARROW') return s.attackerId;
  return null;
}

export class AnimationDirector {
  readonly stream: string;
  readonly viewer: ViewerKey;
  /** F01: owner generation claimed in the Presentation Store (0 = never owned). */
  readonly owner: number;
  private token = 0;
  private disposed = false;
  private running = false;
  private renderDisabled = false;
  private timer: TimerHandle | null = null;
  private budgetTimer: TimerHandle | null = null;
  private wasOwnTurn: boolean;
  /** Units at the end of everything queued so far (start of the next batch). */
  private tail: readonly ViewUnit[];
  /** Units currently shown by the playing batch. */
  private shown: readonly ViewUnit[] = [];
  private effects: ActiveEffect[] = [];
  private fresh: string[] = [];
  private effectSeq = 0;
  private readonly casts = new Map<string, CastOrigin & { readonly at: number }>();
  private readonly unsubscribe: () => void;
  private readonly unsubscribeSpeed: () => void;
  private readonly historyLimit: number;
  /** Last steps played (bounded; diagnostics / tests). */
  readonly played: TimedStep[] = [];
  failures = 0;
  /** Times the F05 budget skipped the rest of an earlier turn's animation. */
  budgetSkips = 0;

  constructor(private readonly deps: DirectorDeps) {
    const s = deps.view.getState();
    this.stream = s.eventStream;
    this.viewer = s.viewer;
    this.tail = unitsOf(s.view);
    this.historyLimit = deps.historyLimit ?? 64;
    this.wasOwnTurn = this.ownTurn();
    const pres = deps.presentation.getState();
    this.owner = pres.claim(this.stream);
    // history up to now is never animated (no replay on (re)subscribe / Strict Mode remount)
    pres.markThrough(this.guard(), s.lastEventSeq);
    this.unsubscribe = deps.view.subscribe(() => {
      this.ingest();
    });
    // F02: OFF while playing skips at once; other speeds apply from the next step
    this.unsubscribeSpeed = deps.presentation.subscribe((n, p) => {
      if (n.speed !== p.speed && n.speed === 'OFF') this.skip();
    });
  }

  private guard() {
    return { stream: this.stream, owner: this.owner };
  }

  /** F01: still the live owner of the active stream (and not disposed). */
  get owns(): boolean {
    return (
      !this.disposed &&
      this.owner !== 0 &&
      this.deps.presentation.getState().owns(this.guard()) &&
      this.deps.view.getState().eventStream === this.stream
    );
  }

  /** Remember where an own card was in the hand right before it is submitted. */
  noteCast(cardInstanceId: string, origin: CastOrigin | null): void {
    if (origin !== null && this.owns)
      this.casts.set(cardInstanceId, { ...origin, at: this.deps.time.now() });
  }

  /** F07: the submission was refused — forget the unused card origin. */
  dropCast(cardInstanceId: string): void {
    this.casts.delete(cardInstanceId);
  }

  /** Number of remembered card origins (diagnostics / tests). */
  get pendingCasts(): number {
    return this.casts.size;
  }

  get idle(): boolean {
    return !this.running && this.deps.presentation.getState().queue.length === 0;
  }

  private ownTurn(): boolean {
    const v = this.deps.view.getState();
    return (
      v.awaiting.kind === 'HUMAN' &&
      this.viewer !== 'SPECTATOR' &&
      v.awaiting.seats.includes(this.viewer)
    );
  }

  /** Play nothing right now (OFF, hidden tab, rendering disabled). */
  private instant(): boolean {
    return this.speed() === 'OFF' || this.renderDisabled || (this.deps.isHidden?.() ?? false);
  }

  /** A new snapshot of the bound stream: queue its new events (exactly once) and play. */
  ingest(): void {
    if (!this.owns) return;
    const s = this.deps.view.getState();
    if (s.viewer !== this.viewer) return; // old viewer: ignore
    const pres = this.deps.presentation.getState();
    const fresh = this.deps.events(this.viewer, pres.queuedThrough);
    if (fresh.length > 0) pres.enqueue(fresh, null, this.stream);
    this.checkBudget();
    if (this.running) return;
    if (this.deps.presentation.getState().queue.length === 0) {
      this.tail = unitsOf(s.view);
      return;
    }
    this.pump();
  }

  /** F05: own turn began while earlier animations still play → bounded wait, then skip. */
  private checkBudget(): void {
    const own = this.ownTurn();
    const began = own && !this.wasOwnTurn;
    this.wasOwnTurn = own;
    if (!own) {
      this.clearBudget();
      return;
    }
    if (!began || this.idle || this.budgetTimer !== null) return;
    const token = this.token;
    this.budgetTimer = this.deps.time.setTimer(() => {
      this.budgetTimer = null;
      if (token !== this.token || !this.owns || this.idle) return;
      this.budgetSkips += 1;
      this.skip();
    }, HUMAN_TURN_BUDGET_MS);
  }

  /** Skip everything: drop the queue and show the official view at once (owner only). */
  skip(): void {
    if (this.disposed) return;
    this.token += 1;
    this.clearTimer();
    this.clearBudget();
    this.running = false;
    this.effects = [];
    this.fresh = [];
    this.casts.clear();
    if (this.owns) {
      this.deps.presentation.getState().skip(this.guard());
      this.tail = unitsOf(this.deps.view.getState().view);
    }
  }

  /**
   * F03: the rendering layer could not animate (WAAPI missing or throwing, FX error). Only for
   * this director's stream and owner: skip and apply the rest without animation.
   */
  renderFailed(stream: string, owner: number): void {
    if (stream !== this.stream || owner !== this.owner || !this.owns) return;
    this.failures += 1;
    this.renderDisabled = true;
    this.skip();
  }

  /** Clean only this director's own timers, subscriptions and private data. */
  dispose(): void {
    if (this.disposed) return;
    const owned = this.owns;
    this.token += 1;
    this.clearTimer();
    this.clearBudget();
    this.effects = [];
    this.fresh = [];
    this.casts.clear();
    this.running = false;
    if (owned) this.deps.presentation.getState().skip(this.guard());
    this.disposed = true;
    this.unsubscribe();
    this.unsubscribeSpeed();
  }

  // ------------------------------------------------------------------ playback

  private speed(): AnimationSpeed {
    return this.deps.presentation.getState().speed;
  }

  /** Extra factor when the player is waiting for old animations (never slower than 1×). */
  private catchUp(): number {
    const q = this.deps.presentation.getState().queue;
    const batches = new Set(q.map((e) => e.batch)).size;
    if (batches > 0 && this.ownTurn()) return 0.35;
    if (batches > 2) return 0.5;
    return 1;
  }

  private takeBatch(): ProjectedEventEntry[] {
    const pres = this.deps.presentation;
    const first = pres.getState().queue[0];
    if (first === undefined) return [];
    const out: ProjectedEventEntry[] = [];
    while (pres.getState().queue[0]?.batch === first.batch) {
      const e = pres.getState().dequeue(this.guard());
      if (e === null) break;
      out.push(e);
    }
    return out;
  }

  private record(steps: readonly TimedStep[]): void {
    this.played.push(...steps);
    const extra = this.played.length - this.historyLimit;
    if (extra > 0) this.played.splice(0, extra);
  }

  private pump(): void {
    if (!this.owns) return;
    const token = this.token;
    try {
      // bound the backlog: the oldest batches are applied instantly (no animation)
      for (;;) {
        const q = this.deps.presentation.getState().queue;
        if (new Set(q.map((e) => e.batch)).size <= MAX_BACKLOG) break;
        const batch = this.takeBatch();
        if (batch.length === 0) break;
        this.tail = reduceAll(this.tail, buildSteps(batch, this.tail, this.viewer));
      }
      const batch = this.takeBatch();
      if (batch.length === 0) {
        this.settle();
        return;
      }
      const steps = buildSteps(batch, this.tail, this.viewer);
      this.shown = this.tail;
      this.tail = reduceAll(this.tail, steps);
      if (this.instant()) {
        this.record(steps);
        this.casts.clear();
        this.pump();
        return;
      }
      this.running = true;
      this.runStep(steps, 0, token);
    } catch {
      this.fail();
    }
  }

  private runStep(steps: readonly TimedStep[], i: number, token: number): void {
    if (token !== this.token || !this.owns) return;
    try {
      if (this.instant()) {
        // OFF / hidden / rendering disabled while this batch was playing: finish it at once
        this.record(steps.slice(i));
        this.running = false;
        this.effects = [];
        this.pump();
        return;
      }
      const ts = steps[i];
      if (ts === undefined) {
        // batch done: let the last effects finish (bounded), then the next batch
        const now = this.deps.time.now();
        const end = Math.max(now, ...this.effects.map((e) => e.startedAt + e.durationMs));
        this.after(Math.min(end - now, 160), token, () => {
          this.running = false;
          this.pump();
        });
        return;
      }
      const t = stepTiming(ts.step, this.speed());
      const k = this.catchUp();
      this.shown = reduceStep(this.shown, ts.step);
      this.record([ts]);
      if (ts.step.kind === 'DRAW' && ts.step.cardIds.length > 0) this.fresh = [...ts.step.cardIds];
      if (t.showMs > 0) {
        this.effectSeq += 1;
        const now = this.deps.time.now();
        let origin: CastOrigin | null = null;
        if (ts.step.kind === 'CAST' && ts.step.cardInstanceId !== null) {
          const c = this.casts.get(ts.step.cardInstanceId);
          this.casts.delete(ts.step.cardInstanceId);
          if (c !== undefined && now - c.at <= CAST_ORIGIN_TTL_MS) origin = c;
        }
        this.effects.push({
          id: this.effectSeq,
          step: ts.step,
          startedAt: now,
          durationMs: Math.max(1, Math.round(t.showMs * k)),
          fromRect: origin?.rect ?? null,
          fromViewport: origin?.viewport ?? null,
        });
      }
      this.publish();
      this.after(Math.round(t.blockMs * k), token, () => {
        this.runStep(steps, i + 1, token);
      });
    } catch {
      this.fail();
    }
  }

  private publish(): void {
    const now = this.deps.time.now();
    this.effects = this.effects.filter((e) => e.startedAt + e.durationMs > now);
    const hidden = this.effects.map(hiddenBy).filter((x): x is string => x !== null);
    this.deps.presentation.getState().setBoard(this.guard(), {
      units: this.shown,
      hidden,
      effects: [...this.effects],
      freshCards: this.fresh,
    });
  }

  private after(ms: number, token: number, fn: () => void): void {
    this.clearTimer();
    if (ms <= 0) {
      fn();
      return;
    }
    this.timer = this.deps.time.setTimer(() => {
      this.timer = null;
      if (token !== this.token || !this.owns) return;
      fn();
    }, ms);
  }

  private settle(): void {
    this.running = false;
    this.effects = [];
    this.fresh = [];
    this.clearBudget();
    if (!this.owns) return;
    this.tail = unitsOf(this.deps.view.getState().view);
    this.deps.presentation.getState().setBoard(this.guard(), null);
  }

  /** Any error while playing: never block the game — drop the animation, show the truth. */
  private fail(): void {
    this.failures += 1;
    this.skip();
  }

  private clearTimer(): void {
    if (this.timer !== null) this.deps.time.clearTimer(this.timer);
    this.timer = null;
  }

  private clearBudget(): void {
    if (this.budgetTimer !== null) this.deps.time.clearTimer(this.budgetTimer);
    this.budgetTimer = null;
  }
}

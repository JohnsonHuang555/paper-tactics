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
  type TimedStep,
} from './animation-timeline';

export interface StepTiming {
  /** How long the queue waits before the next step starts. */
  readonly blockMs: number;
  /** How long the step's effect stays visible (may overlap the next steps). */
  readonly showMs: number;
}

const NONE: StepTiming = { blockMs: 0, showMs: 0 };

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
      return step.style === 'ARROW'
        ? { blockMs: 300, showMs: 420 }
        : step.style === 'CHARGE'
          ? { blockMs: 240, showMs: 460 }
          : { blockMs: 160, showMs: 320 };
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

export interface DirectorDeps {
  readonly time: Clock & Scheduler;
  readonly view: MatchViewStore;
  readonly presentation: PresentationStore;
  /** runtime.getEvents for the bound viewer (projected events only). */
  readonly events: (viewer: ViewerKey, afterSeq: number) => readonly ProjectedEventEntry[];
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
  private token = 0;
  private disposed = false;
  private running = false;
  private timer: TimerHandle | null = null;
  /** Units at the end of everything queued so far (start of the next batch). */
  private tail: readonly ViewUnit[];
  /** Units currently shown by the playing batch. */
  private shown: readonly ViewUnit[] = [];
  private effects: ActiveEffect[] = [];
  private fresh: string[] = [];
  private effectSeq = 0;
  private readonly casts = new Map<string, ScreenRect>();
  private readonly unsubscribe: () => void;
  /** Steps played (tests / diagnostics). */
  readonly played: TimedStep[] = [];
  failures = 0;

  constructor(private readonly deps: DirectorDeps) {
    const s = deps.view.getState();
    this.stream = s.eventStream;
    this.viewer = s.viewer;
    this.tail = unitsOf(s.view);
    // history up to now is never animated (no replay on (re)subscribe / Strict Mode remount)
    deps.presentation.getState().markThrough(this.stream, s.lastEventSeq);
    this.unsubscribe = deps.view.subscribe(() => {
      this.ingest();
    });
  }

  /** Remember where an own card was in the hand right before it is submitted. */
  noteCast(cardInstanceId: string, rect: ScreenRect | null): void {
    if (rect !== null) this.casts.set(cardInstanceId, rect);
  }

  get idle(): boolean {
    return !this.running && this.deps.presentation.getState().queue.length === 0;
  }

  /** A new snapshot of the bound stream: queue its new events (exactly once) and play. */
  ingest(): void {
    if (this.disposed) return;
    const s = this.deps.view.getState();
    if (s.eventStream !== this.stream || s.viewer !== this.viewer) return; // old stream: ignore
    const pres = this.deps.presentation.getState();
    if (pres.stream !== this.stream) return;
    const fresh = this.deps.events(this.viewer, pres.queuedThrough);
    if (fresh.length > 0) pres.enqueue(fresh, null, this.stream);
    if (this.running) return;
    if (this.deps.presentation.getState().queue.length === 0) {
      this.tail = unitsOf(s.view);
      return;
    }
    this.pump();
  }

  /** Skip everything: drop the queue and show the official view at once. */
  skip(): void {
    if (this.disposed) return;
    this.token += 1;
    this.clearTimer();
    this.running = false;
    this.effects = [];
    this.fresh = [];
    this.deps.presentation.getState().skip();
    this.tail = unitsOf(this.deps.view.getState().view);
  }

  dispose(): void {
    if (this.disposed) return;
    this.skip();
    this.disposed = true;
    this.unsubscribe();
  }

  // ------------------------------------------------------------------ playback

  private speed(): AnimationSpeed {
    return this.deps.presentation.getState().speed;
  }

  /** Extra factor when the player is waiting for old animations (never slower than 1×). */
  private catchUp(): number {
    const q = this.deps.presentation.getState().queue;
    const batches = new Set(q.map((e) => e.batch)).size;
    const v = this.deps.view.getState();
    const ownTurn =
      v.awaiting.kind === 'HUMAN' &&
      this.viewer !== 'SPECTATOR' &&
      v.awaiting.seats.includes(this.viewer);
    if (batches > 0 && ownTurn) return 0.35;
    if (batches > 2) return 0.5;
    return 1;
  }

  private takeBatch(): ProjectedEventEntry[] {
    const st = this.deps.presentation.getState();
    const first = st.queue[0];
    if (first === undefined) return [];
    const out: ProjectedEventEntry[] = [];
    while (this.deps.presentation.getState().queue[0]?.batch === first.batch) {
      const e = this.deps.presentation.getState().dequeue();
      if (e === null) break;
      out.push(e);
    }
    return out;
  }

  private pump(): void {
    if (this.disposed) return;
    const token = this.token;
    try {
      // bound the backlog: the oldest batches are applied instantly (no animation)
      for (;;) {
        const q = this.deps.presentation.getState().queue;
        if (new Set(q.map((e) => e.batch)).size <= MAX_BACKLOG) break;
        const batch = this.takeBatch();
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
      if (this.speed() === 'OFF') {
        this.played.push(...steps);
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
    if (token !== this.token || this.disposed) return;
    try {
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
      this.played.push(ts);
      if (ts.step.kind === 'DRAW' && ts.step.cardIds.length > 0) this.fresh = [...ts.step.cardIds];
      if (t.showMs > 0) {
        this.effectSeq += 1;
        const fromRect =
          ts.step.kind === 'CAST' && ts.step.cardInstanceId !== null
            ? (this.casts.get(ts.step.cardInstanceId) ?? null)
            : null;
        if (ts.step.kind === 'CAST' && ts.step.cardInstanceId !== null)
          this.casts.delete(ts.step.cardInstanceId);
        this.effects.push({
          id: this.effectSeq,
          step: ts.step,
          startedAt: this.deps.time.now(),
          durationMs: Math.max(1, Math.round(t.showMs * k)),
          fromRect,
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
    this.deps.presentation.getState().setBoard(this.stream, {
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
      if (token !== this.token || this.disposed) return;
      fn();
    }, ms);
  }

  private settle(): void {
    this.running = false;
    this.effects = [];
    this.fresh = [];
    this.tail = unitsOf(this.deps.view.getState().view);
    this.deps.presentation.getState().setBoard(this.stream, null);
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
}

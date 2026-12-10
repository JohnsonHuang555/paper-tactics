/**
 * Deadline timer (Phase 3A). The source of truth is an absolute DEADLINE on the injected
 * monotonic clock — never a per-second countdown. Remaining time is always
 * `deadlineAt − clock.now()`.
 *
 * Guarantees:
 * - at most one live deadline; replacing / clearing it invalidates the scheduled callback
 *   (generation check), so a stale callback can never fire a command;
 * - each deadline fires at most once (`fired`), whatever calls `check()`;
 * - a callback that arrives early (some hosts) re-arms; one that arrives late (background
 *   tab) fires immediately. Hosts also call `check()` on visibility change and before every
 *   player action, so throttled timers never silently extend a limited deadline;
 * - `dispose()` clears the scheduled callback and refuses every later call.
 */
import type { Clock, Scheduler, TimerHandle } from './time-source';

export type DeadlineKind = 'DEPLOYMENT' | 'REVEAL' | 'TURN';

export interface DeadlineSpec<C> {
  readonly kind: DeadlineKind;
  /** Identity of the period (e.g. `turn:7:1`). Same key = same deadline (ACTION → DISCARD). */
  readonly key: string;
  readonly durationMs: number;
  /** System command to submit when the deadline passes. */
  readonly command: C;
}

export interface ActiveDeadline<C> extends DeadlineSpec<C> {
  readonly startedAt: number;
  readonly deadlineAt: number;
}

export class TimerController<C> {
  private current: ActiveDeadline<C> | null = null;
  private handle: TimerHandle | null = null;
  private generation = 0;
  private fired = false;
  private disposed = false;

  constructor(
    private readonly time: Clock & Scheduler,
    private readonly onExpire: (deadline: ActiveDeadline<C>) => void,
  ) {}

  get deadline(): ActiveDeadline<C> | null {
    return this.current;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Remaining ms of the live deadline (0 once passed), or null when there is none. */
  remainingMs(): number | null {
    if (this.current === null) return null;
    return Math.max(0, this.current.deadlineAt - this.time.now());
  }

  /**
   * Make `spec` the live deadline. Same key as the live one → unchanged (the period continues,
   * e.g. ACTION → DISCARD of the same turn); a new key starts a new period now; null clears.
   */
  sync(spec: DeadlineSpec<C> | null): void {
    if (this.disposed) return;
    if (spec !== null && this.current !== null && spec.key === this.current.key) return;
    this.clearScheduled();
    this.fired = false;
    if (spec === null) {
      this.current = null;
      return;
    }
    const startedAt = this.time.now();
    this.current = { ...spec, startedAt, deadlineAt: startedAt + spec.durationMs };
    this.arm();
  }

  /** Fire now if the live deadline has passed (exactly once). Returns true when it fired. */
  check(): boolean {
    if (this.disposed || this.current === null || this.fired) return false;
    if (this.time.now() < this.current.deadlineAt) return false;
    this.fired = true;
    this.clearScheduled();
    this.onExpire(this.current);
    return true;
  }

  dispose(): void {
    this.clearScheduled();
    this.current = null;
    this.disposed = true;
  }

  private arm(): void {
    const d = this.current;
    if (d === null) return;
    const gen = this.generation;
    this.handle = this.time.setTimer(
      () => {
        if (gen !== this.generation || this.disposed) return; // stale callback
        this.handle = null;
        if (!this.check() && !this.fired && this.current === d) this.arm(); // early wake-up
      },
      // ≥ 1 ms so an early wake-up can never spin in a 0-delay loop
      Math.max(1, d.deadlineAt - this.time.now()),
    );
  }

  private clearScheduled(): void {
    this.generation += 1;
    if (this.handle !== null) this.time.clearTimer(this.handle);
    this.handle = null;
  }
}

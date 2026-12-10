/**
 * Injected time (Phase 3A). The runtime never reads a platform clock or calls a platform
 * timer itself: the browser host passes a monotonic clock + timers
 * (src/features/match/browser/browser-time-source.ts), tests pass a manual clock.
 */
export interface Clock {
  /** Monotonic milliseconds. Only differences matter. */
  now(): number;
}

export type TimerHandle = number | object;

export interface Scheduler {
  /** Run `callback` once after about `delayMs`. It may run LATE (background tabs) — never trust it alone. */
  setTimer(callback: () => void, delayMs: number): TimerHandle;
  clearTimer(handle: TimerHandle): void;
}

export interface TimeSource extends Clock, Scheduler {}

/**
 * Deterministic time source for tests and headless hosts: time moves only through
 * `advance` / `set`; due timers run in deadline order. `delayCallbacks` simulates a
 * throttled background tab (time passes, callbacks do not run).
 */
export class ManualTimeSource implements TimeSource {
  private t: number;
  private seq = 0;
  private readonly timers = new Map<number, { at: number; cb: () => void; order: number }>();
  /** When true, `advance` moves the clock but runs no callback (throttled background tab). */
  delayCallbacks = false;

  constructor(start = 0) {
    this.t = start;
  }

  now(): number {
    return this.t;
  }

  setTimer(callback: () => void, delayMs: number): TimerHandle {
    this.seq += 1;
    this.timers.set(this.seq, { at: this.t + Math.max(0, delayMs), cb: callback, order: this.seq });
    return this.seq;
  }

  clearTimer(handle: TimerHandle): void {
    if (typeof handle === 'number') this.timers.delete(handle);
  }

  /** Pending timer count (tests: proves disposal leaves nothing behind). */
  get pending(): number {
    return this.timers.size;
  }

  /** Move time forward by `ms`, running every timer that becomes due (in order). */
  advance(ms: number): void {
    this.set(this.t + ms);
  }

  set(time: number): void {
    if (time < this.t) throw new RangeError('ManualTimeSource cannot go back in time');
    for (;;) {
      if (this.delayCallbacks) break;
      let next: [number, { at: number; cb: () => void; order: number }] | null = null;
      for (const e of this.timers) {
        if (e[1].at > time) continue;
        if (
          next === null ||
          e[1].at < next[1].at ||
          (e[1].at === next[1].at && e[1].order < next[1].order)
        )
          next = e;
      }
      if (next === null) break;
      this.timers.delete(next[0]);
      this.t = Math.max(this.t, next[1].at);
      next[1].cb();
    }
    this.t = time;
  }

  /** Run timers that are already due (e.g. after re-enabling callbacks). */
  flush(): void {
    this.set(this.t);
  }
}

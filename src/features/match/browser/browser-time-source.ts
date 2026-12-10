/**
 * Browser time source: monotonic `performance.now()` + window timers. Background tabs may
 * delay the timers — the runtime never relies on them alone (deadline checks on every
 * action and on visibility change, see TimerController).
 */
import type { TimeSource, TimerHandle } from '../runtime/time-source';

export const browserTimeSource: TimeSource = {
  now: () => performance.now(),
  setTimer: (callback, delayMs): TimerHandle => window.setTimeout(callback, delayMs),
  clearTimer: (handle) => {
    if (typeof handle === 'number') window.clearTimeout(handle);
  },
};

/** uint32 entropy for seeds / match ids (never Math.random). */
export function browserEntropy(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] ?? 0;
}

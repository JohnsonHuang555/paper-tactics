/** Phase 3A: deadline timer — fake clock, stale callbacks, exactly-once, throttled tabs, disposal. */
import { describe, expect, it } from 'vitest';
import { TimerController } from '../../../src/features/match/runtime/timer-controller';
import { ManualTimeSource } from '../../../src/features/match/runtime/time-source';

const spec = (key: string, durationMs = 1_000) => ({
  kind: 'TURN' as const,
  key,
  durationMs,
  command: key,
});

function make() {
  const time = new ManualTimeSource(500);
  const fired: string[] = [];
  const t = new TimerController<string>(time, (d) => fired.push(d.command));
  return { time, fired, t };
}

describe('TimerController', () => {
  it('deadline = start + duration; remaining is computed from the clock, never counted down', () => {
    const { time, t } = make();
    t.sync(spec('a', 45_000));
    expect(t.deadline).toMatchObject({ startedAt: 500, deadlineAt: 45_500, durationMs: 45_000 });
    time.advance(10_000);
    expect(t.remainingMs()).toBe(35_000);
    time.advance(100_000);
    expect(t.remainingMs()).toBe(0);
    t.sync(null);
    expect(t.remainingMs()).toBeNull();
  });

  it('fires exactly once at the deadline (inclusive); further checks are no-ops', () => {
    const { time, fired, t } = make();
    t.sync(spec('a'));
    time.advance(999);
    expect(fired).toEqual([]);
    time.advance(1);
    expect(fired).toEqual(['a']);
    expect(t.check()).toBe(false);
    time.advance(5_000);
    expect(fired).toEqual(['a']);
    expect(time.pending).toBe(0);
  });

  it('same key keeps the deadline (ACTION → DISCARD); a new key restarts; stale callbacks never fire', () => {
    const { time, fired, t } = make();
    t.sync(spec('turn:1'));
    time.advance(600);
    t.sync(spec('turn:1')); // same period
    expect(t.deadline?.deadlineAt).toBe(1_500);
    t.sync(spec('turn:2')); // new period starts now
    expect(t.deadline?.deadlineAt).toBe(2_100);
    expect(time.pending).toBe(1); // the old callback was cleared
    time.advance(500); // old deadline (1 500) passes: nothing
    expect(fired).toEqual([]);
    time.advance(500);
    expect(fired).toEqual(['turn:2']);
  });

  it('an early wake-up re-arms; a late (throttled) one fires immediately', () => {
    const time = new ManualTimeSource(0);
    const fired: string[] = [];
    // scheduler that wakes 300 ms early
    const early = {
      now: () => time.now(),
      setTimer: (cb: () => void, ms: number) => time.setTimer(cb, Math.max(1, ms - 300)),
      clearTimer: (h: number | object) => {
        time.clearTimer(h);
      },
    };
    const t = new TimerController<string>(early, (d) => fired.push(d.command));
    t.sync(spec('a'));
    time.advance(700); // woke early at 700: no fire, re-armed
    expect(fired).toEqual([]);
    time.advance(300);
    expect(fired).toEqual(['a']);
  });

  it('background tab: callbacks delayed, the deadline is NOT extended — check() fires at once', () => {
    const { time, fired, t } = make();
    t.sync(spec('a', 45_000));
    time.delayCallbacks = true;
    time.advance(60_000);
    expect(fired).toEqual([]); // the throttled callback has not run…
    expect(t.remainingMs()).toBe(0); // …but the deadline has passed
    expect(t.check()).toBe(true); // a host poll / player action fires it now
    expect(fired).toEqual(['a']);
    time.delayCallbacks = false;
    time.flush(); // the late callback is now stale
    expect(fired).toEqual(['a']);
  });

  it('dispose clears the scheduled callback and ignores everything after', () => {
    const { time, fired, t } = make();
    t.sync(spec('a'));
    t.dispose();
    expect(time.pending).toBe(0);
    time.advance(10_000);
    t.sync(spec('b'));
    expect(t.check()).toBe(false);
    expect(t.deadline).toBeNull();
    expect(t.isDisposed).toBe(true);
    expect(fired).toEqual([]);
  });
});

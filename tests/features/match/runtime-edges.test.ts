/** Phase 3A runtime edge paths: AI failures / illegal AI output, re-entrancy, idle queries, runners, clock. */
import { describe, expect, it } from 'vitest';
import type {
  AiDecisionRequest,
  AiDecisionResponse,
  AiRunner,
} from '../../../src/features/match/runtime/ai-runner';
import { decide, InlineAiRunner } from '../../../src/features/match/runtime/ai-runner';
import { ManualTimeSource } from '../../../src/features/match/runtime/time-source';
import {
  activeSeat,
  deploy,
  expectOk,
  hotSeatBattle,
  isBattle,
  ManualAiRunner,
  SEEDS,
  setup,
} from './runtime-helpers';

/** Runner that answers immediately with a scripted response. */
class ScriptedRunner implements AiRunner {
  constructor(private readonly answer: (req: AiDecisionRequest) => AiDecisionResponse) {}
  calls = 0;
  request(req: AiDecisionRequest, onResult: (res: AiDecisionResponse) => void): void {
    this.calls += 1;
    if (this.calls < 50) onResult(this.answer(req));
  }
  cancel(): void {}
  dispose(): void {}
}

describe('AI failures never stall the match', () => {
  it('AI cannot decide → deterministic fallback (auto-complete, then lock)', () => {
    const t = setup({
      aiRunner: new ScriptedRunner((req) => ({
        requestId: req.requestId,
        ok: false,
        reason: 'INVALID_CONFIG',
        nextRandomState: req.randomState,
      })),
    });
    t.ctrl.startMatch({ seeds: SEEDS });
    expect(t.ctrl.getSnapshot(0).view).toMatchObject({
      phase: 'DEPLOYMENT',
      locked: [false, true],
    });
  });

  it('an illegal AI action is rejected by the engine and replaced by the fallback', () => {
    const t = setup({
      aiRunner: new ScriptedRunner((req) => ({
        requestId: req.requestId,
        ok: true,
        action: { type: 'PLACE_UNIT', seat: 1, unitType: 'KING', position: { x: 99, y: 99 } },
        nextRandomState: req.randomState,
      })),
    });
    t.ctrl.startMatch({ seeds: SEEDS });
    expect(t.ctrl.getSnapshot(0).view).toMatchObject({ locked: [false, true] });
  });

  it('a human edit while the AI thinks does not start a second AI request', () => {
    const ai = new ManualAiRunner();
    const t = setup({ aiRunner: ai });
    t.ctrl.startMatch({ seeds: SEEDS });
    expectOk(
      t.ctrl.submitAction(0, { type: 'APPLY_FORMATION_PRESET', seat: 0, presetId: 'BALANCED' }),
    );
    expect(ai.requests).toHaveLength(1);
    expectOk(t.ctrl.submitAction(0, { type: 'LOCK_DEPLOYMENT', seat: 0 }));
    expect(t.ctrl.getSnapshot(0).awaiting).toEqual({ kind: 'AI', seat: 1 });
  });

  it('AI on seat 0: the human plays seat 1', () => {
    const t = setup();
    t.ctrl.startMatch({ seeds: SEEDS, ai: { seat: 0, profileId: 'BASELINE_1D1B' } });
    t.time.flush();
    expect(t.ctrl.getSnapshot(1).humanSeats).toEqual([1]);
    deploy(t.ctrl, 1);
    t.time.advance(3_000);
    t.time.flush();
    const v = t.ctrl.getSnapshot(1).view;
    expect(isBattle(v) && v.turn.activeSeat).toBe(1); // the AI turn (if first) was already played
  });
});

describe('controller edges', () => {
  it('a listener may submit during a notification (no recursion; one more round afterwards)', () => {
    const t = hotSeatBattle();
    const seat = activeSeat(t.ctrl);
    let calls = 0;
    let submitted = false;
    t.ctrl.subscribe(() => {
      calls += 1;
      if (!submitted) {
        submitted = true;
        expectOk(t.ctrl.submitAction(seat, { type: 'END_TURN', seat }));
      }
    });
    const mv = t.ctrl.getLegalActions(seat).find((a) => a.type === 'BASIC_MOVE');
    if (mv === undefined) throw new Error('fixture');
    expectOk(t.ctrl.submitAction(seat, mv));
    // no recursion, but a second round after the nested change (3A.1: never left stale)
    expect(calls).toBe(2);
    expect(activeSeat(t.ctrl)).not.toBe(seat);
    expect(t.ctrl.getSnapshot(seat).revision).toBeGreaterThan(0);
  });

  it('idle / non-battle queries answer empty; reset / start after dispose are refused', () => {
    const t = setup();
    expect(t.ctrl.getEvents(0)).toEqual([]);
    expect(t.ctrl.getNextCardChoices(0, 'x', 'GENERIC')).toEqual({ choices: [], canFinish: false });
    t.ctrl.startMatch({ seeds: SEEDS });
    expect(t.ctrl.getNextCardChoices(0, 'x', 'GENERIC')).toEqual({ choices: [], canFinish: false });
    expect(t.ctrl.now()).toBe(t.time.now());
    expect(t.ctrl.isDisposed).toBe(false);
    t.ctrl.dispose();
    expect(t.ctrl.isDisposed).toBe(true);
    expect(t.ctrl.resetMatch()).toEqual({ ok: false, issues: ['runtime is disposed'] });
    expect(t.ctrl.getEvents(1)).toEqual([]);
  });

  it('hot-seat deployment: both seats are awaited until they lock', () => {
    const t = setup();
    t.ctrl.startMatch({ mode: 'HOT_SEAT', seeds: SEEDS });
    expect(t.ctrl.getSnapshot(0).awaiting).toEqual({ kind: 'HUMAN', seats: [0, 1] });
    deploy(t.ctrl, 1);
    expect(t.ctrl.getSnapshot(0).awaiting).toEqual({ kind: 'HUMAN', seats: [0] });
    expect(t.ctrl.getLegalActions(1)).toEqual([]); // locked seat has nothing to do
  });
});

describe('runners and clock', () => {
  it('InlineAiRunner: deferred, cancellable, disposable', () => {
    const time = new ManualTimeSource();
    const runner = new InlineAiRunner(time, 100);
    const ai = new ManualAiRunner();
    const t = setup({ aiRunner: ai });
    t.ctrl.startMatch({ seeds: SEEDS });
    const req = ai.requests[0]?.req;
    if (req === undefined) throw new Error('request');
    const got: AiDecisionResponse[] = [];
    runner.request(req, (r) => got.push(r));
    runner.request({ ...req, requestId: 99 }, (r) => got.push(r));
    expect(runner.pendingCount).toBe(2);
    runner.cancel(99);
    runner.cancel(12345); // unknown id: no-op
    time.advance(99);
    expect(got).toEqual([]);
    time.advance(1);
    expect(got).toEqual([decide(req)]);
    runner.request(req, (r) => got.push(r));
    runner.dispose();
    runner.request(req, (r) => got.push(r)); // ignored after dispose
    time.advance(1_000);
    expect(got).toHaveLength(1);
    expect(time.pending).toBe(0);
  });

  it('ManualTimeSource runs due timers in order and never goes back', () => {
    const time = new ManualTimeSource(10);
    const order: string[] = [];
    time.setTimer(() => order.push('b'), 5);
    time.setTimer(() => order.push('a'), 2);
    time.setTimer(() => order.push('c'), 5);
    time.advance(5);
    expect(order).toEqual(['a', 'b', 'c']);
    expect(() => {
      time.set(0);
    }).toThrow(RangeError);
    const h = time.setTimer(() => order.push('x'), 1);
    time.clearTimer(h);
    time.clearTimer({});
    time.advance(5);
    expect(order).toEqual(['a', 'b', 'c']);
  });
});

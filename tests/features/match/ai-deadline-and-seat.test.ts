/**
 * Phase 3A.1 F01 (AI obeys the deadline) and F04 (AI action seat validation), fake clock +
 * a manual AI runner that answers when the test says so.
 */
import { describe, expect, it } from 'vitest';
import type { Seat } from '../../../src/game/domain/unit';
import {
  activeSeat,
  deploy,
  expectOk,
  isBattle,
  ManualAiRunner,
  SEEDS,
  setup,
} from './runtime-helpers';

type TurnTime = { kind: 'UNLIMITED' } | { kind: 'SECONDS'; seconds: number };

/** PLAYER_VS_AI (AI seat 1) in battle, with the AI's turn pending (unanswered request). */
function aiTurn(turnTime: TurnTime = { kind: 'SECONDS', seconds: 45 }) {
  const ai = new ManualAiRunner();
  const t = setup({ aiRunner: ai, dev: true });
  t.ctrl.startMatch({ seeds: SEEDS, turnTime });
  ai.drain(); // AI deploys + locks
  deploy(t.ctrl, 0);
  t.time.advance(3_000); // reveal
  if (activeSeat(t.ctrl) === 0) endHumanTurn(t.ctrl);
  const req = ai.requests[ai.last];
  if (req === undefined) throw new Error('no AI request');
  return { ...t, ai, req, index: ai.last };
}
/** Human (seat 0) ends its turn, discarding if the hand is over the limit. */
function endHumanTurn(ctrl: ReturnType<typeof setup>['ctrl']): void {
  expectOk(ctrl.submitAction(0, { type: 'END_TURN', seat: 0 }));
  const discard = ctrl.getLegalActions(0).find((a) => a.type === 'SELECT_DISCARDS');
  if (discard !== undefined) expectOk(ctrl.submitAction(0, discard));
  expect(activeSeat(ctrl)).toBe(1);
}
const timedOut = (ctrl: ReturnType<typeof setup>['ctrl'], seat: Seat) =>
  ctrl.getEvents(0).filter((e) => e.event.type === 'TURN_TIMED_OUT' && e.event.seat === seat)
    .length;
const aiSpent = (ctrl: ReturnType<typeof setup>['ctrl']) =>
  ctrl.getEvents(0).filter((e) => e.event.type === 'AP_SPENT' && e.event.seat === 1).length;

describe('F01 — AI results obey the same deadline as human actions', () => {
  it('before the deadline: applied normally', () => {
    const t = aiTurn();
    const before = aiSpent(t.ctrl);
    t.time.advance(10_000);
    const n = t.ai.requests.length;
    t.ai.answer(t.index);
    const d = t.ctrl.getDevDiagnostics();
    expect(d?.staleAiResults).toBe(0);
    // the AI acted: either it spent AP or ended its turn — in both cases a new state
    expect(aiSpent(t.ctrl) > before || activeSeat(t.ctrl) === 0 || t.ai.requests.length > n).toBe(
      true,
    );
  });

  for (const [label, offset] of [
    ['exactly at the deadline', 0],
    ['after the deadline', 7_000],
  ] as const) {
    it(`${label} with a throttled timer: formal timeout first, the AI result is dropped`, () => {
      const t = aiTurn();
      const deadline = t.ctrl.getSnapshot(0).timer?.deadlineAt ?? 0;
      const spent = aiSpent(t.ctrl);
      t.time.delayCallbacks = true; // background tab: the timer callback has not run
      t.time.set(deadline + offset);
      expect(timedOut(t.ctrl, 1)).toBe(0);
      t.ai.answer(t.index);
      expect(timedOut(t.ctrl, 1)).toBe(1); // the timeout was applied first…
      expect(aiSpent(t.ctrl)).toBe(spent); // …and the late AI action changed nothing
      expect(activeSeat(t.ctrl)).toBe(0);
      expect(t.ctrl.getDevDiagnostics()?.staleAiResults).toBe(1);
      t.time.delayCallbacks = false;
      t.time.flush();
      expect(timedOut(t.ctrl, 1)).toBe(1); // the late callback is stale
    });
  }

  it('a dropped result does not advance the agent RNG and cannot act on the next AI turn', () => {
    const t = aiTurn();
    const deadline = t.ctrl.getSnapshot(0).timer?.deadlineAt ?? 0;
    t.time.delayCallbacks = true;
    t.time.set(deadline);
    t.ai.answer(t.index); // dropped
    t.time.delayCallbacks = false;
    endHumanTurn(t.ctrl);
    const next = t.ai.requests[t.ai.last];
    expect(next?.req.requestId).not.toBe(t.req.req.requestId);
    // same agent RNG as the dropped request had: the late result never consumed it
    expect(next?.req.randomState).toEqual(t.req.req.randomState);
    const spent = aiSpent(t.ctrl);
    t.ai.answer(t.index); // the old answer again, now during the NEXT AI turn
    expect(aiSpent(t.ctrl)).toBe(spent);
    expect(t.ctrl.getDevDiagnostics()?.staleAiResults).toBe(2);
    t.ai.answer(t.ai.last); // the current one works
    expect(t.ctrl.getDevDiagnostics()?.staleAiResults).toBe(2);
  });

  it('deployment deadline: an AI answer after 60 s is dropped; auto-complete wins', () => {
    const ai = new ManualAiRunner();
    const t = setup({ aiRunner: ai, dev: true });
    t.ctrl.startMatch({ seeds: SEEDS });
    t.time.delayCallbacks = true;
    t.time.set(t.time.now() + 60_000);
    ai.answer(0);
    expect(t.ctrl.getSnapshot(0).view?.phase).toBe('REVEAL'); // DEPLOYMENT_TIMEOUT applied
    expect(t.ctrl.getDevDiagnostics()?.staleAiResults).toBe(1);
  });

  it('不限時: the AI may answer at any time', () => {
    const t = aiTurn({ kind: 'UNLIMITED' });
    t.time.advance(10 * 3_600_000);
    t.ai.drain();
    expect(t.ctrl.getDevDiagnostics()?.staleAiResults).toBe(0);
    expect(timedOut(t.ctrl, 1)).toBe(0);
    expect(activeSeat(t.ctrl)).toBe(0); // the AI finished its turn
  });
});

describe('F04 — the AI may only act for its own seat', () => {
  function deploying() {
    const ai = new ManualAiRunner();
    const t = setup({ aiRunner: ai, dev: true });
    t.ctrl.startMatch({ seeds: SEEDS });
    expectOk(
      t.ctrl.submitAction(0, { type: 'APPLY_FORMATION_PRESET', seat: 0, presetId: 'DEFENSIVE' }),
    );
    return { ...t, ai, human: () => JSON.stringify(t.ctrl.getSnapshot(0).view) };
  }

  for (const [name, action] of [
    ['PLACE_UNIT', { type: 'PLACE_UNIT', seat: 0, unitType: 'ARCHER', position: { x: 0, y: 1 } }],
    ['CLEAR_DEPLOYMENT', { type: 'CLEAR_DEPLOYMENT', seat: 0 }],
    ['LOCK_DEPLOYMENT', { type: 'LOCK_DEPLOYMENT', seat: 0 }],
    ['SURRENDER', { type: 'SURRENDER', seat: 0 }],
  ] as const) {
    it(`deployment: an AI ${name} for the human seat is never applied (fallback instead)`, () => {
      const t = deploying();
      const before = t.human();
      t.ai.respond(0, action);
      expect(t.human()).toBe(before); // the human army / lock / status is untouched
      expect(t.ctrl.getSnapshot(0).status).toBe('RUNNING');
      expect(t.ctrl.getDevDiagnostics()?.rejectedAiActions).toBe(1);
      t.ai.drain(); // the AI's own legal fallback / decisions continue
      expect(t.ctrl.getSnapshot(0).view).toMatchObject({ locked: [false, true] });
    });
  }

  it('battle: an AI SURRENDER for the human seat never ends the game for the human', () => {
    const t = aiTurn();
    const v = t.ctrl.getSnapshot(0).view;
    const ap = isBattle(v) ? v.turn.actionPoints : -1;
    t.ai.respond(t.index, { type: 'SURRENDER', seat: 0 });
    expect(t.ctrl.getSnapshot(0).status).toBe('RUNNING');
    expect(t.ctrl.getEvents(0).some((e) => e.event.type === 'PLAYER_SURRENDERED')).toBe(false);
    expect(t.ctrl.getDevDiagnostics()?.rejectedAiActions).toBe(1);
    expect(ap).toBeGreaterThanOrEqual(0);
    t.ai.drain(); // fallback = the AI's own END_TURN (+ its own discard if needed)
    expect(activeSeat(t.ctrl)).toBe(0);
  });

  it('an illegal or malformed AI action falls back; a normal one is unaffected', () => {
    const t = aiTurn();
    t.ai.respond(t.index, {
      type: 'BASIC_MOVE',
      seat: 1,
      unitId: 'nope',
      destination: { x: 9, y: 9 },
    });
    expect(t.ctrl.getDevDiagnostics()?.rejectedAiActions).toBe(1);
    t.ai.drain(); // e.g. its own DISCARD after the fallback END_TURN
    expect(activeSeat(t.ctrl)).toBe(0);
    endHumanTurn(t.ctrl);
    t.ai.respond(t.ai.last, 'not an action');
    expect(t.ctrl.getDevDiagnostics()?.rejectedAiActions).toBe(2);
    t.ai.drain();
    endHumanTurn(t.ctrl);
    const spent = aiSpent(t.ctrl);
    t.ai.drain(); // real decisions
    expect(t.ctrl.getDevDiagnostics()?.rejectedAiActions).toBe(2);
    expect(aiSpent(t.ctrl) >= spent).toBe(true);
    expect(activeSeat(t.ctrl)).toBe(0);
  });
});

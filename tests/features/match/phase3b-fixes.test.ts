/**
 * Phase 3B §4: PR #11 P2 findings.
 *  F08 — AI worker responses are fully validated before they reach the agent RNG.
 *  F09 — a submit result never lands in another stream's store (viewer switch / reset).
 *  F10 — the Presentation Store has an explicit active stream that old enqueues cannot switch;
 *        stream ids are unique across runtime instances.
 */
import { describe, expect, it } from 'vitest';
import {
  decide,
  isAiDecisionResponse,
  type AiDecisionRequest,
  type AiDecisionResponse,
} from '../../../src/features/match/runtime/ai-runner';
import { LocalMatchController } from '../../../src/features/match/runtime/local-match-controller';
import { ManualTimeSource } from '../../../src/features/match/runtime/time-source';
import {
  WorkerAiRunner,
  type AiWorkerPort,
} from '../../../src/features/match/runtime/worker-ai-runner';
import type { ProjectedEventEntry } from '../../../src/features/match/runtime/runtime-types';
import { createInteractionStore } from '../../../src/features/match/store/interaction-store';
import {
  bindMatchStores,
  createMatchViewStore,
} from '../../../src/features/match/store/match-view-store';
import { createPresentationStore } from '../../../src/features/match/store/presentation-store';
import {
  activeSeat,
  counterEntropy,
  deploy,
  hotSeatBattle,
  isBattle,
  ManualAiRunner,
  SEEDS,
  setup,
} from './runtime-helpers';

class EchoWorker implements AiWorkerPort {
  readonly posted: AiDecisionRequest[] = [];
  terminated = false;
  /** Transform the real answer before it is "sent" back (null = answer normally). */
  mangle: ((r: AiDecisionResponse) => unknown) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onmessageerror: ((event: unknown) => void) | null = null;
  postMessage(message: AiDecisionRequest): void {
    this.posted.push(message);
    const answer = decide(message);
    const data = this.mangle === null ? answer : this.mangle(answer);
    queueMicrotask(() => this.onmessage?.({ data }));
  }
  terminate(): void {
    this.terminated = true;
  }
}

function realRequest(): AiDecisionRequest {
  const ai = new ManualAiRunner();
  const t = setup({ aiRunner: ai });
  t.ctrl.startMatch({ seeds: SEEDS });
  const r = ai.requests[0]?.req;
  if (r === undefined) throw new Error('request');
  return r;
}

describe('F08 isAiDecisionResponse', () => {
  const ok = decide(realRequest());
  it('accepts a real answer', () => {
    expect(isAiDecisionResponse(ok)).toBe(true);
    expect(
      isAiDecisionResponse({
        requestId: 1,
        ok: false,
        reason: 'NO_ACTION',
        nextRandomState: ok.nextRandomState,
      }),
    ).toBe(true);
  });
  const noRng: Record<string, unknown> = { ...ok };
  delete noRng['nextRandomState'];
  for (const [name, bad] of [
    ['not an object', 42],
    ['array', [ok]],
    ['missing nextRandomState', noRng],
    ['null nextRandomState', { ...ok, nextRandomState: null }],
    ['wrong RNG kind', { ...ok, nextRandomState: { kind: 'MATCH_RNG', state: 1 } }],
    ['bad RNG state', { ...ok, nextRandomState: { kind: 'AGENT_RNG', state: -1.5 } }],
    ['success without action', { requestId: 1, ok: true, nextRandomState: ok.nextRandomState }],
    ['action without type', { ...ok, action: { seat: 1 } }],
    ['action with bad seat', { ...ok, action: { type: 'END_TURN', seat: 2 } }],
    ['failure without reason', { requestId: 1, ok: false, nextRandomState: ok.nextRandomState }],
    ['fractional requestId', { ...ok, requestId: 1.5 }],
    ['ok not boolean', { ...ok, ok: 'yes' }],
  ] as const)
    it(`rejects: ${name}`, () => {
      expect(isAiDecisionResponse(bad)).toBe(false);
    });
});

describe('F08 WorkerAiRunner: malformed answers recover inline, RNG untouched', () => {
  const ok = decide(realRequest());
  for (const [name, mangle] of [
    ['missing nextRandomState', (r: AiDecisionResponse) => ({ ...r, nextRandomState: undefined })],
    ['null nextRandomState', (r: AiDecisionResponse) => ({ ...r, nextRandomState: null })],
    [
      'bad RNG kind',
      (r: AiDecisionResponse) => ({ ...r, nextRandomState: { kind: 'X', state: 1 } }),
    ],
    [
      'bad RNG state',
      (r: AiDecisionResponse) => ({ ...r, nextRandomState: { kind: 'AGENT_RNG', state: 'x' } }),
    ],
    [
      'success without action',
      (r: AiDecisionResponse) => ({
        requestId: r.requestId,
        ok: true,
        nextRandomState: ok.nextRandomState,
      }),
    ],
  ] as const)
    it(`${name} → MALFORMED → inline fallback answers with the real decision`, async () => {
      const time = new ManualTimeSource(0);
      const w = new EchoWorker();
      w.mangle = mangle;
      const runner = new WorkerAiRunner({ time, createWorker: () => w, minDisplayMs: 0 });
      const req = realRequest();
      const got: AiDecisionResponse[] = [];
      runner.request(req, (r) => got.push(r));
      await Promise.resolve();
      expect(runner.failures).toEqual(['MALFORMED']);
      expect(runner.mode).toBe('INLINE');
      time.flush();
      expect(got).toEqual([decide(req)]);
      expect(isAiDecisionResponse(got[0])).toBe(true);
    });

  it('不限時: a worker that always answers malformed never stalls; game equals inline', async () => {
    const run = async (malformed: boolean) => {
      const time = new ManualTimeSource(0);
      const runner = new WorkerAiRunner({
        time,
        minDisplayMs: 0,
        createWorker: () => {
          const w = new EchoWorker();
          if (malformed) w.mangle = (r) => ({ ...r, nextRandomState: null });
          return w;
        },
      });
      const ctrl = new LocalMatchController({
        time,
        entropy: counterEntropy(),
        aiRunner: runner,
        devDiagnostics: true,
      });
      ctrl.startMatch({ seeds: SEEDS, turnTime: { kind: 'UNLIMITED' } });
      const settle = async () => {
        for (let i = 0; i < 60; i += 1) {
          await Promise.resolve();
          time.flush();
        }
      };
      await settle();
      deploy(ctrl, 0);
      time.advance(3_000);
      await settle();
      // play a few human turns: the AI must answer every time
      for (let turn = 0; turn < 3; turn += 1) {
        const v = ctrl.getSnapshot(0).view;
        if (!isBattle(v) || v.result !== null) break;
        if (activeSeat(ctrl) === 0) ctrl.submitAction(0, { type: 'END_TURN', seat: 0 });
        const legal = ctrl.getLegalActions(0);
        const discard = legal.find((a) => a.type === 'SELECT_DISCARDS');
        if (discard !== undefined) ctrl.submitAction(0, discard);
        await settle();
      }
      return { view: JSON.stringify(ctrl.getSnapshot(0).view), diag: ctrl.getDevDiagnostics() };
    };
    const inline = await run(false);
    const bad = await run(true);
    expect(bad.view).toBe(inline.view); // RNG not polluted: identical game
    expect(bad.diag?.rejectedAiActions).toBe(0);
    const v = JSON.parse(bad.view) as { turn: { activeSeat: number; turnNumber: number } };
    expect(v.turn.turnNumber).toBeGreaterThan(3);
  });

  it('controller defence in depth: a malformed answer from ANY runner keeps the RNG and falls back', () => {
    const ai = new ManualAiRunner();
    const t = setup({ aiRunner: ai, dev: true });
    t.ctrl.startMatch({ seeds: SEEDS });
    const r = ai.requests[0];
    if (r === undefined) throw new Error('request');
    r.done({ requestId: r.req.requestId, ok: true, nextRandomState: null } as never);
    expect(t.ctrl.getDevDiagnostics()?.rejectedAiActions).toBe(1);
    // the AI seat moved on through its own safe fallback and asked again from the SAME RNG
    const next = ai.requests[1];
    if (next === undefined) throw new Error('AI stalled');
    expect(next.req.randomState).toEqual(r.req.randomState);
    ai.drain();
    const v = t.ctrl.getSnapshot('SPECTATOR').view;
    expect(v?.phase === 'DEPLOYMENT' ? v.locked[1] : true).toBe(true);
  });
});

function stores() {
  return {
    view: createMatchViewStore(),
    interaction: createInteractionStore(),
    presentation: createPresentationStore(),
  };
}

describe('F09 stale submission results', () => {
  it('viewer switched during submit: the result does not land in the new viewer store', () => {
    const t = hotSeatBattle();
    const st = stores();
    const first = activeSeat(t.ctrl);
    const next = first === 0 ? 1 : 0;
    const b = bindMatchStores(t.ctrl, st, first);
    // hot-seat hand-over reacting synchronously to the runtime notification
    let switched = false;
    const unsub = t.ctrl.subscribe(() => {
      if (!switched) {
        switched = true;
        b.switchViewer(next);
      }
    }, first);
    const r = b.submit({ type: 'END_TURN', seat: first });
    unsub();
    expect(r.status).toBe('ACCEPTED');
    const s = st.view.getState();
    expect(s.viewer).toBe(next);
    expect(s.lastSubmit).toBeNull();
    // nothing of the previous player's private result leaks into the new store
    expect(s.eventStream).toBe(t.ctrl.getSnapshot(next).eventStream);
    expect(JSON.stringify(s.view)).toBe(JSON.stringify(t.ctrl.getSnapshot(next).view));
    if (r.status === 'ACCEPTED')
      for (const e of r.events)
        if (e.event.type === 'CARDS_DRAWN')
          for (const c of e.event.cards) expect(JSON.stringify(s)).not.toContain(c.id);
  });

  it('match reset during submit: the old result is dropped', () => {
    const t = hotSeatBattle();
    const st = stores();
    const seat = activeSeat(t.ctrl);
    const b = bindMatchStores(t.ctrl, st, seat);
    let done = false;
    const unsub = t.ctrl.subscribe(() => {
      if (!done) {
        done = true;
        t.ctrl.resetMatch();
      }
    }, seat);
    const oldStream = st.view.getState().eventStream;
    b.submit({ type: 'END_TURN', seat });
    unsub();
    const s = st.view.getState();
    expect(s.lastSubmit).toBeNull();
    expect(s.eventStream).not.toBe(oldStream); // reset = new generation
    expect(s.view?.phase).toBe('DEPLOYMENT');
  });

  it('same stream: the result is recorded as before', () => {
    const t = hotSeatBattle();
    const st = stores();
    const seat = activeSeat(t.ctrl);
    const b = bindMatchStores(t.ctrl, st, seat);
    const r = b.submit({ type: 'END_TURN', seat });
    expect(st.view.getState().lastSubmit).toEqual(r);
  });
});

describe('F10 presentation stream isolation', () => {
  const ev = (seq: number): ProjectedEventEntry => ({
    seq,
    batch: seq,
    event: { type: 'AP_SPENT', seat: 0, amount: 1, remaining: 1 },
  });

  it('no active stream: enqueue is refused', () => {
    const p = createPresentationStore();
    expect(p.getState().enqueue([ev(1)], null, 'a')).toBe(false);
    expect(p.getState()).toMatchObject({ stream: null, queue: [], queuedThrough: 0 });
  });

  it('an old-stream enqueue neither switches the stream nor touches queue / cursor', () => {
    const p = createPresentationStore();
    p.getState().reset('new');
    expect(p.getState().enqueue([ev(1), ev(2)], null, 'new')).toBe(true);
    const before = p.getState();
    // late callback of the previous viewer: higher seq numbers, different stream
    expect(p.getState().enqueue([ev(9), ev(10)], null, 'old')).toBe(false);
    const after = p.getState();
    expect(after.stream).toBe('new');
    expect(after.queue).toBe(before.queue);
    expect(after.queuedThrough).toBe(2);
    expect(after.snapshot).toBe(before.snapshot);
  });

  it('seq numbers compare only inside one stream', () => {
    const p = createPresentationStore();
    p.getState().reset('a');
    p.getState().enqueue([ev(5)], null, 'a');
    p.getState().reset('b');
    expect(p.getState().enqueue([ev(1)], null, 'b')).toBe(true); // 1 < 5, still new in b
    expect(p.getState().queue.map((e) => e.seq)).toEqual([1]);
  });

  it('old-viewer callbacks after a hot-seat switch cannot restore that viewer data', () => {
    const t = hotSeatBattle();
    const st = stores();
    const b = bindMatchStores(t.ctrl, st, 0);
    const oldStream = st.view.getState().eventStream;
    const oldEvents = t.ctrl.getEvents(0, 0);
    const oldView = t.ctrl.getSnapshot(0).view;
    b.switchViewer(1);
    const p = st.presentation.getState();
    expect(p.stream).toBe(t.ctrl.getSnapshot(1).eventStream);
    expect(p.enqueue(oldEvents, oldView, oldStream)).toBe(false);
    expect(st.presentation.getState()).toMatchObject({ queue: [], snapshot: null });
  });

  it('two controller instances never share an eventStream (generation restarts at 1)', () => {
    const mk = () => {
      const t = setup();
      t.ctrl.startMatch({ seeds: SEEDS });
      return t.ctrl;
    };
    const a = mk();
    const b = mk();
    const c = new LocalMatchController({
      time: new ManualTimeSource(0),
      entropy: counterEntropy(), // even with IDENTICAL entropy
    });
    c.startMatch({ seeds: SEEDS });
    const ids = [a, b, c].map((x) => x.getSnapshot(0).eventStream);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(id).toMatch(/:g1:0$/);
  });
});

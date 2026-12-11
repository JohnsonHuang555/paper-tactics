/**
 * Phase 3C.1 regressions (ManualTimeSource, real runtime and stores):
 *  F01 stream / owner isolation of AnimationDirector, F02 mid-play OFF, F03 render failures,
 *  F04 hidden tab, F05 human-turn budget and input policy, F06 flight validity, F07 cleanup.
 * Every isolation test gives the NEW stream / owner a real queue or board.
 */
import { describe, expect, it } from 'vitest';
import type { CardId } from '../../../src/game/config/ruleset';
import type { MatchAction } from '../../../src/game/domain/action';
import type { BattleView } from '../../../src/game/view/player-view';
import {
  buildDevScenario,
  type DevScenarioId,
} from '../../../src/features/match/runtime/dev-scenarios';
import { LocalMatchController } from '../../../src/features/match/runtime/local-match-controller';
import type { ProjectedEventEntry } from '../../../src/features/match/runtime/runtime-types';
import { ManualTimeSource } from '../../../src/features/match/runtime/time-source';
import { createInteractionStore } from '../../../src/features/match/store/interaction-store';
import {
  bindMatchStores,
  createMatchViewStore,
} from '../../../src/features/match/store/match-view-store';
import { createPresentationStore } from '../../../src/features/match/store/presentation-store';
import {
  AnimationDirector,
  HUMAN_TURN_BUDGET_MS,
} from '../../../src/features/match/ui/model/animation-director';
import { flightStillValid } from '../../../src/features/match/ui/model/fx-geometry';
import { counterEntropy } from './runtime-helpers';

const scenario = (id: DevScenarioId) => buildDevScenario(id, 'v1.4-playtest');

function harness(id: DevScenarioId, settings: Record<string, unknown> = {}) {
  const time = new ManualTimeSource(0);
  const mk = () =>
    new LocalMatchController({
      time,
      entropy: counterEntropy(),
      devDiagnostics: true,
      aiDelayMs: 0,
    });
  const ctrl = mk();
  const r = ctrl.startDevScenario({ rulesetId: 'v1.4-playtest', ...settings }, scenario(id));
  if (!r.ok) throw new Error(r.issues.join('; '));
  const stores = {
    view: createMatchViewStore(),
    interaction: createInteractionStore(),
    presentation: createPresentationStore(),
  };
  let binding = bindMatchStores(ctrl, stores, 0);
  let runtime = ctrl;
  let hidden = false;
  const director = (opts: { historyLimit?: number } = {}) =>
    new AnimationDirector({
      time,
      view: stores.view,
      presentation: stores.presentation,
      events: (v, after) => runtime.getEvents(v, after),
      isHidden: () => hidden,
      historyLimit: opts.historyLimit ?? 500,
    });
  const pres = () => stores.presentation.getState();
  const view = () => stores.view.getState().view as BattleView;
  const card = (def: CardId) => view().own?.hand.find((c) => c.definitionId === def)?.id ?? '';
  const assault = (): MatchAction => ({
    type: 'PLAY_CARD',
    seat: 0,
    cardInstanceId: card('ASSAULT'),
    mode: 'EXCLUSIVE',
    params: { attackerId: 'I1', targetId: 'EI' },
  });
  /** Advance until the first effect of `kind` is on the board (bounded). */
  const until = (kind: string) => {
    for (let i = 0; i < 400; i += 1) {
      if (pres().board?.effects.some((e) => e.step.kind === kind) === true) return;
      time.advance(5);
    }
    throw new Error(`no ${kind} effect`);
  };
  return {
    time,
    stores,
    get binding() {
      return binding;
    },
    get ctrl() {
      return runtime;
    },
    director,
    pres,
    view,
    card,
    assault,
    until,
    setHidden: (h: boolean) => {
      hidden = h;
    },
    /** Runtime recreated (new instance → new stream), stores rebound to it. */
    recreateRuntime: () => {
      binding.unbind();
      runtime = mk();
      const rr = runtime.startDevScenario(
        { rulesetId: 'v1.4-playtest', ...settings },
        scenario(id),
      );
      if (!rr.ok) throw new Error('restart');
      binding = bindMatchStores(runtime, stores, 0);
    },
  };
}

const fakeBatch = (from: number, n: number, batch: number): ProjectedEventEntry[] =>
  Array.from({ length: n }, (_, i) => ({
    seq: from + 0.5 + i / 100, // between real seqs: real events of the stream still enqueue
    batch,
    event: { type: 'TURN_STARTED', seat: 1, turnNumber: 90 + i, actionPoints: 2 },
  }));

describe('F01 stream / owner isolation', () => {
  it('A + B + C: old director (old stream) cannot dispose, skip, fail or consume the new playback', () => {
    const t = harness('cards-attack', { mode: 'HOT_SEAT' });
    const d0 = t.director();
    t.binding.submit(t.assault()); // d0 plays seat 0's card
    expect(t.pres().board).not.toBeNull();
    t.binding.switchViewer(1); // hand-over: new stream
    const d1 = t.director();
    expect(d1.stream).not.toBe(d0.stream);
    // seat 0 acts twice more: viewer 1 gets two public batches → d1 plays one, one is queued
    const mv = t.ctrl.getLegalActions(0).find((a) => a.type === 'BASIC_MOVE' && a.unitId === 'C1');
    expect(t.ctrl.submitAction(0, mv).status).toBe('ACCEPTED');
    expect(t.ctrl.submitAction(0, { type: 'END_TURN', seat: 0 }).status).toBe('ACCEPTED');
    const board = t.pres().board;
    const queue = t.pres().queue.length;
    expect(board).not.toBeNull();
    expect(queue).toBeGreaterThan(0);
    // B: d0's pending timer fires now — it must neither consume nor publish
    t.time.advance(1);
    expect(t.pres().queue.length).toBe(queue);
    // C: old skip / render failure / dispose are no-ops for the new stream
    d0.skip();
    d0.renderFailed(d0.stream, d0.owner);
    d0.renderFailed(d1.stream, d1.owner); // wrong director: ignored
    d0.dispose();
    expect(t.pres().board).not.toBeNull();
    expect(t.pres().queue.length).toBe(queue);
    expect(d0.failures).toBe(0);
    t.time.advance(5_000);
    expect(d1.played.filter((s) => s.step.kind === 'MOVE')).toHaveLength(1);
    expect(d1.played.some((s) => s.step.kind === 'TURN')).toBe(true);
    expect(d1.idle).toBe(true);
  });

  it('D: a director re-created on the SAME stream owns it; the old one cannot clear it', () => {
    const t = harness('cards-attack');
    const old = t.director();
    t.binding.submit(t.assault());
    const fresh = t.director(); // Strict Mode remount: claims the stream, no replay
    expect(fresh.owner).toBeGreaterThan(old.owner);
    expect(t.pres().board).toBeNull();
    const mv = t.ctrl.getLegalActions(0).find((a) => a.type === 'BASIC_MOVE' && a.unitId === 'C1');
    t.binding.submit(mv);
    expect(t.pres().board).not.toBeNull();
    old.skip();
    old.dispose();
    t.time.advance(1);
    expect(t.pres().board).not.toBeNull(); // still the new director's playback
    t.time.advance(5_000);
    expect(fresh.played.map((s) => s.step.kind)).toEqual(['MOVE']);
    expect(old.owns).toBe(false);
  });

  it('E: reset and runtime re-creation — the old director stays silent while the new one plays', () => {
    const t = harness('cards-attack');
    const d0 = t.director();
    t.binding.submit(t.assault());
    t.ctrl.startDevScenario({ rulesetId: 'v1.4-playtest' }, scenario('cards-attack')); // reset
    const d1 = t.director();
    t.binding.submit(t.assault());
    expect(t.pres().board).not.toBeNull();
    d0.dispose();
    expect(t.pres().board).not.toBeNull();
    t.time.advance(5_000);
    expect(d1.played.map((s) => s.step.kind)).toEqual(['CAST', 'ATTACK', 'DAMAGE']);

    t.recreateRuntime(); // new instance → new stream id
    const d2 = t.director();
    t.binding.submit(t.assault());
    expect(t.pres().board).not.toBeNull();
    d1.dispose();
    t.time.advance(1);
    expect(t.pres().board).not.toBeNull();
    t.time.advance(5_000);
    expect(d2.idle).toBe(true);
  });
});

describe('F02 switching to OFF while playing', () => {
  for (const kind of ['CAST', 'ATTACK', 'DAMAGE'] as const)
    it(`OFF during ${kind}: official view at once, no timer revives the board`, () => {
      const t = harness('cards-attack');
      const d = t.director();
      t.binding.submit(t.assault());
      t.until(kind);
      t.pres().setSpeed('OFF');
      expect(t.pres()).toMatchObject({ board: null, queue: [] });
      expect(d.idle).toBe(true);
      t.time.advance(5_000);
      expect(t.pres().board).toBeNull();
    });

  it('OFF during MOVE', () => {
    const t = harness('cards-move');
    t.director();
    const mv = t.ctrl.getLegalActions(0).find((a) => a.type === 'BASIC_MOVE' && a.unitId === 'C1');
    t.binding.submit(mv);
    t.until('MOVE');
    t.pres().setSpeed('OFF');
    expect(t.pres().board).toBeNull();
  });

  it('OFF during FINISH: the result is final and the director idle (dialog shows at once)', () => {
    const t = harness('charge-base');
    const d = t.director();
    t.binding.submit({
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: t.card('CAVALRY_CHARGE'),
      mode: 'EXCLUSIVE',
      params: { unitId: 'C1', destination: { x: 3, y: 6 }, targetId: null },
    });
    t.until('FINISH');
    t.pres().setSpeed('OFF');
    expect(t.view().result).not.toBeNull();
    expect(d.idle).toBe(true);
    expect(t.pres().board).toBeNull();
  });

  it('OFF during an AI backlog, then NORMAL: later AI events apply instantly; nothing replays', () => {
    const t = harness('cards-attack');
    const d = t.director();
    t.binding.submit({ type: 'END_TURN', seat: 0 });
    t.time.advance(10);
    t.pres().setSpeed('OFF');
    expect(t.pres().board).toBeNull();
    t.time.advance(5_000); // the AI finishes its turn while OFF
    expect(t.pres().board).toBeNull();
    const played = d.played.length;
    t.pres().setSpeed('NORMAL');
    t.time.advance(5_000);
    expect(d.played.length).toBe(played); // OFF period never replays
    expect(t.pres().board).toBeNull();
    const next = t.ctrl.getLegalActions(0).find((a) => a.type === 'BASIC_MOVE');
    expect(t.binding.submit(next).status).toBe('ACCEPTED'); // a new action animates again
    expect(t.pres().board).not.toBeNull();
  });

  it('skip and OFF at the same time: no error, idle, official view', () => {
    const t = harness('cards-attack');
    const d = t.director();
    t.binding.submit(t.assault());
    d.skip();
    t.pres().setSpeed('OFF');
    d.skip();
    expect(d.failures).toBe(0);
    expect(d.idle).toBe(true);
    expect(t.pres().board).toBeNull();
  });
});

describe('F03 render failures', () => {
  it('only the owning director reacts; afterwards the rest applies without animation', () => {
    const t = harness('cards-attack');
    const d = t.director();
    t.binding.submit(t.assault());
    d.renderFailed('other-stream', d.owner);
    d.renderFailed(d.stream, d.owner + 1);
    expect(t.pres().board).not.toBeNull();
    d.renderFailed(d.stream, d.owner);
    expect(d.failures).toBe(1);
    expect(t.pres().board).toBeNull(); // no unit stays hidden
    const mv = t.ctrl.getLegalActions(0).find((a) => a.type === 'BASIC_MOVE' && a.unitId === 'C1');
    t.binding.submit(mv);
    expect(t.pres().board).toBeNull(); // rendering disabled for this director
    expect(d.played.at(-1)?.step.kind).toBe('MOVE');
  });
});

describe('F04 hidden tab', () => {
  it('while hidden nothing queues or plays; back in front nothing replays', () => {
    const t = harness('cards-attack');
    const d = t.director();
    t.setHidden(true);
    t.binding.submit({ type: 'END_TURN', seat: 0 }); // the AI plays in the background
    t.time.advance(5_000);
    expect(t.pres()).toMatchObject({ board: null, queue: [] });
    expect(t.pres().queuedThrough).toBe(t.ctrl.getSnapshot(0).lastEventSeq);
    expect(t.view().turn.activeSeat).toBe(0); // AI and runtime unaffected
    const played = d.played.length;
    t.setHidden(false);
    t.time.advance(5_000);
    expect(d.played.length).toBe(played);
    const next = t.ctrl.getLegalActions(0).find((a) => a.type === 'BASIC_MOVE');
    expect(t.binding.submit(next).status).toBe('ACCEPTED');
    expect(t.pres().board).not.toBeNull();
  });
});

describe('F05 human-turn budget', () => {
  /** Hot seat, viewer 0; seat 0 ends its turn → seat 1's turn (not own) → a long batch plays. */
  function longBatchThenOwnTurn(settings: Record<string, unknown> = {}) {
    const t = harness('cards-attack', { mode: 'HOT_SEAT', ...settings });
    const d = t.director();
    t.binding.submit({ type: 'END_TURN', seat: 0 });
    t.time.advance(5_000); // seat 0's own end-turn animation done
    expect(d.idle).toBe(true);
    // a long earlier-turn batch (12 banners ≈ 5 s) starts playing
    t.pres().enqueue(fakeBatch(t.pres().queuedThrough, 12, 9999), null, d.stream);
    d.ingest();
    expect(d.idle).toBe(false);
    return { t, d };
  }

  it('queue already empty but the last batch still playing: skipped after the budget', () => {
    const { t, d } = longBatchThenOwnTurn();
    t.time.advance(100);
    expect(t.pres().queue).toEqual([]); // the batch was taken: only "running" remains
    const deadlineBefore = t.ctrl.getSnapshot(1).timer?.deadlineAt;
    t.ctrl.submitAction(1, { type: 'END_TURN', seat: 1 }); // viewer 0's turn begins
    const start = t.time.now();
    t.time.advance(HUMAN_TURN_BUDGET_MS - 10);
    expect(d.idle).toBe(false);
    t.time.advance(20);
    expect(d.idle).toBe(true);
    expect(d.budgetSkips).toBe(1);
    expect(t.pres().board).toBeNull();
    expect(t.time.now() - start).toBeLessThanOrEqual(HUMAN_TURN_BUDGET_MS + 10);
    expect(deadlineBefore).toBeDefined();
  });

  it('several queued batches when the own turn begins (unlimited time): bounded wait too', () => {
    const { t, d } = longBatchThenOwnTurn({ turnTime: { kind: 'UNLIMITED' } });
    t.pres().enqueue(fakeBatch(t.pres().queuedThrough, 6, 10000), null, d.stream);
    t.pres().enqueue(fakeBatch(t.pres().queuedThrough, 6, 10001), null, d.stream);
    t.ctrl.submitAction(1, { type: 'END_TURN', seat: 1 });
    t.time.advance(HUMAN_TURN_BUDGET_MS + 10);
    expect(d.idle).toBe(true);
  });

  it('low remaining time: the budget never touches the official deadline', () => {
    const { t, d } = longBatchThenOwnTurn({ turnTime: { kind: 'SECONDS', seconds: 30 } });
    t.ctrl.submitAction(1, { type: 'END_TURN', seat: 1 });
    const deadline = t.ctrl.getSnapshot(0).timer?.deadlineAt;
    t.time.advance(HUMAN_TURN_BUDGET_MS + 10);
    expect(d.idle).toBe(true);
    expect(t.ctrl.getSnapshot(0).timer?.deadlineAt).toBe(deadline);
  });

  it('AI turn just finished: the human waits at most the budget', () => {
    const t = harness('cards-attack');
    const d = t.director();
    t.binding.submit({ type: 'END_TURN', seat: 0 });
    let ownAt: number | null = null;
    for (let i = 0; i < 2000 && !(ownAt !== null && d.idle); i += 1) {
      t.time.advance(5);
      const s = t.stores.view.getState();
      if (ownAt === null && s.awaiting.kind === 'HUMAN' && s.awaiting.seats.includes(0))
        ownAt = t.time.now();
    }
    expect(ownAt).not.toBeNull();
    expect(d.idle).toBe(true);
    expect(t.time.now() - (ownAt ?? 0)).toBeLessThanOrEqual(HUMAN_TURN_BUDGET_MS + 10);
  });

  it("the player's own attack during the own turn is not treated as backlog", () => {
    const t = harness('cards-attack');
    const d = t.director();
    t.binding.submit(t.assault());
    t.time.advance(5_000);
    expect(d.budgetSkips).toBe(0);
    expect(d.played.map((s) => s.step.kind)).toEqual(['CAST', 'ATTACK', 'DAMAGE']);
  });
});

describe('F06 card flight validity', () => {
  it('a resize, rotation or scroll since the capture cancels the flight', () => {
    const vp = { w: 390, h: 844, sx: 0, sy: 0 };
    expect(flightStillValid(null, vp)).toBe(true);
    expect(flightStillValid(vp, vp)).toBe(true);
    expect(flightStillValid(vp, { ...vp, sy: 20 })).toBe(true);
    expect(flightStillValid(vp, { ...vp, sy: 60 })).toBe(false);
    expect(flightStillValid(vp, { ...vp, w: 844, h: 390 })).toBe(false); // rotation
    expect(flightStillValid(vp, { ...vp, h: 700 })).toBe(false); // resize
  });

  it('a stale card origin (older than the TTL) is not used', () => {
    const t = harness('cards-attack');
    const d = t.director();
    d.noteCast(t.card('ASSAULT'), {
      rect: { left: 0, top: 0, width: 10, height: 10 },
      viewport: { w: 1, h: 1, sx: 0, sy: 0 },
    });
    t.time.advance(10_000);
    t.binding.submit(t.assault());
    expect(t.pres().board?.effects[0]?.fromRect).toBeNull();
  });
});

describe('F07 bounded diagnostics and cleanup', () => {
  it('played is bounded; card origins are dropped on refusal, skip, OFF, failure and dispose', () => {
    const t = harness('cards-attack');
    const d = t.director({ historyLimit: 2 });
    t.binding.submit(t.assault());
    t.time.advance(5_000);
    expect(d.played).toHaveLength(2);
    const o = {
      rect: { left: 0, top: 0, width: 1, height: 1 },
      viewport: { w: 1, h: 1, sx: 0, sy: 0 },
    };
    d.noteCast('x', o);
    d.dropCast('x');
    expect(d.pendingCasts).toBe(0);
    for (const end of [
      () => {
        d.skip();
      },
      () => {
        t.pres().setSpeed('OFF');
        t.pres().setSpeed('NORMAL');
      },
      () => {
        d.renderFailed(d.stream, d.owner);
      },
      () => {
        d.dispose();
      },
    ]) {
      d.noteCast('y', o);
      end();
      expect(d.pendingCasts).toBe(0);
    }
    d.noteCast('z', o); // disposed: nothing is kept
    expect(d.pendingCasts).toBe(0);
  });
});

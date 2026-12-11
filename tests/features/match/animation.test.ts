/**
 * Phase 3C: event-driven animation.
 *  - timeline: projected events → steps; the presentation reducer reaches the official view
 *    for every card and attack; cancelled effects are never played;
 *  - director (fake scheduler + real runtime and stores): once-only, order, pre / post state,
 *    skip, OFF / SIMPLE / reduce motion, timeout / reset / viewer switch / old callbacks, AI
 *    batches, backlog bound, failure recovery, result gating;
 *  - F08 conversion status, F09 clearIfOwner, F10 geometry.
 */
import { describe, expect, it } from 'vitest';
import type { CardId } from '../../../src/game/config/ruleset';
import type { MatchAction } from '../../../src/game/domain/action';
import { createBattleState, type UnitSpec } from '../../../src/game/testing/fixtures';
import type { BattleView, ViewUnit } from '../../../src/game/view/player-view';
import {
  buildDevScenario,
  type DevScenarioId,
} from '../../../src/features/match/runtime/dev-scenarios';
import { LocalMatchController } from '../../../src/features/match/runtime/local-match-controller';
import { rulesetOf } from '../../../src/features/match/runtime/match-settings';
import type { ProjectedEventEntry } from '../../../src/features/match/runtime/runtime-types';
import { ManualTimeSource, type TimeSource } from '../../../src/features/match/runtime/time-source';
import { createInteractionStore } from '../../../src/features/match/store/interaction-store';
import {
  bindMatchStores,
  createMatchViewStore,
} from '../../../src/features/match/store/match-view-store';
import {
  createPresentationStore,
  type AnimationBoard,
} from '../../../src/features/match/store/presentation-store';
import {
  AnimationDirector,
  effectiveSpeed,
  MAX_BACKLOG,
  normalTiming,
  stepTiming,
} from '../../../src/features/match/ui/model/animation-director';
import {
  buildSteps,
  reduceAll,
  splitBatches,
  type AnimStep,
} from '../../../src/features/match/ui/model/animation-timeline';
import { conversionStatus } from '../../../src/features/match/ui/model/card-flow';
import {
  angleDeg,
  cellDelta,
  cellPercent,
  flyVector,
  toScreenRect,
} from '../../../src/features/match/ui/model/fx-geometry';
import {
  beginOperation,
  clearIfOwner,
  clientIdGenerator,
} from '../../../src/features/match/ui/model/intent';
import { counterEntropy, isBattle } from './runtime-helpers';

// ------------------------------------------------------------------ harness
function harness(
  battle: ReturnType<typeof createBattleState>,
  settings: Record<string, unknown> = {},
  time: TimeSource = new ManualTimeSource(0),
) {
  const ctrl = new LocalMatchController({
    time,
    entropy: counterEntropy(),
    devDiagnostics: true,
    aiDelayMs: 0,
  });
  const r = ctrl.startDevScenario({ rulesetId: 'v1.4-playtest', ...settings }, battle);
  if (!r.ok) throw new Error(r.issues.join('; '));
  const stores = {
    view: createMatchViewStore(),
    interaction: createInteractionStore(),
    presentation: createPresentationStore(),
  };
  const binding = bindMatchStores(ctrl, stores, 0);
  const boards: (AnimationBoard | null)[] = [];
  stores.presentation.subscribe((s, p) => {
    if (s.board !== p.board) boards.push(s.board);
  });
  const director = () =>
    new AnimationDirector({
      time,
      view: stores.view,
      presentation: stores.presentation,
      events: (v, after) => ctrl.getEvents(v, after),
    });
  const view = () => {
    const v = stores.view.getState().view;
    if (!isBattle(v)) throw new Error('not battle');
    return v;
  };
  const adv = (ms: number) => {
    if (time instanceof ManualTimeSource) time.advance(ms);
  };
  return { time, ctrl, stores, binding, boards, director, view, adv };
}

const scenario = (id: DevScenarioId) => buildDevScenario(id, 'v1.4-playtest');
const flush = (t: { adv: (ms: number) => void }) => {
  t.adv(5_000);
};
const norm = (us: readonly ViewUnit[]) =>
  [...us]
    .map((u) => ({ id: u.id, x: u.position.x, y: u.position.y, hp: u.hp, shield: u.shield }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));

/** Apply `action`, then check the reducer over the batch reaches the official view. */
function roundTrip(ctrl: LocalMatchController, action: MatchAction) {
  const before = (ctrl.getSnapshot(0).view as BattleView).units;
  const seq = ctrl.getSnapshot(0).lastEventSeq;
  const r = ctrl.submitAction(0, action);
  if (r.status !== 'ACCEPTED') throw new Error(JSON.stringify(r));
  const entries = ctrl.getEvents(0, seq);
  const batches = splitBatches(entries);
  const steps = buildSteps(batches[0] ?? [], before, 0);
  const after = reduceAll(before, steps);
  return { steps, after, official: (ctrl.getSnapshot(0).view as BattleView).units, batches };
}

const kinds = (steps: { step: AnimStep }[]) => steps.map((s) => s.step.kind);

function battleCtrl(
  units: readonly UnitSpec[],
  hand: readonly CardId[],
  bases?: [{ x: number; y: number }, { x: number; y: number }],
) {
  const battle = createBattleState({
    rules: rulesetOf('v1.4-playtest'),
    opaqueIds: true,
    activeSeat: 0,
    turnNumber: 3,
    units,
    hands: [hand, ['ASSAULT']],
    ...(bases === undefined ? {} : { bases }),
  });
  return harness(battle);
}
const cardOf = (ctrl: LocalMatchController, def: CardId) =>
  (ctrl.getSnapshot(0).view as BattleView).own?.hand.find((c) => c.definitionId === def)?.id ?? '';
const K0: UnitSpec = { id: 'K0', owner: 0, type: 'KING', x: 0, y: 0 };
const K1: UnitSpec = { id: 'K1', owner: 1, type: 'KING', x: 6, y: 6 };

// ------------------------------------------------------------------ timeline
describe('timeline: events → steps → reducer reaches the official view', () => {
  const CARDS: [DevScenarioId, CardId][] = [
    ['cards-attack', 'ASSAULT'],
    ['cards-attack', 'HEAVY_STRIKE'],
    ['cards-attack', 'PINCER'],
    ['cards-move', 'MOBILIZE'],
    ['cards-move', 'MARCH'],
    ['cards-move', 'GALLOP'],
    ['cards-move', 'REPOSITION'],
    ['cards-tactic', 'ARROW_VOLLEY'],
    ['cards-tactic', 'CAVALRY_CHARGE'],
    ['cards-tactic', 'FORTIFY'],
  ];
  for (const [sc, def] of CARDS)
    it(`${def}: CAST first, effect steps from engine events, reducer = PlayerView`, () => {
      const t = harness(scenario(sc));
      const id = cardOf(t.ctrl, def);
      const action = t.ctrl
        .getLegalActions(0)
        .find((a) => a.type === 'PLAY_CARD' && a.cardInstanceId === id);
      if (action === undefined) throw new Error(def);
      const r = roundTrip(t.ctrl, action);
      expect(r.batches).toHaveLength(1);
      expect(r.steps[0]?.step).toMatchObject({
        kind: 'CAST',
        definitionId: def,
        cardInstanceId: id,
      });
      expect(norm(r.after)).toEqual(norm(r.official));
      const seqs = r.steps.map((s) => s.seq);
      expect(seqs).toEqual([...seqs].sort((a, b) => a - b)); // official order
      const ks = kinds(r.steps);
      if (def === 'FORTIFY') expect(ks).toContain('SHIELD');
      if (['MOBILIZE', 'MARCH', 'GALLOP', 'REPOSITION'].includes(def)) expect(ks).toContain('MOVE');
      if (['ASSAULT', 'HEAVY_STRIKE', 'PINCER', 'ARROW_VOLLEY'].includes(def))
        expect(ks).toContain('DAMAGE');
      if (def === 'CAVALRY_CHARGE') expect(ks.indexOf('MOVE')).toBeLessThan(ks.indexOf('ATTACK'));
      const cast = r.steps[0]?.step;
      if (cast?.kind === 'CAST') expect(cast.anchor).not.toBeNull();
    });

  it('basic move / attack and GALLOP speed: path from the engine, styles by attacker type', () => {
    const t = harness(scenario('cards-attack'));
    const mv = t.ctrl
      .getLegalActions(0)
      .find(
        (a) => a.type === 'BASIC_MOVE' && a.unitId === 'C1' && Math.abs(a.destination.y - 2) === 2,
      );
    if (mv === undefined) throw new Error('2-cell move');
    const r = roundTrip(t.ctrl, mv);
    expect(r.steps[0]?.step).toMatchObject({ kind: 'MOVE', unitId: 'C1', fast: true });
    expect(norm(r.after)).toEqual(norm(r.official));
    const atk = t.ctrl
      .getLegalActions(0)
      .find((a) => a.type === 'BASIC_ATTACK' && a.unitId === 'A1');
    if (atk === undefined) throw new Error('archer attack');
    const r2 = roundTrip(t.ctrl, atk);
    expect(r2.steps.map((s) => s.step.kind)).toEqual(['ATTACK', 'DAMAGE']);
    expect(r2.steps[0]?.step).toMatchObject({ style: 'ARROW' });
  });

  it('same target twice and different targets; shield absorbed; full absorption shows no HP loss', () => {
    const t = battleCtrl(
      [
        K0,
        K1,
        { id: 'A1', owner: 0, type: 'ARCHER', x: 1, y: 1 },
        { id: 'A2', owner: 0, type: 'ARCHER', x: 5, y: 1 },
        { id: 'E', owner: 1, type: 'INFANTRY', x: 3, y: 2, shield: 2 },
      ],
      ['ARROW_VOLLEY'],
    );
    const r = roundTrip(t.ctrl, {
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: cardOf(t.ctrl, 'ARROW_VOLLEY'),
      mode: 'EXCLUSIVE',
      params: {
        attacks: [
          { attackerId: 'A1', targetId: 'E' },
          { attackerId: 'A2', targetId: 'E' },
        ],
      },
    });
    const dmg = r.steps.flatMap((s) => (s.step.kind === 'DAMAGE' ? [s.step] : []));
    expect(dmg).toHaveLength(2);
    expect(dmg[0]).toMatchObject({
      hpLoss: 0,
      absorbed: 2,
      shieldBroken: true,
      remainingShield: 0,
    });
    expect(dmg[1]).toMatchObject({ absorbed: 0, hpLoss: 2, killed: false });
    expect(norm(r.after)).toEqual(norm(r.official));
  });

  it('kill → DEATH; PINCER early kill plays one attack only', () => {
    const t = battleCtrl(
      [
        K0,
        K1,
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 2 },
        { id: 'I2', owner: 0, type: 'INFANTRY', x: 4, y: 2 },
        { id: 'E', owner: 1, type: 'ARCHER', x: 3, y: 2, hp: 1 },
      ],
      ['PINCER'],
    );
    const r = roundTrip(t.ctrl, {
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: cardOf(t.ctrl, 'PINCER'),
      mode: 'EXCLUSIVE',
      params: { attackerIds: ['I1', 'I2'], targetId: 'E' },
    });
    expect(kinds(r.steps)).toEqual(['CAST', 'ATTACK', 'DAMAGE', 'DEATH']);
    expect(norm(r.after)).toEqual(norm(r.official));
  });

  it('ARROW_VOLLEY: the first shot ends the game → nothing after FINISH', () => {
    const t = battleCtrl(
      [
        K0,
        { id: 'A1', owner: 0, type: 'ARCHER', x: 1, y: 1 },
        { id: 'A2', owner: 0, type: 'ARCHER', x: 5, y: 1 },
        { id: 'K1', owner: 1, type: 'KING', x: 1, y: 3, hp: 1 },
        { id: 'E2', owner: 1, type: 'INFANTRY', x: 5, y: 3 },
      ],
      ['ARROW_VOLLEY'],
      [
        { x: 0, y: 0 },
        { x: 3, y: 6 },
      ],
    );
    const r = roundTrip(t.ctrl, {
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: cardOf(t.ctrl, 'ARROW_VOLLEY'),
      mode: 'EXCLUSIVE',
      params: {
        attacks: [
          { attackerId: 'A1', targetId: 'K1' },
          { attackerId: 'A2', targetId: 'E2' },
        ],
      },
    });
    expect(kinds(r.steps).at(-1)).toBe('FINISH');
    expect(r.steps.filter((s) => s.step.kind === 'ATTACK')).toHaveLength(1);
    expect(r.steps.some((s) => s.step.kind === 'DAMAGE' && s.step.targetId === 'E2')).toBe(false);
  });

  it('CAVALRY_CHARGE onto the base: MOVE then FINISH, no attack', () => {
    const t = harness(scenario('charge-base'));
    const r = roundTrip(t.ctrl, {
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: cardOf(t.ctrl, 'CAVALRY_CHARGE'),
      mode: 'EXCLUSIVE',
      params: { unitId: 'C1', destination: { x: 3, y: 6 }, targetId: null },
    });
    expect(kinds(r.steps)).toEqual(['CAST', 'MOVE', 'FINISH']);
    expect(r.steps.at(-1)?.step).toMatchObject({ result: { reason: 'BASE_CAPTURED' } });
  });

  it('conversion: own view shows source and replacement; the opponent view never the replacement', () => {
    const t = harness(scenario('charge-base'));
    const seq = t.ctrl.getSnapshot(0).lastEventSeq;
    const seqS = t.ctrl.getSnapshot('SPECTATOR').lastEventSeq;
    const src = cardOf(t.ctrl, 'ARROW_VOLLEY');
    expect(
      t.ctrl.submitAction(0, { type: 'TACTICAL_CONVERSION', seat: 0, cardInstanceId: src }).status,
    ).toBe('ACCEPTED');
    const own = buildSteps(t.ctrl.getEvents(0, seq), [], 0);
    expect(kinds(own)).toEqual(['DRAW', 'CONVERT']);
    const ownConv = own[1]?.step;
    expect(ownConv?.kind === 'CONVERT' ? ownConv.replacement : null).not.toBeNull();
    const pub = buildSteps(t.ctrl.getEvents('SPECTATOR', seqS), [], 'SPECTATOR');
    expect(pub.map((s) => s.step)).toEqual([
      { kind: 'DRAW', seat: 0, count: 1, cardIds: [] },
      { kind: 'CONVERT', seat: 0, source: 'ARROW_VOLLEY', replacement: null },
    ]);
  });

  it('timings: NORMAL card cast ≈ 0.5–0.8 s; FAST halves; SIMPLE keeps essentials; OFF none', () => {
    const cast: AnimStep = {
      kind: 'CAST',
      seat: 0,
      definitionId: 'ASSAULT',
      mode: 'EXCLUSIVE',
      cardInstanceId: null,
      anchor: null,
    };
    const atk: AnimStep = {
      kind: 'ATTACK',
      attackerId: 'a',
      attackerType: 'INFANTRY',
      owner: 0,
      from: { x: 0, y: 0 },
      targetId: 't',
      to: { x: 0, y: 1 },
      style: 'MELEE',
    };
    const dmg: AnimStep = {
      kind: 'DAMAGE',
      targetId: 't',
      at: { x: 0, y: 1 },
      hpLoss: 2,
      absorbed: 0,
      counterBonus: 0,
      cardBonus: 1,
      remainingHp: 2,
      remainingShield: 0,
      killed: false,
      shieldBroken: false,
    };
    const total = [cast, atk, dmg].reduce((n, s) => n + normalTiming(s).blockMs, 0);
    expect(total).toBeGreaterThanOrEqual(500);
    expect(total).toBeLessThanOrEqual(800);
    expect(stepTiming(atk, 'FAST').blockMs).toBe(normalTiming(atk).blockMs / 2);
    expect(stepTiming(atk, 'SIMPLE')).toEqual({ blockMs: 0, showMs: 0 });
    expect(stepTiming(dmg, 'SIMPLE').showMs).toBeGreaterThan(0);
    expect(stepTiming(dmg, 'OFF')).toEqual({ blockMs: 0, showMs: 0 });
    expect(effectiveSpeed('NORMAL', true)).toBe('SIMPLE');
    expect(effectiveSpeed('FAST', false)).toBe('FAST');
    expect(effectiveSpeed('OFF', true)).toBe('OFF');
    const all: AnimStep[] = [
      cast,
      atk,
      dmg,
      {
        kind: 'MOVE',
        unitId: 'u',
        unitType: 'INFANTRY',
        owner: 0,
        from: { x: 0, y: 0 },
        path: [{ x: 0, y: 1 }],
        to: { x: 0, y: 1 },
        zoc: false,
        fast: false,
      },
      { ...atk, style: 'ARROW' },
      { ...atk, style: 'CHARGE' },
      { ...atk, style: 'KING' },
      { ...dmg, killed: true },
      { kind: 'DEATH', unitId: 'u', unitType: 'INFANTRY', owner: 0, at: { x: 0, y: 0 } },
      { kind: 'SHIELD', unitId: 'u', at: { x: 0, y: 0 }, shield: 2 },
      { kind: 'SHIELD_OFF', unitId: 'u' },
      { kind: 'DRAW', seat: 0, count: 2, cardIds: [] },
      { kind: 'CONVERT', seat: 0, source: 'ARROW_VOLLEY', replacement: null },
      { kind: 'DISCARD', seat: 0, definitionIds: [] },
      { kind: 'TURN', seat: 0, turnNumber: 2 },
      { kind: 'FINISH', result: { kind: 'DRAW', reason: 'DRAW_TURN_LIMIT' } },
    ];
    for (const s of all)
      for (const sp of ['NORMAL', 'FAST', 'SIMPLE', 'OFF'] as const) {
        const x = stepTiming(s, sp);
        expect(x.blockMs).toBeGreaterThanOrEqual(0);
        expect(x.showMs).toBeGreaterThanOrEqual(0);
      }
    expect(
      reduceAll(
        [],
        all.map((step, i) => ({ seq: i, batch: 1, step })),
      ),
    ).toEqual([]);
  });
});

// ------------------------------------------------------------------ director
const assault = (t: ReturnType<typeof harness>): MatchAction => ({
  type: 'PLAY_CARD',
  seat: 0,
  cardInstanceId: cardOf(t.ctrl, 'ASSAULT'),
  mode: 'EXCLUSIVE',
  params: { attackerId: 'I1', targetId: 'EI' },
});

describe('director: playback, isolation and lifecycle', () => {
  it('no replay on start; plays the new batch once, in order, from the PRE-action state', () => {
    const t = harness(scenario('cards-attack'));
    const d = t.director();
    expect(t.stores.presentation.getState()).toMatchObject({
      board: null,
      queuedThrough: t.ctrl.getSnapshot(0).lastEventSeq,
    });
    const hpBefore = t.view().units.find((u) => u.id === 'EI')?.hp;
    const card = cardOf(t.ctrl, 'ASSAULT');
    d.noteCast(card, {
      rect: { left: 10, top: 700, width: 100, height: 140 },
      viewport: { w: 1440, h: 900, sx: 0, sy: 0 },
    });
    t.binding.submit(assault(t));
    // synchronously: the board shows the cast with the target still at its old HP
    const b0 = t.stores.presentation.getState().board;
    expect(b0?.units.find((u) => u.id === 'EI')?.hp).toBe(hpBefore);
    expect(b0?.effects[0]?.step.kind).toBe('CAST');
    expect(b0?.effects[0]?.fromRect).toEqual({ left: 10, top: 700, width: 100, height: 140 });
    expect(d.idle).toBe(false);
    flush(t);
    expect(t.stores.presentation.getState().board).toBeNull();
    expect(d.idle).toBe(true);
    expect(d.played.map((s) => s.step.kind)).toEqual(['CAST', 'ATTACK', 'DAMAGE']);
    const seqs = d.played.map((s) => s.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    d.ingest(); // re-ingest / rerender: nothing replays
    flush(t);
    expect(d.played).toHaveLength(3);
    d.dispose();
    d.dispose();
  });

  it('Strict Mode remount: a new director never replays what was already shown', () => {
    const t = harness(scenario('cards-attack'));
    const d1 = t.director();
    t.binding.submit(assault(t));
    d1.dispose();
    const d2 = t.director();
    flush(t);
    expect(d2.played).toEqual([]);
    expect(t.stores.presentation.getState().board).toBeNull();
  });

  it('skip: the official view at once; OFF: no board at all; SIMPLE: no attack effect', () => {
    const t = harness(scenario('cards-attack'));
    const d = t.director();
    t.binding.submit(assault(t));
    d.skip();
    expect(t.stores.presentation.getState()).toMatchObject({ board: null, queue: [] });
    flush(t);
    expect(t.stores.presentation.getState().board).toBeNull();

    const o = harness(scenario('cards-attack'));
    o.stores.presentation.getState().setSpeed('OFF');
    const od = o.director();
    o.binding.submit(assault(o));
    expect(o.boards.every((b) => b === null)).toBe(true);
    expect(od.played.map((s) => s.step.kind)).toEqual(['CAST', 'ATTACK', 'DAMAGE']);

    const s = harness(scenario('cards-attack'));
    s.stores.presentation.getState().setSpeed('SIMPLE');
    s.director();
    s.binding.submit(assault(s));
    flush(s);
    const fx = s.boards.flatMap((b) => b?.effects.map((e) => e.step.kind) ?? []);
    expect(fx).not.toContain('ATTACK');
    expect(fx).not.toContain('CAST');
    expect(fx).toContain('DAMAGE');
  });

  it('timeout during an animation: the deadline is unchanged and the runtime times out on time', () => {
    const t = harness(scenario('cards-attack'), { turnTime: { kind: 'SECONDS', seconds: 30 } });
    const deadline = t.ctrl.getSnapshot(0).timer?.deadlineAt;
    const d = t.director();
    t.binding.submit(assault(t));
    expect(t.ctrl.getSnapshot(0).timer?.deadlineAt).toBe(deadline);
    t.adv(30_000); // well inside: animation finished long ago
    t.adv(1);
    flush(t);
    expect(t.view().turn.turnNumber).toBeGreaterThan(3); // timed out, AI played, back again
    expect(t.stores.presentation.getState().board).toBeNull();
    expect(d.failures).toBe(0);
  });

  it('AI turn: several batches play in official order; the own-turn catch-up keeps it short', () => {
    const t = harness(scenario('cards-attack'));
    const d = t.director();
    t.binding.submit({ type: 'END_TURN', seat: 0 });
    let elapsed = 0;
    while (!d.idle && elapsed < 20_000) {
      t.adv(50);
      elapsed += 50;
    }
    expect(d.idle).toBe(true);
    const batches = [...new Set(d.played.map((s) => s.batch))];
    expect(batches.length).toBeGreaterThan(1);
    const seqs = d.played.map((s) => s.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(d.played.some((s) => s.step.kind === 'TURN')).toBe(true);
    expect(elapsed).toBeLessThan(10_000);
  });

  it('backlog bound: past MAX_BACKLOG batches the oldest apply without animation', () => {
    const t = harness(scenario('cards-attack'));
    const d = t.director();
    t.stores.presentation.getState().setSpeed('NORMAL');
    const fake: ProjectedEventEntry[] = Array.from({ length: MAX_BACKLOG + 4 }, (_, i) => ({
      seq: 1000 + i,
      batch: 1000 + i,
      event: { type: 'TURN_STARTED', seat: 1, turnNumber: 10 + i, actionPoints: 2 },
    }));
    t.stores.presentation.getState().enqueue(fake, null, d.stream);
    d.ingest();
    flush(t);
    expect(d.played.length).toBeLessThan(fake.length);
    expect(d.idle).toBe(true);
  });

  it('reset / viewer switch mid-animation: old timers never touch the new stream', () => {
    const t = harness(scenario('cards-attack'), { mode: 'HOT_SEAT' });
    const d = t.director();
    t.binding.submit(assault(t));
    expect(t.stores.presentation.getState().board).not.toBeNull();
    t.binding.switchViewer(1); // hot-seat hand-over: new stream, presentation reset
    const newStream = t.stores.view.getState().eventStream;
    expect(t.stores.presentation.getState()).toMatchObject({ stream: newStream, board: null });
    flush(t);
    expect(t.stores.presentation.getState().board).toBeNull(); // old director stayed silent
    d.ingest();
    expect(t.stores.presentation.getState().board).toBeNull();
    d.dispose();

    const r = harness(scenario('cards-attack'));
    const rd = r.director();
    r.binding.submit(assault(r));
    r.ctrl.startDevScenario({ rulesetId: 'v1.4-playtest' }, scenario('cards-attack')); // reset
    flush(r);
    expect(r.stores.presentation.getState().board).toBeNull();
    expect(rd.played.length).toBeLessThanOrEqual(3);
  });

  it('old-stream board writes are refused by the store', () => {
    const p = createPresentationStore();
    p.getState().reset('new');
    const owner = p.getState().claim('new');
    const old = { stream: 'old', owner };
    p.getState().setBoard(old, { units: [], hidden: [], effects: [], freshCards: [] });
    p.getState().markThrough(old, 50);
    expect(p.getState()).toMatchObject({ board: null, queuedThrough: 0 });
  });

  it('a failing animation never blocks the game: skipped, official view shown', () => {
    const base = new ManualTimeSource(0);
    let broken = false;
    const time: TimeSource = {
      now: () => base.now(),
      setTimer: (cb, ms) => {
        if (broken) throw new Error('timer broken');
        return base.setTimer(cb, ms);
      },
      clearTimer: (h) => {
        base.clearTimer(h);
      },
    };
    const t = harness(scenario('cards-attack'), {}, time);
    const d = t.director();
    broken = true;
    t.binding.submit(assault(t));
    broken = false;
    expect(d.failures).toBe(1);
    expect(t.stores.presentation.getState().board).toBeNull();
    expect(d.idle).toBe(true);
  });

  it('game over: the director becomes idle after FINISH (result dialog may show)', () => {
    const t = harness(scenario('charge-base'));
    const d = t.director();
    t.binding.submit({
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: cardOf(t.ctrl, 'CAVALRY_CHARGE'),
      mode: 'EXCLUSIVE',
      params: { unitId: 'C1', destination: { x: 3, y: 6 }, targetId: null },
    });
    expect(t.view().result).not.toBeNull(); // authoritative result is already final
    expect(d.idle).toBe(false); // … the dialog waits for the last blow
    flush(t);
    expect(d.idle).toBe(true);
    expect(d.played.at(-1)?.step.kind).toBe('FINISH');
  });
});

// ------------------------------------------------------------------ F08–F10
describe('F08 conversion quota vs available action', () => {
  it('quota comes from the turn, availability only from legal actions', () => {
    const t = harness(scenario('cards-attack')); // no ARROW_VOLLEY / CAVALRY_CHARGE in hand
    const legal = t.ctrl.getLegalActions(0);
    expect(conversionStatus(legal, false, 1)).toEqual({ quota: 1, available: false });
    const c = harness(scenario('charge-base'));
    expect(conversionStatus(c.ctrl.getLegalActions(0), false, 1)).toEqual({
      quota: 1,
      available: true,
    });
    expect(conversionStatus([], true, 1)).toEqual({ quota: 0, available: false });
  });
});

describe('F09 a refused old operation never clears a newer selection', () => {
  it('clearIfOwner re-reads the store and checks the origin', () => {
    const t = harness(scenario('cards-attack'));
    const ids = clientIdGenerator('t');
    const ident = () => {
      const v = t.stores.view.getState();
      return { eventStream: v.eventStream, viewer: v.viewer, viewVersion: v.viewVersion };
    };
    const old = beginOperation(ident(), ids);
    t.stores.interaction.getState().selectUnit('I1', ident().viewVersion, old);
    const fresh = beginOperation(ident(), ids);
    t.stores.interaction.getState().selectUnit('I2', ident().viewVersion, fresh); // newer selection
    expect(clearIfOwner(t.stores.interaction, old)).toBe(false);
    expect(t.stores.interaction.getState().selectedUnitId).toBe('I2');
    expect(clearIfOwner(t.stores.interaction, fresh)).toBe(true);
    expect(t.stores.interaction.getState().selectedUnitId).toBeNull();
  });
});

describe('F10 animation geometry is never cached', () => {
  it('board effects use board-relative %; seat 1 is rotated; flights read rects now', () => {
    expect(cellPercent({ x: 0, y: 0 }, 0)).toEqual({ left: 0, top: (100 * 6) / 7 });
    expect(cellPercent({ x: 0, y: 0 }, 1)).toEqual({ left: (100 * 6) / 7, top: 0 });
    expect(cellDelta({ x: 1, y: 1 }, { x: 1, y: 3 }, 0)).toEqual({ dx: 0, dy: -2 });
    expect(cellDelta({ x: 1, y: 1 }, { x: 1, y: 3 }, 1)).toEqual({ dx: 0, dy: 2 });
    expect(angleDeg({ x: 1, y: 1 }, { x: 2, y: 1 }, 0)).toBe(0);
    expect(angleDeg({ x: 1, y: 1 }, { x: 2, y: 1 }, 1)).toBe(180);
    const hand = toScreenRect({ left: 0, top: 600, width: 100, height: 140 });
    const cellA = { left: 200, top: 100, width: 50, height: 50 };
    // after a resize / scroll / layout shift the target rect differs → a different vector
    const cellB = { left: 260, top: 40, width: 60, height: 60 };
    const a = flyVector(hand, cellA);
    const b = flyVector(hand, cellB);
    expect(a).toEqual({ startX: 50, startY: 670, dx: 175, dy: -545 });
    expect(b).not.toEqual(a);
  });
});

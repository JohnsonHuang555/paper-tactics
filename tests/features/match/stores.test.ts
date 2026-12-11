/**
 * Zustand store boundaries (match view / interaction / presentation), Phase 3A + 3A.1 F05:
 * every OBSERVABLE update is checked, not only the final state.
 */
import { describe, expect, it } from 'vitest';
import {
  bindMatchStores,
  createMatchViewStore,
  type MatchViewState,
} from '../../../src/features/match/store/match-view-store';
import { createInteractionStore } from '../../../src/features/match/store/interaction-store';
import { createPresentationStore } from '../../../src/features/match/store/presentation-store';
import type { ProjectedEventEntry } from '../../../src/features/match/runtime/runtime-types';
import {
  activeSeat,
  allKeys,
  deploy,
  hotSeatBattle,
  isBattle,
  SEEDS,
  setup,
} from './runtime-helpers';

function storesFor() {
  return {
    view: createMatchViewStore(),
    interaction: createInteractionStore(),
    presentation: createPresentationStore(),
  };
}

describe('Match View Store', () => {
  it('holds only safe snapshot data and follows the runtime', () => {
    const { time, ctrl } = setup();
    const stores = storesFor();
    const b = bindMatchStores(ctrl, stores, 0);
    expect(stores.view.getState().status).toBe('IDLE');
    ctrl.startMatch({ seeds: SEEDS });
    time.flush();
    deploy(ctrl, 0);
    time.advance(3_000);
    time.flush();
    const s = stores.view.getState();
    expect(s.status).toBe('RUNNING');
    expect(s.view?.phase).toBe('BATTLE');
    expect(s.viewVersion).toBe(ctrl.getSnapshot(0).viewVersion);
    const keys = allKeys(s);
    for (const k of ['seed', 'rngState', 'deployments', 'battle', 'players', 'matchSeed'])
      expect(keys.has(k), k).toBe(false);
    expect(JSON.stringify(s)).not.toContain(String(SEEDS.match));
    b.unbind();
    b.unbind(); // idempotent (Strict Mode double cleanup)
    const frozen = stores.view.getState().viewVersion;
    ctrl.resetMatch();
    expect(stores.view.getState().viewVersion).toBe(frozen);
    expect(b.submit({ type: 'END_TURN', seat: 0 }).status).not.toBe('ACCEPTED');
    b.switchViewer(1); // no effect after unbind
    expect(stores.view.getState().viewVersion).toBe(frozen);
  });

  it('PLAYER_VS_AI: binding the AI seat gives the public view, never its hand; it cannot submit', () => {
    const { time, ctrl } = setup();
    ctrl.startMatch({ seeds: SEEDS });
    time.flush();
    const stores = storesFor();
    const b = bindMatchStores(ctrl, stores, 1);
    expect(stores.view.getState().viewer).toBe('SPECTATOR');
    expect(stores.view.getState().view).toMatchObject({ phase: 'DEPLOYMENT', own: null });
    expect(b.submit({ type: 'LOCK_DEPLOYMENT', seat: 1 }).status).toBe('WRONG_SEAT');
  });

  it('submit() always sends the current viewVersion and records lastSubmit', () => {
    const { ctrl } = hotSeatBattle();
    const seat = activeSeat(ctrl);
    const stores = storesFor();
    const b = bindMatchStores(ctrl, stores, seat);
    expect(b.viewer).toBe(seat);
    expect(b.submit({ type: 'END_TURN', seat }).status).toBe('ACCEPTED');
    expect(stores.view.getState().lastSubmit?.status).toBe('ACCEPTED');
  });
});

describe('F05 — hot-seat viewer switch is atomic and leaves nothing of the previous player', () => {
  it('every observable view-store update pairs viewer and view; old player data is gone first', () => {
    const { ctrl } = hotSeatBattle();
    const seat = activeSeat(ctrl);
    const other = seat === 0 ? 1 : 0;
    const stores = storesFor();
    const b = bindMatchStores(ctrl, stores, seat);
    // previous player's leftovers: a submission result, a selection, queued private events
    b.submit({ type: 'END_TURN', seat: other }); // WRONG_SEAT → lastSubmit set
    expect(stores.view.getState().lastSubmit).not.toBeNull();
    const v = stores.view.getState().view;
    const card = isBattle(v) ? v.own?.hand[0]?.id : undefined;
    if (card === undefined) throw new Error('hand');
    stores.interaction.getState().selectCard(card, null, stores.view.getState().viewVersion);
    stores.presentation
      .getState()
      .enqueue(ctrl.getEvents(seat), v, stores.view.getState().eventStream);
    expect(stores.presentation.getState().queue.length).toBeGreaterThan(0);
    const myCards = isBattle(v) ? (v.own?.hand.map((c) => c.id) ?? []) : [];

    const observed: MatchViewState[] = [];
    const unsub = stores.view.subscribe((s) => {
      observed.push(s);
      // at the moment the view store changes viewer, the other stores are already clean
      expect(stores.interaction.getState().selectedCardId).toBeNull();
      expect(stores.presentation.getState().queue).toEqual([]);
      expect(stores.presentation.getState().snapshot).toBeNull();
    });
    b.switchViewer(other);
    unsub();

    expect(observed).toHaveLength(1); // exactly one update: viewer + view together
    for (const s of observed) {
      expect(s.viewer).toBe(other);
      expect(s.view?.viewer).toBe(other); // never a mixed viewer / view state
      expect(s.lastSubmit).toBeNull();
      expect(s.eventStream.endsWith(`:${other}`)).toBe(true);
      const own = isBattle(s.view) ? (s.view.own?.hand.map((c) => c.id) ?? []) : [];
      for (const id of myCards) expect(own).not.toContain(id); // previous player's card ids
    }
    expect(stores.interaction.getState()).toMatchObject({ phase: 'IDLE', pendingChoices: [] });
    expect(stores.presentation.getState()).toMatchObject({
      queue: [],
      queuedThrough: 0,
      stream: stores.view.getState().eventStream,
    });
  });

  it('a reset clears selection, queue and cursor before the new match is shown', () => {
    const { ctrl } = hotSeatBattle();
    const seat = activeSeat(ctrl);
    const stores = storesFor();
    bindMatchStores(ctrl, stores, seat);
    const s0 = stores.view.getState();
    stores.interaction.getState().selectUnit('U', s0.viewVersion);
    stores.presentation.getState().enqueue(ctrl.getEvents(seat), s0.view, s0.eventStream);
    const observed: MatchViewState[] = [];
    stores.view.subscribe((s) => {
      observed.push(s);
      expect(stores.interaction.getState().selectedUnitId).toBeNull();
      expect(stores.presentation.getState().queuedThrough).toBe(0);
    });
    ctrl.resetMatch();
    expect(observed.at(-1)?.view?.phase).toBe('DEPLOYMENT');
    expect(observed.at(-1)?.eventStream).not.toBe(s0.eventStream);
  });
});

describe('Interaction Store', () => {
  it('select → choices → back → clear; a new view version drops a stale selection', () => {
    const s = createInteractionStore();
    s.getState().selectCard('c1', null, 'v1');
    expect(s.getState()).toMatchObject({
      phase: 'CARD_SELECTED',
      selectedCardId: 'c1',
      selectedMode: null,
    });
    s.getState().setLegalChoices([{ kind: 'UNIT', unitId: 'u1' }], false);
    s.getState().pushChoice({ kind: 'UNIT', unitId: 'u1' });
    expect(s.getState().phase).toBe('TARGETING');
    s.getState().popChoice();
    expect(s.getState().phase).toBe('CARD_SELECTED');
    s.getState().syncViewVersion('v1');
    expect(s.getState().selectedCardId).toBe('c1');
    s.getState().syncViewVersion('v2');
    expect(s.getState()).toMatchObject({ phase: 'IDLE', selectedCardId: null, viewVersion: 'v2' });
    s.getState().selectUnit('u1', 'v2');
    expect(s.getState().phase).toBe('UNIT_SELECTED');
    s.getState().setPhase('SUBMITTING');
    s.getState().clear();
    expect(s.getState()).toMatchObject({ phase: 'IDLE', selectedUnitId: null, viewVersion: 'v2' });
  });
});

describe('Presentation Store (contract)', () => {
  const ev = (seq: number): ProjectedEventEntry => ({
    seq,
    batch: seq,
    event: { type: 'AP_SPENT', seat: 0, amount: 1, remaining: 1 },
  });

  it('queues each event once per stream; reset(stream) starts a new cursor', () => {
    const p = createPresentationStore();
    p.getState().reset('g1:0');
    p.getState().enqueue([ev(1), ev(2)], null, 'g1:0');
    p.getState().enqueue([ev(2), ev(3)], null, 'g1:0'); // seq 2 not queued twice
    expect(p.getState().queue.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(p.getState().playback).toBe('PLAYING');
    const g0 = { stream: 'g1:0', owner: p.getState().claim('g1:0') };
    expect(p.getState().dequeue(g0)?.seq).toBe(1);
    // a new stream starts only through reset (bindMatchStores); its seq 1 is new
    p.getState().reset('g1:1');
    p.getState().enqueue([ev(1)], null, 'g1:1');
    expect(p.getState()).toMatchObject({ stream: 'g1:1', queuedThrough: 1 });
    expect(p.getState().queue.map((e) => e.seq)).toEqual([1]);
    p.getState().skip(g0); // the old stream's owner cannot touch the new stream
    expect(p.getState().queue.map((e) => e.seq)).toEqual([1]);
    const g1 = { stream: 'g1:1', owner: p.getState().claim('g1:1') };
    p.getState().skip(g1);
    expect(p.getState()).toMatchObject({ queue: [], playback: 'IDLE', snapshot: null });
    expect(p.getState().dequeue(g1)).toBeNull();
    p.getState().enqueue([ev(1)], null, 'g1:1');
    expect(p.getState().queue).toEqual([]); // already handed over in this stream
    p.getState().setSpeed('SIMPLE');
    p.getState().reset();
    expect(p.getState()).toMatchObject({ queuedThrough: 0, speed: 'SIMPLE', stream: null });
  });

  it('F08: every playback operation needs the current owner guard; reset is the only free reset', () => {
    const p = createPresentationStore();
    p.getState().reset('s');
    expect(p.getState().claim('other')).toBe(0); // only the active stream can be claimed
    const a = { stream: 's', owner: p.getState().claim('s') };
    const b = { stream: 's', owner: p.getState().claim('s') }; // same-stream successor
    const board = { units: [], hidden: [], effects: [], freshCards: [] };
    p.getState().enqueue([ev(1), ev(2)], null, 's');
    for (const bad of [a, { stream: 's', owner: 0 }, { stream: 'x', owner: b.owner }]) {
      expect(p.getState().owns(bad)).toBe(false);
      expect(p.getState().dequeue(bad)).toBeNull();
      p.getState().skip(bad);
      p.getState().setBoard(bad, board);
      p.getState().markThrough(bad, 99);
    }
    expect(p.getState()).toMatchObject({ board: null, queuedThrough: 2 });
    expect(p.getState().queue).toHaveLength(2);
    p.getState().setBoard(b, board);
    expect(p.getState().board).toBe(board);
    expect(p.getState().dequeue(b)?.seq).toBe(1);
    p.getState().skip(b);
    expect(p.getState()).toMatchObject({ queue: [], board: null, playback: 'IDLE' });
    // formal reset (binding): ownership is lost with the stream change, owner stays monotonic
    p.getState().enqueue([ev(3)], null, 's');
    p.getState().reset('t');
    expect(p.getState().owns(b)).toBe(false);
    expect(p.getState().claim('t')).toBeGreaterThan(b.owner);
  });
});

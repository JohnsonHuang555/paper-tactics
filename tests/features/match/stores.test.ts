/** Phase 3A: Zustand store boundaries (match view / interaction / presentation). */
import { describe, expect, it } from 'vitest';
import {
  bindRuntime,
  createMatchViewStore,
} from '../../../src/features/match/store/match-view-store';
import { createInteractionStore } from '../../../src/features/match/store/interaction-store';
import { createPresentationStore } from '../../../src/features/match/store/presentation-store';
import type { ProjectedEventEntry } from '../../../src/features/match/runtime/runtime-types';
import { allKeys, deploy, hotSeatBattle, SEEDS, setup } from './runtime-helpers';

describe('Match View Store', () => {
  it('holds only safe snapshot data and follows the runtime', () => {
    const { time, ctrl } = setup();
    const store = createMatchViewStore(0);
    const unbind = bindRuntime(ctrl, store);
    expect(store.getState().status).toBe('IDLE');
    ctrl.startMatch({ seeds: SEEDS });
    time.flush();
    deploy(ctrl, 0);
    time.advance(3_000);
    time.flush();
    const s = store.getState();
    expect(s.status).toBe('RUNNING');
    expect(s.view?.phase).toBe('BATTLE');
    expect(s.viewVersion).toBe(ctrl.getSnapshot(0).viewVersion);
    const keys = allKeys(s);
    for (const k of ['seed', 'rngState', 'deployments', 'battle', 'players', 'matchSeed'])
      expect(keys.has(k), k).toBe(false);
    expect(JSON.stringify(s)).not.toContain(String(SEEDS.match));
    unbind();
    unbind(); // idempotent (Strict Mode double cleanup)
    const frozen = store.getState().viewVersion;
    ctrl.resetMatch();
    expect(store.getState().viewVersion).toBe(frozen);
  });

  it('hot-seat hand-over: changing the viewer re-projects for that seat', () => {
    const { ctrl } = hotSeatBattle();
    const store = createMatchViewStore(0);
    bindRuntime(ctrl, store);
    const v0 = store.getState().view;
    store.getState().setViewer(1);
    const v1 = store.getState().view;
    expect(v0?.viewer).toBe(0);
    expect(v1?.viewer).toBe(1);
    if (v0?.phase === 'BATTLE' && v1?.phase === 'BATTLE') {
      expect(v0.own?.seat).toBe(0);
      expect(v1.own?.seat).toBe(1);
    }
    store.getState().setLastSubmit({ status: 'WRONG_SEAT', message: 'x' });
    expect(store.getState().lastSubmit?.status).toBe('WRONG_SEAT');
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
    event: { type: 'AP_SPENT', seat: 0, amount: 1, remaining: 1 },
  });

  it('queues each projected event once, keeps the pre-event snapshot, skips, resets', () => {
    const p = createPresentationStore();
    p.getState().enqueue([ev(1), ev(2)], null);
    p.getState().enqueue([ev(2), ev(3)], null); // seq 2 not queued twice
    expect(p.getState().queue.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(p.getState().playback).toBe('PLAYING');
    expect(p.getState().dequeue()?.seq).toBe(1);
    p.getState().skip();
    expect(p.getState()).toMatchObject({ queue: [], playback: 'IDLE', snapshot: null });
    expect(p.getState().dequeue()).toBeNull();
    p.getState().enqueue([ev(3)], null);
    expect(p.getState().queue).toEqual([]); // already handed over
    p.getState().setSpeed('SIMPLE');
    p.getState().reset();
    expect(p.getState()).toMatchObject({ queuedThrough: 0, speed: 'SIMPLE' });
  });
});

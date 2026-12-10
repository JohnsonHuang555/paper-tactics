/**
 * Match View Store (Phase 3A) — the SAFE match data a screen renders: the viewer's
 * PlayerView and runtime metadata. It is filled only from RuntimeSnapshot (bindRuntime), so
 * it can never hold MatchState, seeds, RNG, the opponent's hand / deck order or — during
 * secret deployment — anything about the opponent's army. No rule logic lives here.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { Seat } from '../../../game/domain/unit';
import type { PlayerView } from '../../../game/view/player-view';
import type { PublicMatchSettings } from '../runtime/match-settings';
import type {
  Awaiting,
  MatchRuntime,
  RuntimeSnapshot,
  RuntimeStatus,
  SubmitResult,
  TimerInfo,
} from '../runtime/runtime-types';

export interface MatchViewState {
  readonly viewer: Seat;
  readonly status: RuntimeStatus;
  readonly settings: PublicMatchSettings | null;
  readonly humanSeats: readonly Seat[];
  readonly view: PlayerView | null;
  readonly viewVersion: string;
  /** Deadline (runtime clock). Render remaining = deadlineAt − runtime.now(). */
  readonly timer: TimerInfo | null;
  readonly awaiting: Awaiting;
  readonly lastEventSeq: number;
  /** Outcome of the last local submission (feedback only). */
  readonly lastSubmit: SubmitResult | null;
}

export interface MatchViewActions {
  /** Replace the safe snapshot (called by bindRuntime only). */
  applySnapshot(s: RuntimeSnapshot): void;
  setViewer(seat: Seat): void;
  setLastSubmit(r: SubmitResult | null): void;
}

export type MatchViewStore = StoreApi<MatchViewState & MatchViewActions>;

const fromSnapshot = (s: RuntimeSnapshot) => ({
  viewer: s.viewer,
  status: s.status,
  settings: s.settings,
  humanSeats: s.humanSeats,
  view: s.view,
  viewVersion: s.viewVersion,
  timer: s.timer,
  awaiting: s.awaiting,
  lastEventSeq: s.lastEventSeq,
});

export function createMatchViewStore(viewer: Seat = 0): MatchViewStore {
  return createStore<MatchViewState & MatchViewActions>()((set) => ({
    viewer,
    status: 'IDLE',
    settings: null,
    humanSeats: [],
    view: null,
    viewVersion: 'none',
    timer: null,
    awaiting: { kind: 'NONE' },
    lastEventSeq: 0,
    lastSubmit: null,
    applySnapshot: (s) => {
      set(fromSnapshot(s));
    },
    setViewer: (seat) => {
      set({ viewer: seat });
    },
    setLastSubmit: (r) => {
      set({ lastSubmit: r });
    },
  }));
}

/**
 * Keep `store` in sync with `runtime` for the store's current viewer. Returns the unbind
 * function (call it on unmount; safe to call twice, e.g. under React Strict Mode).
 */
export function bindRuntime(runtime: MatchRuntime, store: MatchViewStore): () => void {
  let active = true;
  const push = () => {
    if (!active) return;
    store.getState().applySnapshot(runtime.getSnapshot(store.getState().viewer));
  };
  const unsubRuntime = runtime.subscribe(push);
  // re-project when the viewer changes (hot-seat hand-over)
  const unsubViewer = store.subscribe((s, prev) => {
    if (s.viewer !== prev.viewer) push();
  });
  push();
  return () => {
    active = false;
    unsubRuntime();
    unsubViewer();
  };
}

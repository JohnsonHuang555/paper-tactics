/**
 * Match View Store (Phase 3A / 3A.1) — the SAFE match data a screen renders: one viewer's
 * PlayerView and runtime metadata. It is filled only from RuntimeSnapshot, so it can never hold
 * MatchState, seeds, RNG, the opponent's hand / deck order or — during secret deployment —
 * anything about the opponent's army. No rule logic lives here.
 *
 * Viewer-switch contract (3A.1 F05, hot-seat hand-over):
 * - `viewer` is never set on its own: it always comes from the same snapshot as `view`, in ONE
 *   store update, so no observable state pairs a viewer with another seat's view;
 * - a new event stream (other viewer, new match / reset) clears `lastSubmit` in that update;
 * - bindMatchStores clears the Interaction and Presentation stores BEFORE the view store
 *   switches, so nothing of the previous player (selection, card instance ids, queued draws,
 *   presentation snapshot) is observable together with the next player's view.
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
  SubmitOptions,
  SubmitResult,
  TimerInfo,
  ViewerKey,
} from '../runtime/runtime-types';
import type { InteractionStore } from './interaction-store';
import type { PresentationStore } from './presentation-store';

export interface MatchViewState {
  readonly viewer: ViewerKey;
  /** Event stream of `view` (match generation + viewer). */
  readonly eventStream: string;
  readonly status: RuntimeStatus;
  readonly settings: PublicMatchSettings | null;
  readonly humanSeats: readonly Seat[];
  readonly view: PlayerView | null;
  readonly viewVersion: string;
  /** Deadline (runtime clock). Render remaining = deadlineAt − runtime.now(). */
  readonly timer: TimerInfo | null;
  readonly awaiting: Awaiting;
  readonly lastEventSeq: number;
  /** Outcome of the last local submission of THIS viewer in THIS stream (feedback only). */
  readonly lastSubmit: SubmitResult | null;
}

export interface MatchViewActions {
  /** Replace the safe snapshot atomically (viewer + view + metadata in one update). */
  applySnapshot(s: RuntimeSnapshot): void;
  setLastSubmit(r: SubmitResult | null): void;
}

export type MatchViewStore = StoreApi<MatchViewState & MatchViewActions>;

export function createMatchViewStore(): MatchViewStore {
  return createStore<MatchViewState & MatchViewActions>()((set, get) => ({
    viewer: 'SPECTATOR',
    eventStream: 'none',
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
      const sameStream = get().eventStream === s.eventStream;
      set({
        viewer: s.viewer,
        eventStream: s.eventStream,
        status: s.status,
        settings: s.settings,
        humanSeats: s.humanSeats,
        view: s.view,
        viewVersion: s.viewVersion,
        timer: s.timer,
        awaiting: s.awaiting,
        lastEventSeq: s.lastEventSeq,
        ...(sameStream ? {} : { lastSubmit: null }),
      });
    },
    setLastSubmit: (r) => {
      set({ lastSubmit: r });
    },
  }));
}

export interface MatchStores {
  readonly view: MatchViewStore;
  readonly interaction?: InteractionStore;
  readonly presentation?: PresentationStore;
}

export interface MatchStoreBinding {
  /** Hot-seat hand-over: atomically switch every store to `viewer`. */
  switchViewer(viewer: ViewerKey): void;
  /**
   * Submit for the current viewer. `expectedViewVersion` defaults to the current view version;
   * an operation started earlier passes its ORIGIN version (Phase 3B.1 F01).
   */
  submit(action: unknown, options?: SubmitOptions): SubmitResult;
  readonly viewer: ViewerKey;
  /** Unbind (idempotent; safe under React Strict Mode double cleanup). */
  unbind(): void;
}

/**
 * Keep the stores in sync with `runtime` for one viewer. The runtime subscription is scoped to
 * that viewer, so the stores update only when something this viewer can see changes.
 */
export function bindMatchStores(
  runtime: MatchRuntime,
  stores: MatchStores,
  initialViewer: ViewerKey,
): MatchStoreBinding {
  let viewer = initialViewer;
  let active = true;
  let unsub: () => void = () => undefined;

  const push = () => {
    if (!active) return;
    const snap = runtime.getSnapshot(viewer);
    const current = stores.view.getState();
    if (current.eventStream !== snap.eventStream) {
      // another viewer or another match: drop everything of the previous one FIRST
      stores.interaction?.getState().clear(snap.viewVersion);
      stores.presentation?.getState().reset(snap.eventStream);
    } else {
      stores.interaction?.getState().syncViewVersion(snap.viewVersion);
    }
    stores.view.getState().applySnapshot(snap);
  };
  const listen = () => {
    unsub();
    unsub = runtime.subscribe(push, viewer);
  };
  listen();
  push();

  return {
    get viewer() {
      return viewer;
    },
    switchViewer(next) {
      if (!active) return;
      viewer = next;
      listen();
      push();
    },
    submit(action, options = {}) {
      const s = stores.view.getState();
      const seat = s.viewer;
      // F09: remember the stream this submission belongs to. submitAction notifies listeners
      // synchronously, and one of them may switch the viewer (hot-seat hand-over) or reset the
      // match; the result then belongs to a stream that is no longer shown and must not land
      // in the new viewer's store.
      const stream = s.eventStream;
      const r: SubmitResult =
        seat === 'SPECTATOR'
          ? { status: 'WRONG_SEAT', message: 'a spectator view cannot submit actions' }
          : runtime.submitAction(seat, action, {
              ...options,
              expectedViewVersion: options.expectedViewVersion ?? s.viewVersion,
            });
      const now = stores.view.getState();
      if (active && now.eventStream === stream && now.viewer === seat) now.setLastSubmit(r);
      return r;
    },
    unbind() {
      if (!active) return;
      active = false;
      unsub();
    },
  };
}

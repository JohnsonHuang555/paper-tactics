/**
 * Presentation Store (Phase 3A contract; Phase 3B F10 stream isolation; the animation player
 * itself is Phase 3C).
 *
 * Pipeline (Gameplay UX V2.1, docs/ANIMATION_SPEC.md):
 *   Engine → projected events (runtime.getEvents) → Animation Queue → Presentation State.
 * The queue holds PROJECTED events only; playing them never changes a game result — the
 * formal PlayerView is already final when an item is queued. `snapshot` is the view shown
 * while the queue plays (the view BEFORE the queued events); when playback ends the screen
 * returns to the live PlayerView.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { PlayerView } from '../../../game/view/player-view';
import type { ProjectedEventEntry } from '../runtime/runtime-types';

export type AnimationSpeed = 'NORMAL' | 'FAST' | 'SIMPLE';
export type PlaybackStatus = 'IDLE' | 'PLAYING' | 'SKIPPING';

export interface PresentationState {
  readonly queue: readonly ProjectedEventEntry[];
  readonly speed: AnimationSpeed;
  readonly playback: PlaybackStatus;
  readonly snapshot: PlayerView | null;
  /**
   * Event stream the queue and cursor belong to (RuntimeSnapshot.eventStream = match generation
   * + viewer). `seq` numbers are only comparable inside one stream.
   */
  readonly stream: string | null;
  /** Highest event seq of `stream` already handed to the queue (so nothing is queued twice). */
  readonly queuedThrough: number;
}

export interface PresentationActions {
  /**
   * Queue events of `stream` with seq > queuedThrough, keeping `snapshot` as the pre-event view.
   * F10: only the ACTIVE stream (set by `reset(stream)`, i.e. by bindMatchStores when the viewer
   * or match changes) is accepted. Events of any other stream — a late callback of the previous
   * viewer or match — are ignored and never switch the active stream. Returns whether accepted.
   */
  enqueue(
    events: readonly ProjectedEventEntry[],
    snapshot: PlayerView | null,
    stream: string,
  ): boolean;
  /** Remove and return the next item (null when empty; playback becomes IDLE). */
  dequeue(): ProjectedEventEntry | null;
  /** Drop everything queued (skip / reconnect): the live PlayerView is shown at once. */
  skip(): void;
  setSpeed(speed: AnimationSpeed): void;
  /** New match or viewer: forget queue, snapshot and cursor (optionally starting `stream`). */
  reset(stream?: string | null): void;
}

export type PresentationStore = StoreApi<PresentationState & PresentationActions>;

export function createPresentationStore(speed: AnimationSpeed = 'NORMAL'): PresentationStore {
  return createStore<PresentationState & PresentationActions>()((set, get) => ({
    queue: [],
    speed,
    playback: 'IDLE',
    snapshot: null,
    stream: null,
    queuedThrough: 0,
    enqueue: (events, snapshot, stream) => {
      const s = get();
      if (s.stream === null || s.stream !== stream) return false;
      const fresh = events.filter((e) => e.seq > s.queuedThrough);
      if (fresh.length === 0) return true;
      set({
        queue: [...s.queue, ...fresh],
        queuedThrough: fresh.at(-1)?.seq ?? s.queuedThrough,
        snapshot: s.queue.length === 0 ? snapshot : s.snapshot,
        playback: 'PLAYING',
      });
      return true;
    },
    dequeue: () => {
      const [head, ...rest] = get().queue;
      if (head === undefined) {
        set({ playback: 'IDLE', snapshot: null });
        return null;
      }
      set({ queue: rest });
      return head;
    },
    skip: () => {
      set({ queue: [], playback: 'IDLE', snapshot: null });
    },
    setSpeed: (sp) => {
      set({ speed: sp });
    },
    reset: (stream = null) => {
      set({ queue: [], playback: 'IDLE', snapshot: null, queuedThrough: 0, stream });
    },
  }));
}

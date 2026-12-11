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
import type { PlayerView, ViewUnit } from '../../../game/view/player-view';
import type { AnimStep } from '../ui/model/animation-timeline';
import type { ProjectedEventEntry } from '../runtime/runtime-types';

/** NORMAL 1× (default), FAST ≈ 2×, SIMPLE = essential feedback only, OFF = no animation. */
export type AnimationSpeed = 'NORMAL' | 'FAST' | 'SIMPLE' | 'OFF';

/** Viewport rectangle (CSS px) captured at the moment it is needed — never cached long-term. */
export interface ScreenRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** One visual effect of a playing step (CSS / WAAPI animate it; the store is not per frame). */
export interface ActiveEffect {
  readonly id: number;
  readonly step: AnimStep;
  readonly startedAt: number;
  readonly durationMs: number;
  /** CAST of an own card: where the card was in the hand when it was submitted. */
  readonly fromRect: ScreenRect | null;
  /** Phase 3C.1 F06: viewport size / scroll when `fromRect` was captured. */
  readonly fromViewport: {
    readonly w: number;
    readonly h: number;
    readonly sx: number;
    readonly sy: number;
  } | null;
}

/**
 * Phase 3C Presentation State: what the board shows WHILE a batch plays (positions, HP and
 * shields before / during the step, units hidden behind an effect, active effects). null =
 * show the official PlayerView. It never feeds back into the authoritative state.
 */
export interface AnimationBoard {
  readonly units: readonly ViewUnit[];
  readonly hidden: readonly string[];
  readonly effects: readonly ActiveEffect[];
  /** Own cards that just entered the hand (draw animation). */
  readonly freshCards: readonly string[];
}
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
  /** Presentation board of the playing batch (null = idle, official view shown). */
  readonly board: AnimationBoard | null;
  /**
   * Phase 3C.1 F01: owner generation of the active stream's playback. `claim` hands out a new
   * one (a new director); guarded calls of an older owner — even on the same stream — are no-ops.
   * 0 = nobody has claimed this stream.
   */
  readonly owner: number;
}

/** Guard for destructive calls: only the current owner of the active stream may act. */
export interface PlaybackGuard {
  readonly stream: string;
  readonly owner: number;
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
  /*
   * Phase 3D F08 — playback operations (Director only). Every destructive playback call takes a
   * MANDATORY guard: it acts only when `guard` is the current owner of the active stream
   * (`claim`). There is no unguarded variant; the binding's formal reset is `reset(stream)`.
   */
  /**
   * Phase 3C: start playing from `seq` (history up to it is never animated — a new subscription
   * does not replay the match).
   */
  markThrough(guard: PlaybackGuard, seq: number): void;
  /** Publish the presentation board (null = idle, official view shown). */
  setBoard(guard: PlaybackGuard, board: AnimationBoard | null): void;
  /** Remove and return the next item (null when empty — playback IDLE — or not the owner). */
  dequeue(guard: PlaybackGuard): ProjectedEventEntry | null;
  /** Drop everything queued and the board (skip / OFF / failure). */
  skip(guard: PlaybackGuard): void;
  /** Phase 3C.1 F01: become the playback owner of the active `stream` (0 if not active). */
  claim(stream: string): number;
  /** True when `guard` is the current owner of the active stream. */
  owns(guard: PlaybackGuard): boolean;
  setSpeed(speed: AnimationSpeed): void;
  /**
   * Formal reset — Runtime / Store binding only (bindMatchStores): new match or viewer, forget
   * queue, snapshot, board and cursor (optionally starting `stream`). Any current owner loses
   * ownership because the stream changes (or, for the same stream, the next `claim` bumps it).
   */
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
    board: null,
    owner: 0,
    claim: (stream) => {
      const s = get();
      if (s.stream !== stream) return 0;
      const owner = s.owner + 1;
      set({ owner });
      return owner;
    },
    owns: (g) => {
      const s = get();
      return g.owner !== 0 && s.stream === g.stream && s.owner === g.owner;
    },
    markThrough: (guard, seq) => {
      const s = get();
      if (!s.owns(guard)) return;
      set({
        queue: [],
        queuedThrough: Math.max(s.queuedThrough, seq),
        snapshot: null,
        board: null,
      });
    },
    setBoard: (guard, board) => {
      if (!get().owns(guard)) return;
      set({ board, playback: board === null && get().queue.length === 0 ? 'IDLE' : 'PLAYING' });
    },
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
    dequeue: (guard) => {
      if (!get().owns(guard)) return null;
      const [head, ...rest] = get().queue;
      if (head === undefined) {
        set({ playback: 'IDLE', snapshot: null });
        return null;
      }
      set({ queue: rest });
      return head;
    },
    skip: (guard) => {
      if (!get().owns(guard)) return;
      set({ queue: [], playback: 'IDLE', snapshot: null, board: null });
    },
    setSpeed: (sp) => {
      set({ speed: sp });
    },
    reset: (stream = null) => {
      set({ queue: [], playback: 'IDLE', snapshot: null, queuedThrough: 0, stream, board: null });
    },
  }));
}

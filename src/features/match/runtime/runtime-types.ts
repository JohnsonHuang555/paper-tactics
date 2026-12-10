/**
 * MatchRuntime — the minimal contract the UI uses to play a match (Phase 3A).
 * Implemented locally by LocalMatchController; a later remote runtime implements the same
 * interface over the network. The UI receives ONLY safe data: PlayerView, legal-action
 * answers, projected events and timer deadlines — never MatchState, seeds or RNG.
 */
import type { CardChoice, NextCardChoices } from '../../../game/cards/legal-card-actions';
import type { CardMode } from '../../../game/domain/card';
import type { GameErrorCode } from '../../../game/domain/error';
import type { MatchAction } from '../../../game/domain/action';
import type { Seat } from '../../../game/domain/unit';
import type { PlayerEvent } from '../../../game/view/event-projection';
import type { PlayerView } from '../../../game/view/player-view';
import type { DeadlineKind } from './timer-controller';
import type { PublicMatchSettings } from './match-settings';

export type RuntimeStatus = 'IDLE' | 'RUNNING' | 'FINISHED' | 'DISPOSED';

/** Live deadline in runtime clock milliseconds (null kind = no deadline, e.g. 不限時 turns). */
export interface TimerInfo {
  readonly kind: DeadlineKind;
  readonly startedAt: number;
  readonly deadlineAt: number;
  readonly durationMs: number;
}

/** Who must act next, from the viewer's side (no hidden information). */
export type Awaiting =
  | { readonly kind: 'NONE' }
  | { readonly kind: 'HUMAN'; readonly seats: readonly Seat[] }
  | { readonly kind: 'AI'; readonly seat: Seat }
  | { readonly kind: 'SYSTEM' };

export interface ProjectedEventEntry {
  /** Per-viewer sequence number (1, 2, …), restarts with every match. */
  readonly seq: number;
  readonly event: PlayerEvent;
}

/** Immutable per-viewer snapshot; the same object is returned until something changes. */
export interface RuntimeSnapshot {
  readonly status: RuntimeStatus;
  /** Increments on every runtime change (any seat); stable between changes. */
  readonly revision: number;
  readonly viewer: Seat;
  readonly settings: PublicMatchSettings | null;
  /** Seats a local human controls (PLAYER_VS_AI: one; HOT_SEAT: both). */
  readonly humanSeats: readonly Seat[];
  readonly view: PlayerView | null;
  /**
   * Opaque per-viewer version of `view`. Send it back as `expectedViewVersion`; a mismatch
   * means the action was built from an outdated view (STALE). It never reveals opponent
   * activity during secret deployment (deployment uses the viewer's own revision only).
   */
  readonly viewVersion: string;
  readonly timer: TimerInfo | null;
  readonly awaiting: Awaiting;
  /** Last projected event sequence number for this viewer. */
  readonly lastEventSeq: number;
}

export type SubmitStatus = 'ACCEPTED' | 'REJECTED' | 'STALE' | 'WRONG_SEAT' | 'TIMEOUT';

export type SubmitResult =
  | {
      readonly status: 'ACCEPTED';
      readonly viewVersion: string;
      /** Events of this action, projected for the submitting seat. */
      readonly events: readonly ProjectedEventEntry[];
    }
  | {
      readonly status: 'REJECTED';
      /** Engine error code, or a runtime reason. */
      readonly code: GameErrorCode | 'NOT_RUNNING' | 'MALFORMED_SUBMISSION';
      readonly message: string;
    }
  | {
      readonly status: 'STALE';
      readonly reason: 'VIEW_VERSION' | 'DUPLICATE';
      readonly currentViewVersion: string;
    }
  | { readonly status: 'WRONG_SEAT'; readonly message: string }
  | {
      /** The deadline had already passed: the timeout was applied instead of the action. */
      readonly status: 'TIMEOUT';
      readonly kind: DeadlineKind;
    };

export interface SubmitOptions {
  /** viewVersion the action was built from; mismatch → STALE (nothing applied). */
  readonly expectedViewVersion?: string;
  /** Client id for de-duplication: a repeated id → STALE / DUPLICATE (nothing applied). */
  readonly clientActionId?: string;
}

export interface MatchRuntime {
  /** Start a NEW match with these settings (validated, frozen). Ends any current match. */
  startMatch(settings: unknown): { ok: true } | { ok: false; issues: readonly string[] };
  /** Start a new match with the same settings (fresh seeds unless the settings fixed them). */
  resetMatch(): { ok: true } | { ok: false; issues: readonly string[] };
  getSnapshot(viewer: Seat): RuntimeSnapshot;
  /** Called after every change; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  submitAction(seat: Seat, action: unknown, options?: SubmitOptions): SubmitResult;
  /** Legal actions of `seat` (empty when it may not act now). */
  getLegalActions(seat: Seat): readonly MatchAction[];
  /** Next legal card choices after `prefix` (battle, own turn), from the engine. */
  getNextCardChoices(
    seat: Seat,
    cardInstanceId: string,
    mode: CardMode,
    prefix?: readonly CardChoice[],
  ): NextCardChoices;
  /** Projected events for `viewer` with seq > `afterSeq`. */
  getEvents(viewer: Seat, afterSeq?: number): readonly ProjectedEventEntry[];
  /** Runtime clock (ms), for rendering remaining time = timer.deadlineAt − now(). */
  now(): number;
  /** Re-check deadlines now (hosts call it on visibility change / focus). */
  poll(): void;
  /** End everything: timers, AI tasks, listeners. Later calls are refused. */
  dispose(): void;
}

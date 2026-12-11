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
import type { GameResult } from '../../../game/domain/game-state';
import type { Position } from '../../../game/domain/position';
import type { Seat } from '../../../game/domain/unit';
import type { PlayerEvent } from '../../../game/view/event-projection';
import type { PlayerView } from '../../../game/view/player-view';
import type { DeadlineKind } from './timer-controller';
import type { PublicMatchSettings } from './match-settings';

export type RuntimeStatus = 'IDLE' | 'RUNNING' | 'FINISHED' | 'DISPOSED';

/**
 * Who a snapshot / event stream is for. A seat is honoured only when a LOCAL HUMAN controls
 * it (PLAYER_VS_AI: the human seat; HOT_SEAT: both). Anything else — the AI seat, an invalid
 * value — is answered with the PUBLIC spectator projection, never silently with seat 0.
 */
export type ViewerKey = Seat | 'SPECTATOR';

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
  /**
   * Phase 3C: action batch — all events of one engine result (one action / system command)
   * share it; increasing within a match. Used to group animation steps; no game data.
   */
  readonly batch: number;
  readonly event: PlayerEvent;
}

/**
 * Deeply frozen per-viewer snapshot; the same object is returned until something THIS viewer
 * can see changes (so `revision` and notifications never reveal hidden activity, e.g. the
 * opponent's secret deployment edits).
 */
export interface RuntimeSnapshot {
  readonly status: RuntimeStatus;
  /** Per-viewer counter: increments only when this viewer's snapshot content changes. */
  readonly revision: number;
  /** The projection actually used (see ViewerKey). */
  readonly viewer: ViewerKey;
  /**
   * Identity of this viewer's event stream (match generation + viewer). Event `seq` values are
   * only comparable within one stream: a new match or another viewer starts a new stream.
   */
  readonly eventStream: string;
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
  /**
   * viewVersion the action was built from; mismatch → STALE (nothing applied). It carries the
   * match generation, so an action built in an earlier match is always STALE. Player UIs must
   * always send it (Phase 3B contract); it is optional only for tests / tooling.
   */
  readonly expectedViewVersion?: string;
  /** Client id for de-duplication, per seat and match: a repeated id → STALE / DUPLICATE. */
  readonly clientActionId?: string;
}

/**
 * Safe action preview (Phase 3B §14): what an own MOVE / ATTACK / PLAY_CARD WOULD do, computed by
 * the formal engine on a throw-away copy. Only public consequences of the action itself:
 * moves, damage breakdowns, shields, removals and a game result. Nothing hidden (hands, decks,
 * draws, RNG) is part of it, and nothing in the live match changes.
 */
export interface PreviewMove {
  readonly unitId: string;
  readonly from: Position;
  readonly to: Position;
  readonly path: readonly Position[];
  readonly stoppedByZoneOfControl: boolean;
}
export interface PreviewDamage {
  readonly attackerId: string;
  readonly targetId: string;
  readonly baseDamage: number;
  readonly counterBonus: number;
  readonly cardBonus: number;
  readonly absorbedDamage: number;
  readonly hpLoss: number;
  readonly remainingHp: number;
  readonly remainingShield: number;
  readonly killed: boolean;
}
export type ActionPreview =
  | {
      readonly ok: true;
      readonly apCost: number;
      readonly moves: readonly PreviewMove[];
      readonly damage: readonly PreviewDamage[];
      readonly shields: readonly { readonly unitId: string; readonly shield: number }[];
      readonly removedUnitIds: readonly string[];
      readonly result: GameResult | null;
    }
  | { readonly ok: false; readonly code: string };

export interface MatchRuntime {
  /** Start a NEW match with these settings (validated, frozen). Ends any current match. */
  startMatch(settings: unknown): { ok: true } | { ok: false; issues: readonly string[] };
  /** Start a new match with the same settings (fresh seeds unless the settings fixed them). */
  resetMatch(): { ok: true } | { ok: false; issues: readonly string[] };
  getSnapshot(viewer: ViewerKey): RuntimeSnapshot;
  /**
   * Called after a change; returns the unsubscribe function. With `viewer`, only when that
   * viewer's snapshot changed (what a player UI should use); without, after any change.
   */
  subscribe(listener: () => void, viewer?: ViewerKey): () => void;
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
  /**
   * Dry-run preview of an own BASIC_MOVE / BASIC_ATTACK / PLAY_CARD (local human seat, own
   * turn). Never changes state, RNG, AP or hand. Other action types are refused.
   */
  previewAction(seat: Seat, action: unknown): ActionPreview;
  /** Deeply frozen projected events of `viewer`'s stream with seq > `afterSeq`. */
  getEvents(viewer: ViewerKey, afterSeq?: number): readonly ProjectedEventEntry[];
  /** Runtime clock (ms), for rendering remaining time = timer.deadlineAt − now(). */
  now(): number;
  /** Re-check deadlines now (hosts call it on visibility change / focus). */
  poll(): void;
  /** End everything: timers, AI tasks, listeners. Later calls are refused. */
  dispose(): void;
}

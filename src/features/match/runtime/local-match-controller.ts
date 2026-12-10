/**
 * LocalMatchController (Phase 3A) — the authoritative host of ONE local match at a time.
 *
 * It alone holds the MatchState (a private field, never returned). Everything leaves through
 * the MatchRuntime contract as safe data: PlayerView, legal-action answers for local human
 * seats, projected events and deadlines. Every rule decision is the formal engine's
 * (applyMatchAction / applyMatchSystemCommand / createAgentContext / getNextCardChoices);
 * this class only sequences them, checks WHO may submit, owns the deadlines and drives
 * the AI seat.
 *
 * This is an ARCHITECTURAL information boundary for local play, not anti-cheat: the whole
 * match runs on the player's device (a local player could read memory). Online security
 * needs the server-side runtime of a later phase.
 */
import { createAgentContext } from '../../../game/ai/agent-context';
import { createAgentRandomState, type AgentRandomState } from '../../../game/ai/agent-random';
import type { StrategyConfig } from '../../../game/ai/ai-config';
import {
  getNextCardChoices as engineNextCardChoices,
  type CardChoice,
  type NextCardChoices,
} from '../../../game/cards/legal-card-actions';
import type { Ruleset } from '../../../game/config/ruleset';
import type { MatchAction, MatchSystemCommand } from '../../../game/domain/action';
import type { CardMode } from '../../../game/domain/card';
import { getMatchStateVersion, type MatchState } from '../../../game/domain/match';
import type { MatchEvent } from '../../../game/domain/match-event';
import { otherSeat, SEATS, type Seat } from '../../../game/domain/unit';
import {
  applyMatchAction,
  applyMatchSystemCommand,
  createMatch,
} from '../../../game/match/match-engine';
import { validateMatchState } from '../../../game/match/match-validation';
import { projectEventsForPlayer } from '../../../game/view/event-projection';
import { projectPlayerState } from '../../../game/view/player-view';
import { InlineAiRunner, type AiDecisionResponse, type AiRunner } from './ai-runner';
import {
  parseMatchSettings,
  publicSettings,
  rulesetOf,
  strategyConfigOf,
  turnSecondsOf,
  type MatchSettings,
} from './match-settings';
import type {
  Awaiting,
  MatchRuntime,
  ProjectedEventEntry,
  RuntimeSnapshot,
  RuntimeStatus,
  SubmitOptions,
  SubmitResult,
  TimerInfo,
} from './runtime-types';
import { TimerController, type ActiveDeadline, type DeadlineSpec } from './timer-controller';
import type { TimeSource } from './time-source';

export interface LocalMatchControllerOptions {
  readonly time: TimeSource;
  /** uint32 entropy for seeds and match ids when the settings fix none (browser: crypto). */
  readonly entropy: () => number;
  /** AI runner (default: same-thread InlineAiRunner). The controller disposes it. */
  readonly aiRunner?: AiRunner;
  /** Delay of the default inline runner (ms). */
  readonly aiDelayMs?: number;
  /** Enables getDevDiagnostics() (the /dev/runtime page only — never a player UI). */
  readonly devDiagnostics?: boolean;
}

/**
 * DEVELOPMENT DIAGNOSTICS — contains the secret seeds. Only for the explicitly marked
 * /dev/runtime page; never part of RuntimeSnapshot or a UI store.
 */
export interface DevDiagnostics {
  readonly matchId: string;
  readonly matchSeed: number;
  readonly aiSeed: number;
  readonly rulesetVersion: string;
  readonly stateKind: MatchState['kind'];
  readonly matchStateVersion: number;
  readonly validationIssues: readonly string[];
  readonly generation: number;
  readonly aiPendingRequest: number | null;
  readonly staleAiResults: number;
  readonly appliedTimeouts: number;
}

const STALE_ENGINE_CODES = new Set(['NOT_YOUR_TURN', 'INVALID_SEAT']);
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

interface Active {
  readonly settings: MatchSettings;
  readonly rules: Ruleset;
  readonly generation: number;
  readonly matchSeed: number;
  readonly aiSeed: number;
  readonly humanSeats: readonly Seat[];
  readonly aiSeat: Seat | null;
  readonly aiConfig: StrategyConfig | null;
  state: MatchState;
  aiRandom: AgentRandomState | null;
  readonly logs: [ProjectedEventEntry[], ProjectedEventEntry[]];
  readonly clientIds: Set<string>;
}

export class LocalMatchController implements MatchRuntime {
  private readonly time: TimeSource;
  private readonly entropy: () => number;
  private readonly ai: AiRunner;
  private readonly devEnabled: boolean;
  private readonly timer: TimerController<MatchSystemCommand>;
  private readonly listeners = new Set<() => void>();
  private readonly snapshots = new Map<Seat, RuntimeSnapshot>();
  private m: Active | null = null;
  private generation = 0;
  private revision = 0;
  private disposed = false;
  private aiSeq = 0;
  private aiPending: { readonly id: number; readonly viewVersion: string } | null = null;
  private staleAiResults = 0;
  private appliedTimeouts = 0;
  private notifying = false;

  constructor(options: LocalMatchControllerOptions) {
    this.time = options.time;
    this.entropy = options.entropy;
    this.ai = options.aiRunner ?? new InlineAiRunner(options.time, options.aiDelayMs ?? 0);
    this.devEnabled = options.devDiagnostics === true;
    this.timer = new TimerController(options.time, (d) => {
      this.onDeadline(d);
    });
  }

  // ------------------------------------------------------------------ lifecycle

  startMatch(input: unknown): { ok: true } | { ok: false; issues: readonly string[] } {
    if (this.disposed) return { ok: false, issues: ['runtime is disposed'] };
    const parsed = parseMatchSettings(input);
    if (!parsed.ok) return parsed;
    const settings = parsed.settings;
    const rules = rulesetOf(settings.rulesetId);
    const matchSeed = settings.seeds?.match ?? this.entropy() >>> 0;
    const aiSeed = settings.seeds?.ai ?? this.entropy() >>> 0;
    this.endCurrent();
    this.generation += 1;
    const matchId = `local-${this.generation}-${(this.entropy() >>> 0).toString(36)}`;
    const created = createMatch(rules, { matchId, seed: matchSeed });
    if (!created.ok) return { ok: false, issues: [created.error.message] };
    const aiSeat = settings.ai?.seat ?? null;
    this.m = {
      settings,
      rules,
      generation: this.generation,
      matchSeed,
      aiSeed,
      humanSeats: aiSeat === null ? [...SEATS] : [otherSeat(aiSeat)],
      aiSeat,
      aiConfig: settings.ai === null ? null : strategyConfigOf(settings.ai.profileId),
      state: created.state,
      aiRandom: aiSeat === null ? null : createAgentRandomState(aiSeed, aiSeat),
      logs: [[], []],
      clientIds: new Set(),
    };
    this.record(created.events);
    this.afterChange();
    return { ok: true };
  }

  resetMatch(): { ok: true } | { ok: false; issues: readonly string[] } {
    if (this.disposed) return { ok: false, issues: ['runtime is disposed'] };
    if (this.m === null) return { ok: false, issues: ['no match to reset'] };
    return this.startMatch(this.m.settings);
  }

  dispose(): void {
    if (this.disposed) return;
    this.endCurrent();
    this.timer.dispose();
    this.ai.dispose();
    this.disposed = true;
    this.m = null;
    this.bump();
    this.notify();
    this.listeners.clear();
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  // ------------------------------------------------------------------ queries

  now(): number {
    return this.time.now();
  }

  poll(): void {
    if (!this.disposed) this.timer.check();
  }

  subscribe(listener: () => void): () => void {
    if (this.disposed) return () => undefined;
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(viewer: Seat): RuntimeSnapshot {
    const seat: Seat = viewer === 1 ? 1 : 0;
    const cached = this.snapshots.get(seat);
    if (cached !== undefined && cached.revision === this.revision) return cached;
    const m = this.m;
    const d = this.timer.deadline;
    const timer: TimerInfo | null =
      m === null || d === null
        ? null
        : {
            kind: d.kind,
            startedAt: d.startedAt,
            deadlineAt: d.deadlineAt,
            durationMs: d.durationMs,
          };
    const snap: RuntimeSnapshot = Object.freeze({
      status: this.status(),
      revision: this.revision,
      viewer: seat,
      settings: m === null ? null : publicSettings(m.settings),
      humanSeats: m === null ? [] : m.humanSeats,
      view: m === null ? null : projectPlayerState(m.state, m.rules, seat),
      viewVersion: m === null ? 'none' : this.viewVersion(m, seat),
      timer,
      awaiting: this.awaiting(),
      lastEventSeq: m === null ? 0 : (m.logs[seat].at(-1)?.seq ?? 0),
    });
    this.snapshots.set(seat, snap);
    return snap;
  }

  getLegalActions(seat: Seat): readonly MatchAction[] {
    const m = this.m;
    if (m === null || this.disposed || !m.humanSeats.includes(seat)) return [];
    const c = createAgentContext(m.state, m.rules, seat);
    return c.ok ? c.context.legalActions : [];
  }

  getNextCardChoices(
    seat: Seat,
    cardInstanceId: string,
    mode: CardMode,
    prefix: readonly CardChoice[] = [],
  ): NextCardChoices {
    const m = this.m;
    if (m === null || this.disposed || !m.humanSeats.includes(seat) || m.state.kind !== 'BATTLE')
      return { choices: [], canFinish: false };
    return engineNextCardChoices(m.state.battle, m.rules, seat, cardInstanceId, mode, prefix);
  }

  getEvents(viewer: Seat, afterSeq = 0): readonly ProjectedEventEntry[] {
    const m = this.m;
    if (m === null) return [];
    return m.logs[viewer === 1 ? 1 : 0].filter((e) => e.seq > afterSeq);
  }

  /** DEVELOPMENT ONLY (see DevDiagnostics). Throws unless enabled at construction. */
  getDevDiagnostics(): DevDiagnostics | null {
    if (!this.devEnabled) throw new Error('dev diagnostics are disabled for this runtime');
    const m = this.m;
    if (m === null) return null;
    return {
      matchId: m.state.matchId,
      matchSeed: m.matchSeed,
      aiSeed: m.aiSeed,
      rulesetVersion: m.rules.version,
      stateKind: m.state.kind,
      matchStateVersion: getMatchStateVersion(m.state),
      validationIssues: validateMatchState(m.state, m.rules),
      generation: m.generation,
      aiPendingRequest: this.aiPending?.id ?? null,
      staleAiResults: this.staleAiResults,
      appliedTimeouts: this.appliedTimeouts,
    };
  }

  // ------------------------------------------------------------------ actions

  submitAction(seat: Seat, action: unknown, options: SubmitOptions = {}): SubmitResult {
    const m = this.m;
    if (this.disposed || m === null)
      return { status: 'REJECTED', code: 'NOT_RUNNING', message: 'no running match' };
    // also covers anything that is not seat 0 / 1 (humanSeats holds valid seats only)
    if (!m.humanSeats.includes(seat))
      return { status: 'WRONG_SEAT', message: `seat ${seat} is not controlled by a local player` };
    if (!isObj(action))
      return {
        status: 'REJECTED',
        code: 'MALFORMED_SUBMISSION',
        message: 'action must be an object',
      };
    if (action['seat'] !== seat)
      return { status: 'WRONG_SEAT', message: 'action.seat must equal the submitting seat' };
    const id = options.clientActionId;
    if (id !== undefined) {
      if (m.clientIds.has(id))
        return {
          status: 'STALE',
          reason: 'DUPLICATE',
          currentViewVersion: this.viewVersion(m, seat),
        };
      m.clientIds.add(id);
    }
    // A deadline that has passed wins over the action (timeout first, inclusive of the deadline).
    const deadline = this.timer.deadline;
    if (this.timer.check()) return { status: 'TIMEOUT', kind: deadline?.kind ?? 'TURN' };
    const current = this.viewVersion(m, seat);
    if (options.expectedViewVersion !== undefined && options.expectedViewVersion !== current)
      return { status: 'STALE', reason: 'VIEW_VERSION', currentViewVersion: current };

    const r = applyMatchAction(m.state, m.rules, action);
    if (!r.ok) {
      return STALE_ENGINE_CODES.has(r.error.code)
        ? { status: 'WRONG_SEAT', message: r.error.message }
        : { status: 'REJECTED', code: r.error.code, message: r.error.message };
    }
    const from = m.logs[seat].at(-1)?.seq ?? 0;
    m.state = r.state;
    this.record(r.events);
    this.afterChange();
    return {
      status: 'ACCEPTED',
      viewVersion: this.viewVersion(m, seat),
      events: m.logs[seat].filter((e) => e.seq > from),
    };
  }

  // ------------------------------------------------------------------ internals

  private status(): RuntimeStatus {
    if (this.disposed) return 'DISPOSED';
    if (this.m === null) return 'IDLE';
    return this.m.state.kind === 'FINISHED' ? 'FINISHED' : 'RUNNING';
  }

  private viewVersion(m: Active, seat: Seat): string {
    const s = m.state;
    switch (s.kind) {
      case 'DEPLOYMENT': {
        const d = s.deployments[seat];
        return `g${m.generation}:D:${d.revision}:${d.locked ? 1 : 0}`;
      }
      case 'REVEAL':
        return `g${m.generation}:R`;
      case 'BATTLE':
      case 'FINISHED':
        return `g${m.generation}:B:${getMatchStateVersion(s) - s.revealVersion}`;
    }
  }

  private awaiting(): Awaiting {
    const m = this.m;
    if (m === null || this.disposed) return { kind: 'NONE' };
    const s = m.state;
    switch (s.kind) {
      case 'FINISHED':
        return { kind: 'NONE' };
      case 'REVEAL':
        return { kind: 'SYSTEM' };
      case 'DEPLOYMENT': {
        const humans = m.humanSeats.filter((x) => !s.deployments[x].locked);
        if (humans.length > 0) return { kind: 'HUMAN', seats: humans };
        return m.aiSeat !== null && !s.deployments[m.aiSeat].locked
          ? { kind: 'AI', seat: m.aiSeat }
          : { kind: 'SYSTEM' };
      }
      case 'BATTLE': {
        const a = s.battle.turn.activeSeat;
        return a === m.aiSeat ? { kind: 'AI', seat: a } : { kind: 'HUMAN', seats: [a] };
      }
    }
  }

  private deadlineSpec(m: Active): DeadlineSpec<MatchSystemCommand> | null {
    const s = m.state;
    const g = `g${m.generation}`;
    switch (s.kind) {
      case 'DEPLOYMENT':
        return {
          kind: 'DEPLOYMENT',
          key: `${g}:deployment`,
          durationMs: m.settings.deploymentSeconds * 1000,
          command: { type: 'DEPLOYMENT_TIMEOUT', matchId: s.matchId, phase: 'DEPLOYMENT' },
        };
      case 'REVEAL':
        return {
          kind: 'REVEAL',
          key: `${g}:reveal`,
          durationMs: m.rules.deployment.revealSeconds * 1000,
          command: { type: 'REVEAL_COMPLETE', matchId: s.matchId, phase: 'REVEAL' },
        };
      case 'BATTLE': {
        // 不限時: no turn deadline at all (so never a turn TIMEOUT / AFK loss). Lone-king
        // countdown, no-progress and turn-limit draws are engine rules and unaffected.
        const sec = turnSecondsOf(m.settings.turnTime);
        if (sec === null) return null;
        const { turnNumber, activeSeat } = s.battle.turn;
        // Same key for ACTION and DISCARD of one turn → DISCARD shares the ACTION deadline.
        return {
          kind: 'TURN',
          key: `${g}:turn:${turnNumber}:${activeSeat}`,
          durationMs: sec * 1000,
          command: { type: 'TIMEOUT', matchId: s.matchId, turnNumber, seat: activeSeat },
        };
      }
      case 'FINISHED':
        return null;
    }
  }

  private onDeadline(d: ActiveDeadline<MatchSystemCommand>): void {
    const m = this.m;
    if (m === null || this.disposed) return;
    const r = applyMatchSystemCommand(m.state, m.rules, d.command);
    if (!r.ok) return; // stale (already moved on): the engine refused it, nothing changed
    if (d.kind === 'TURN') this.appliedTimeouts += 1;
    m.state = r.state;
    this.record(r.events);
    this.afterChange();
  }

  private record(events: readonly MatchEvent[]): void {
    const m = this.m;
    if (m === null) return;
    for (const seat of SEATS) {
      const log = m.logs[seat];
      for (const event of projectEventsForPlayer(events, seat)) {
        log.push({ seq: (log.at(-1)?.seq ?? 0) + 1, event });
      }
    }
  }

  private afterChange(): void {
    const m = this.m;
    if (m === null) return;
    this.timer.sync(this.deadlineSpec(m));
    this.bump();
    this.pumpAi();
    this.notify();
  }

  private bump(): void {
    this.revision += 1;
    this.snapshots.clear();
  }

  private notify(): void {
    if (this.notifying) return; // re-entrant changes are covered by the outer notification
    this.notifying = true;
    try {
      for (const l of [...this.listeners]) l();
    } finally {
      this.notifying = false;
    }
  }

  private endCurrent(): void {
    this.cancelAi();
    this.timer.sync(null);
    this.m = null;
  }

  // ------------------------------------------------------------------ AI seat

  private aiMustAct(m: Active): boolean {
    const seat = m.aiSeat;
    if (seat === null) return false;
    const s = m.state;
    if (s.kind === 'DEPLOYMENT') return !s.deployments[seat].locked;
    if (s.kind === 'BATTLE') return s.battle.turn.activeSeat === seat;
    return false;
  }

  private cancelAi(): void {
    if (this.aiPending !== null) this.ai.cancel(this.aiPending.id);
    this.aiPending = null;
  }

  private pumpAi(): void {
    const m = this.m;
    if (m === null || this.disposed || m.aiSeat === null || !this.aiMustAct(m)) {
      this.cancelAi();
      return;
    }
    const seat = m.aiSeat;
    const vv = this.viewVersion(m, seat);
    if (this.aiPending?.viewVersion === vv) return; // already deciding for this state
    this.cancelAi();
    const ctx = createAgentContext(m.state, m.rules, seat);
    if (
      !ctx.ok ||
      ctx.context.legalActions.length === 0 ||
      m.aiRandom === null ||
      m.aiConfig === null
    )
      return;
    this.aiSeq += 1;
    const id = this.aiSeq;
    const generation = m.generation;
    this.aiPending = { id, viewVersion: vv };
    this.ai.request(
      {
        requestId: id,
        generation,
        viewVersion: vv,
        rulesetId: m.rules.version,
        context: ctx.context,
        randomState: m.aiRandom,
        config: m.aiConfig,
      },
      (res) => {
        this.onAiResult(res, id, generation, vv);
      },
    );
  }

  private onAiResult(res: AiDecisionResponse, id: number, generation: number, vv: string): void {
    const m = this.m;
    // Drop answers for an old match, a cancelled request or a view that moved on.
    if (
      this.disposed ||
      m === null ||
      m.generation !== generation ||
      this.aiPending?.id !== id ||
      res.requestId !== id ||
      m.aiSeat === null ||
      this.viewVersion(m, m.aiSeat) !== vv
    ) {
      this.staleAiResults += 1;
      return;
    }
    this.aiPending = null;
    m.aiRandom = res.nextRandomState;
    const seat = m.aiSeat;
    const action = res.ok ? res.action : this.aiFallback(m, seat);
    if (action === null) return;
    // The AI's action goes through the same engine validation as a human's.
    let r = applyMatchAction(m.state, m.rules, action);
    if (!r.ok) {
      const fb = this.aiFallback(m, seat);
      if (fb === null) return;
      r = applyMatchAction(m.state, m.rules, fb);
      if (!r.ok) return;
    }
    m.state = r.state;
    this.record(r.events);
    this.afterChange();
  }

  /** Deterministic safe action if the AI cannot decide (keeps 不限時 matches from stalling). */
  private aiFallback(m: Active, seat: Seat): MatchAction | null {
    const c = createAgentContext(m.state, m.rules, seat);
    if (!c.ok) return null;
    const legal = c.context.legalActions;
    // END_TURN in battle; deployment: AUTO_COMPLETE, then (next round) LOCK
    const pick = ['END_TURN', 'LOCK_DEPLOYMENT', 'AUTO_COMPLETE_DEPLOYMENT', 'SELECT_DISCARDS'];
    return legal.find((a) => pick.includes(a.type)) ?? null;
  }
}

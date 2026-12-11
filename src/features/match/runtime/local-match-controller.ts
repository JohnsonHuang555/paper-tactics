/**
 * LocalMatchController (Phase 3A / 3A.1) — the authoritative host of ONE local match at a time.
 *
 * It alone holds the MatchState (a private field, never returned). Everything leaves through
 * the MatchRuntime contract as safe, deeply frozen data: PlayerView, legal-action answers for
 * local human seats, projected events and deadlines. Every rule decision is the formal
 * engine's (applyMatchAction / applyMatchSystemCommand / createAgentContext /
 * getNextCardChoices); this class only sequences them, checks WHO may submit or view, owns
 * the deadlines and drives the AI seat.
 *
 * Information boundary (3A.1 F03): private projections are served only for LOCAL HUMAN seats.
 * In PLAYER_VS_AI the AI seat (and any invalid viewer) gets the public spectator projection;
 * in HOT_SEAT both seats are human, so the UI may switch between them (a local hand-over, not
 * anti-cheat). The whole match runs on the player's device, so this is an ARCHITECTURAL
 * boundary for local play; online security needs the server-side runtime of a later phase.
 */
import { createAgentContext } from '../../../game/ai/agent-context';
import { createAgentRandomState, type AgentRandomState } from '../../../game/ai/agent-random';
import type { StrategyConfig } from '../../../game/ai/ai-config';
import {
  getNextCardChoices as engineNextCardChoices,
  type CardChoice,
  type NextCardChoices,
} from '../../../game/cards/legal-card-actions';
import { deepFreeze, type Ruleset } from '../../../game/config/ruleset';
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
import { deriveFirstSeat } from '../../../game/random/prng';
import { projectEventsForPlayer } from '../../../game/view/event-projection';
import { projectPlayerState } from '../../../game/view/player-view';
import {
  InlineAiRunner,
  isAiDecisionResponse,
  type AiDecisionResponse,
  type AiRunner,
} from './ai-runner';
import {
  parseMatchSettings,
  publicSettings,
  rulesetOf,
  strategyConfigOf,
  turnSecondsOf,
  type MatchSettings,
} from './match-settings';
import type { GameResult, GameState } from '../../../game/domain/game-state';
import type { Position } from '../../../game/domain/position';
import type {
  ActionPreview,
  Awaiting,
  MatchRuntime,
  PreviewDamage,
  ProjectedEventEntry,
  RuntimeSnapshot,
  RuntimeStatus,
  SubmitOptions,
  SubmitResult,
  TimerInfo,
  ViewerKey,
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
 * /dev/runtime page; never part of RuntimeSnapshot or a UI store. It holds no PlayerView,
 * hand or deployment of any seat.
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
  readonly rejectedAiActions: number;
  readonly appliedTimeouts: number;
}

/** Per-realm instance counter: event streams of two controller instances never collide (F10). */
let instanceSeq = 0;

const STALE_ENGINE_CODES = new Set(['NOT_YOUR_TURN', 'INVALID_SEAT']);
const VIEWER_KEYS: readonly ViewerKey[] = [0, 1, 'SPECTATOR'];
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

type Logs = Record<'0' | '1' | 'SPECTATOR', ProjectedEventEntry[]>;
const logOf = (logs: Logs, v: ViewerKey) =>
  logs[v === 'SPECTATOR' ? 'SPECTATOR' : v === 1 ? '1' : '0'];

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
  readonly logs: Logs;
  /** Phase 3C: number of recorded engine results (one per action / system command). */
  batches: number;
  /** `${seat}:${clientActionId}` — duplicates are per seat and per match. */
  readonly clientIds: Set<string>;
}

interface Listener {
  readonly fn: () => void;
  /** null = notified after any change (dev tooling); otherwise only for this viewer. */
  readonly viewer: unknown;
}

interface CachedSnapshot {
  readonly snap: RuntimeSnapshot;
  /** Serialized content (everything but `revision`) to detect real changes. */
  readonly content: string;
  /** Internal change counter the snapshot was last validated at. */
  readonly at: number;
}

export class LocalMatchController implements MatchRuntime {
  private readonly time: TimeSource;
  private readonly entropy: () => number;
  private readonly ai: AiRunner;
  private readonly devEnabled: boolean;
  private readonly timer: TimerController<MatchSystemCommand>;
  private readonly listeners = new Set<Listener>();
  private readonly snapshots = new Map<ViewerKey, CachedSnapshot>();
  private m: Active | null = null;
  private generation = 0;
  /** Internal change counter (never exposed: per-viewer revisions are). */
  private changes = 0;
  private disposed = false;
  private aiSeq = 0;
  private aiPending: { readonly id: number; readonly viewVersion: string } | null = null;
  private staleAiResults = 0;
  private rejectedAiActions = 0;
  private appliedTimeouts = 0;
  private notifying = false;
  private notifyAgain = false;
  /** Unique per controller instance (counter + entropy): part of every eventStream id. */
  private readonly instanceId: string;

  constructor(options: LocalMatchControllerOptions) {
    this.time = options.time;
    this.entropy = options.entropy;
    this.ai = options.aiRunner ?? new InlineAiRunner(options.time, options.aiDelayMs ?? 0);
    this.devEnabled = options.devDiagnostics === true;
    instanceSeq += 1;
    this.instanceId = `${instanceSeq.toString(36)}.${(this.entropy() >>> 0).toString(36)}`;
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
    if (!created.ok) throw new Error(`createMatch refused valid input: ${created.error.message}`);
    const aiSeat = settings.ai?.seat ?? null;
    this.m = {
      settings,
      rules,
      generation: this.generation,
      matchSeed,
      aiSeed,
      humanSeats: Object.freeze(aiSeat === null ? [...SEATS] : [otherSeat(aiSeat)]),
      aiSeat,
      aiConfig: settings.ai === null ? null : strategyConfigOf(settings.ai.profileId),
      state: created.state,
      aiRandom: aiSeat === null ? null : createAgentRandomState(aiSeed, aiSeat),
      logs: { '0': [], '1': [], SPECTATOR: [] },
      batches: 0,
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
    this.changes += 1;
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

  subscribe(listener: () => void, viewer?: ViewerKey): () => void {
    if (this.disposed) return () => undefined;
    const entry: Listener = { fn: listener, viewer: viewer ?? null };
    // baseline: the snapshot the subscriber can already read is not a "change"
    if (viewer !== undefined) this.seen.set(entry, this.getSnapshot(viewer));
    this.listeners.add(entry);
    return () => {
      this.listeners.delete(entry);
    };
  }

  getSnapshot(viewer: ViewerKey): RuntimeSnapshot {
    return this.snapshotOf(this.viewerOf(viewer));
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

  previewAction(seat: Seat, action: unknown): ActionPreview {
    const m = this.m;
    if (m === null || this.disposed || !m.humanSeats.includes(seat) || m.state.kind !== 'BATTLE')
      return { ok: false, code: 'NOT_AVAILABLE' };
    if (action === null || typeof action !== 'object') return { ok: false, code: 'MALFORMED' };
    const a = action as Record<string, unknown>;
    // Only actions without hidden consequences: no draws (conversion / end turn), no surrender.
    if (a['type'] !== 'BASIC_MOVE' && a['type'] !== 'BASIC_ATTACK' && a['type'] !== 'PLAY_CARD')
      return { ok: false, code: 'NOT_PREVIEWABLE' };
    if (a['seat'] !== seat) return { ok: false, code: 'WRONG_SEAT' };
    // The engine is pure: the live (frozen) state is never touched by a rejected / dry run.
    const r = applyMatchAction(m.state, m.rules, action);
    if (!r.ok) return { ok: false, code: r.error.code };
    let apCost = 0;
    const moves: {
      unitId: string;
      from: Position;
      to: Position;
      path: Position[];
      stoppedByZoneOfControl: boolean;
    }[] = [];
    const damage: PreviewDamage[] = [];
    const shields: { unitId: string; shield: number }[] = [];
    const removedUnitIds: string[] = [];
    let result: GameResult | null = null;
    for (const e of r.events) {
      if (e.type === 'AP_SPENT') {
        if (e.seat === seat) apCost += e.amount;
      } else if (e.type === 'UNIT_MOVED') {
        moves.push({
          unitId: e.unitId,
          from: { ...e.from },
          to: { ...e.to },
          path: e.path.map((p) => ({ ...p })),
          stoppedByZoneOfControl: e.stoppedByZoneOfControl,
        });
      } else if (e.type === 'DAMAGE_RESOLVED') {
        damage.push({
          attackerId: e.attackerId,
          targetId: e.targetId,
          baseDamage: e.baseDamage,
          counterBonus: e.counterBonus,
          cardBonus: e.cardBonus,
          absorbedDamage: e.absorbedDamage,
          hpLoss: e.hpLoss,
          remainingHp: e.remainingHp,
          remainingShield: e.remainingShield,
          killed: e.killed,
        });
      } else if (e.type === 'SHIELD_GRANTED') {
        shields.push({ unitId: e.unitId, shield: e.shield });
      } else if (e.type === 'UNIT_REMOVED') {
        removedUnitIds.push(e.unitId);
      } else if (e.type === 'GAME_FINISHED') {
        result = { ...e.result };
      }
    }
    return deepFreeze({ ok: true, apCost, moves, damage, shields, removedUnitIds, result });
  }

  /**
   * DEVELOPMENT ONLY (browser acceptance of every card): start a match from a prepared BATTLE
   * state instead of deployment. Throws unless devDiagnostics was enabled at construction; the
   * state must be valid for the settings' ruleset. Production never constructs such a runtime.
   */
  startDevScenario(
    input: unknown,
    battle: GameState,
  ): { ok: true } | { ok: false; issues: readonly string[] } {
    if (!this.devEnabled) throw new Error('dev scenarios are disabled for this runtime');
    if (this.disposed) return { ok: false, issues: ['runtime is disposed'] };
    const parsed = parseMatchSettings(input);
    if (!parsed.ok) return parsed;
    const settings = parsed.settings;
    const rules = rulesetOf(settings.rulesetId);
    this.endCurrent();
    this.generation += 1;
    const matchId = `dev-${this.generation}`;
    // a match seed whose derived first seat matches the prepared battle (engine invariant)
    let seed = settings.seeds?.match ?? 1;
    while (deriveFirstSeat(seed) !== battle.firstSeat) seed = (seed + 1) >>> 0;
    const state: MatchState = deepFreeze({
      kind: battle.phase === 'FINISHED' ? 'FINISHED' : 'BATTLE',
      matchId,
      rulesetVersion: rules.version,
      engineRandomVersion: battle.engineRandomVersion,
      seed,
      revealVersion: 0,
      battle: {
        ...(JSON.parse(JSON.stringify(battle)) as GameState),
        matchId,
        stateVersion: Math.max(1, battle.stateVersion),
      },
    });
    const issues = validateMatchState(state, rules);
    if (issues.length > 0) return { ok: false, issues };
    const aiSeat = settings.ai?.seat ?? null;
    const aiSeed = settings.seeds?.ai ?? 1;
    this.m = {
      settings,
      rules,
      generation: this.generation,
      matchSeed: state.seed,
      aiSeed,
      humanSeats: Object.freeze(aiSeat === null ? [...SEATS] : [otherSeat(aiSeat)]),
      aiSeat,
      aiConfig: settings.ai === null ? null : strategyConfigOf(settings.ai.profileId),
      state,
      aiRandom: aiSeat === null ? null : createAgentRandomState(aiSeed, aiSeat),
      logs: { '0': [], '1': [], SPECTATOR: [] },
      batches: 0,
      clientIds: new Set(),
    };
    this.afterChange();
    return { ok: true };
  }

  getEvents(viewer: ViewerKey, afterSeq = 0): readonly ProjectedEventEntry[] {
    const m = this.m;
    if (m === null) return [];
    return logOf(m.logs, this.viewerOf(viewer)).filter((e) => e.seq > afterSeq);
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
      rejectedAiActions: this.rejectedAiActions,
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
      const key = `${seat}:${id}`;
      if (m.clientIds.has(key))
        return {
          status: 'STALE',
          reason: 'DUPLICATE',
          currentViewVersion: this.viewVersion(m, seat),
        };
      m.clientIds.add(key);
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
    const log = logOf(m.logs, seat);
    const from = log.at(-1)?.seq ?? 0;
    m.state = r.state;
    this.record(r.events);
    this.afterChange();
    return {
      status: 'ACCEPTED',
      viewVersion: this.viewVersion(m, seat),
      events: log.filter((e) => e.seq > from),
    };
  }

  // ------------------------------------------------------------------ viewers & snapshots

  /** Private projection only for local human seats; everything else → public spectator view. */
  private viewerOf(viewer: unknown): ViewerKey {
    if (viewer !== 0 && viewer !== 1) return 'SPECTATOR';
    const m = this.m;
    if (m === null) return viewer; // no match: nothing to protect yet
    return m.humanSeats.includes(viewer) ? viewer : 'SPECTATOR';
  }

  private snapshotOf(v: ViewerKey): RuntimeSnapshot {
    const cached = this.snapshots.get(v);
    if (cached !== undefined && cached.at === this.changes) return cached.snap;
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
    const content = {
      status: this.status(),
      viewer: v,
      eventStream: `r${this.instanceId}:g${this.generation}:${v}`,
      settings: m === null ? null : publicSettings(m.settings),
      humanSeats: m === null ? [] : [...m.humanSeats],
      view: m === null ? null : projectPlayerState(m.state, m.rules, v),
      viewVersion:
        m === null ? 'none' : v === 'SPECTATOR' ? this.publicVersion(m) : this.viewVersion(m, v),
      timer,
      awaiting: this.awaiting(),
      lastEventSeq: m === null ? 0 : (logOf(m.logs, v).at(-1)?.seq ?? 0),
    };
    const text = JSON.stringify(content);
    if (cached?.content === text) {
      // nothing this viewer can see changed: same object, same revision, no notification
      this.snapshots.set(v, { ...cached, at: this.changes });
      return cached.snap;
    }
    // fresh objects from the projection → deep-freeze them (nothing shared with the runtime)
    const snap: RuntimeSnapshot = deepFreeze({
      ...content,
      revision: (cached?.snap.revision ?? 0) + 1,
    });
    this.snapshots.set(v, { snap, content: text, at: this.changes });
    return snap;
  }

  private status(): RuntimeStatus {
    if (this.disposed) return 'DISPOSED';
    if (this.m === null) return 'IDLE';
    return this.m.state.kind === 'FINISHED' ? 'FINISHED' : 'RUNNING';
  }

  private viewVersion(m: Active, seat: Seat): string {
    const s = m.state;
    if (s.kind !== 'DEPLOYMENT') return this.publicVersion(m);
    const d = s.deployments[seat];
    return `g${m.generation}:D:${d.revision}:${d.locked ? 1 : 0}`;
  }

  /** Version built from public facts only (spectators; every seat after the reveal). */
  private publicVersion(m: Active): string {
    const s = m.state;
    if (s.kind === 'DEPLOYMENT') {
      const lk = s.deployments.map((d) => (d.locked ? 1 : 0)).join('');
      return `g${m.generation}:D:${lk}`;
    }
    if (s.kind === 'REVEAL') return `g${m.generation}:R`;
    return `g${m.generation}:B:${getMatchStateVersion(s) - s.revealVersion}`;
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
        // only lock flags (public) are used: no hidden deployment activity is revealed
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

  // ------------------------------------------------------------------ deadlines & changes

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
    if (m === null) return;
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
    // Phase 3C action batch: every event of one engine result (one action or system command)
    // shares a batch number — the animation player groups by it. Public, carries no data.
    m.batches += 1;
    const batch = m.batches;
    for (const v of VIEWER_KEYS) {
      const log = logOf(m.logs, v);
      for (const event of projectEventsForPlayer(events, v)) {
        // fresh projected objects → frozen, so callers can never edit the stored history
        log.push(deepFreeze({ seq: (log.at(-1)?.seq ?? 0) + 1, batch, event }));
      }
    }
  }

  private afterChange(): void {
    const m = this.m;
    if (m === null) return;
    this.timer.sync(this.deadlineSpec(m));
    this.changes += 1;
    this.pumpAi();
    this.notify();
  }

  /**
   * Notify listeners whose viewer snapshot changed (global listeners: any change). A change
   * made by a listener while notifying triggers another full round afterwards, so no listener
   * is left on a stale snapshot.
   */
  private notify(): void {
    if (this.notifying) {
      this.notifyAgain = true;
      return;
    }
    this.notifying = true;
    try {
      do {
        this.notifyAgain = false;
        for (const l of [...this.listeners]) {
          if (!this.listeners.has(l)) continue;
          if (l.viewer === null || this.changedFor(l)) l.fn();
        }
      } while (this.changedDuringNotify());
    } finally {
      this.notifying = false;
    }
  }

  /** Read through a method: listeners may set the flag re-entrantly during the loop. */
  private changedDuringNotify(): boolean {
    return this.notifyAgain;
  }

  /** Last snapshot object each listener was notified about (per-viewer change detection). */
  private readonly seen = new WeakMap<Listener, RuntimeSnapshot>();

  private changedFor(l: Listener): boolean {
    const snap = this.getSnapshot(l.viewer as ViewerKey);
    const prev = this.seen.get(l);
    this.seen.set(l, snap);
    return prev !== snap;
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
    if (!ctx.ok || m.aiRandom === null || m.aiConfig === null) return;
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

  /** The answer still belongs to the current match, request, AI turn and AI view. */
  private aiResultIsCurrent(id: number, generation: number, vv: string): Active | null {
    const m = this.m;
    if (
      this.disposed ||
      m === null ||
      m.generation !== generation ||
      this.aiPending?.id !== id ||
      m.aiSeat === null ||
      !this.aiMustAct(m) ||
      this.viewVersion(m, m.aiSeat) !== vv
    )
      return null;
    return m;
  }

  private onAiResult(res: AiDecisionResponse, id: number, generation: number, vv: string): void {
    // 1. Drop answers for an old match, a cancelled request or a view that moved on.
    if (res.requestId !== id || this.aiResultIsCurrent(id, generation, vv) === null) {
      this.staleAiResults += 1;
      return;
    }
    // 2. The AI obeys the same deadline as a human (3A.1 F01): if it has passed, the formal
    //    timeout is applied first. That changes the state, so everything is re-checked and the
    //    late answer can touch neither the GameState nor the agent RNG.
    this.timer.check();
    const m = this.aiResultIsCurrent(id, generation, vv);
    if (m === null || m.aiSeat === null) {
      this.staleAiResults += 1;
      return;
    }
    this.aiPending = null;
    const seat = m.aiSeat;
    // F08 (defence in depth, any runner): a malformed answer never touches the agent RNG and
    // is replaced by the AI seat's own safe fallback.
    const valid = isAiDecisionResponse(res);
    if (valid) m.aiRandom = res.nextRandomState;
    else this.rejectedAiActions += 1;
    // 3. The action must be the AI seat's own (3A.1 F04) — never trust the runner for that:
    //    secret deployment edits and SURRENDER are legal for a non-active seat in the engine.
    let action: MatchAction | null = null;
    if (valid && res.ok) {
      const a: unknown = res.action;
      if (isObj(a) && a['seat'] === seat) action = res.action;
      else this.rejectedAiActions += 1;
    }
    action ??= this.aiFallback(m, seat);
    if (action === null) return;
    // 4. Same engine validation as a human action; an illegal one falls back to a safe action.
    let r = applyMatchAction(m.state, m.rules, action);
    if (!r.ok) {
      this.rejectedAiActions += 1;
      const fb = this.aiFallback(m, seat);
      if (fb === null) return;
      r = applyMatchAction(m.state, m.rules, fb);
      if (!r.ok) return;
    }
    m.state = r.state;
    this.record(r.events);
    this.afterChange();
  }

  /**
   * Deterministic safe action of the AI seat when it cannot decide (keeps 不限時 matches from
   * stalling). Built from the engine's legal actions FOR THE AI SEAT; never SURRENDER.
   */
  private aiFallback(m: Active, seat: Seat): MatchAction | null {
    const c = createAgentContext(m.state, m.rules, seat);
    if (!c.ok) return null;
    // END_TURN in battle; DISCARD selection; deployment: LOCK when complete, else AUTO_COMPLETE
    const pick = ['END_TURN', 'SELECT_DISCARDS', 'LOCK_DEPLOYMENT', 'AUTO_COMPLETE_DEPLOYMENT'];
    return c.context.legalActions.find((a) => pick.includes(a.type) && a.seat === seat) ?? null;
  }
}

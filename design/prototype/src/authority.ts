/**
 * PROTOTYPE-ONLY local authoritative host (UI_DESIGN_BRIEF §0).
 *
 * It owns the authoritative MatchState and is the ONLY module that touches it.
 * The renderer receives, per viewer seat:
 *   - PlayerView          (projectPlayerState — the only data a player may see)
 *   - legal actions       (createAgentContext — the engine's own enumeration)
 *   - projected events    (projectEventsForPlayer — battle log / animation)
 *   - dry-run previews    (applyMatchAction on a throw-away copy: unit HP/shield diff + result only)
 * Phase 3 replaces this module with a server (online) or a worker (local) with the same shape.
 * No rule is implemented here: every decision comes from the real engine.
 */
import {
  applyMatchAction,
  applyMatchSystemCommand,
  chooseAgentAction,
  createAgentContext,
  createAgentRandomState,
  createMatch,
  getStrategyConfig,
  projectEventsForPlayer,
  projectPlayerState,
  V1_3,
  type AgentRandomState,
  type GameResult,
  type GameState,
  type MatchAction,
  type MatchState,
  type PlayerEvent,
  type PlayerView,
  type Ruleset,
  type Seat,
} from '../../../src/game';
import type { BattleMatchState } from '../../../src/game/domain/match';
import { deepFreeze } from '../../../src/game/config/ruleset';
import { validateMatchState } from '../../../src/game/match/match-validation';
import { deriveFirstSeat } from '../../../src/game/random/prng';

export type Viewer = Seat | 'SPECTATOR';

export interface LogEntry {
  readonly seq: number;
  readonly event: PlayerEvent;
}

export interface UnitDelta {
  readonly unitId: string;
  readonly hpBefore: number;
  readonly hpAfter: number;
  readonly shieldBefore: number;
  readonly shieldAfter: number;
  readonly killed: boolean;
}

export interface Preview {
  readonly deltas: readonly UnitDelta[];
  /** Units that changed cell (moves inside the declaration). */
  readonly moved: readonly { unitId: string; to: { x: number; y: number } }[];
  readonly result: GameResult | null;
}

export class LocalHost {
  readonly rules: Ruleset;
  private state: MatchState;
  private readonly logs: [LogEntry[], LogEntry[], LogEntry[]] = [[], [], []];
  private seq = 0;
  private aiRandom: [AgentRandomState, AgentRandomState];

  private constructor(state: MatchState, rules: Ruleset, aiSeed: number) {
    this.state = state;
    this.rules = rules;
    this.aiRandom = [createAgentRandomState(aiSeed, 0), createAgentRandomState(aiSeed + 1, 1)];
  }

  /** A real match from the start (secret deployment). */
  static newMatch(seed: number, rules: Ruleset = V1_3): LocalHost {
    const r = createMatch(rules, { matchId: `proto-${seed}`, seed });
    if (!r.ok) throw new Error(r.error.message);
    const h = new LocalHost(r.state, rules, seed ^ 0x5bd1e995);
    h.record(r.events);
    return h;
  }

  /** A fixed mock battle (Scenario) — built from the engine's own test fixtures, then validated. */
  static fromBattle(g: GameState, rules: Ruleset = V1_3): LocalHost {
    let seed = 1000;
    while (deriveFirstSeat(seed) !== g.firstSeat) seed += 1;
    const m: BattleMatchState = {
      kind: g.phase === 'FINISHED' ? 'FINISHED' : 'BATTLE',
      matchId: 'proto-scenario',
      rulesetVersion: g.rulesetVersion,
      engineRandomVersion: g.engineRandomVersion,
      seed,
      revealVersion: 3,
      battle: { ...g, matchId: 'proto-scenario', stateVersion: 12 },
    };
    const issues = validateMatchState(m, rules);
    if (issues.length > 0) throw new Error(`scenario invalid: ${issues.join('; ')}`);
    return new LocalHost(deepFreeze(m), rules, 777);
  }

  get kind(): MatchState['kind'] {
    return this.state.kind;
  }
  get matchId(): string {
    return this.state.matchId;
  }

  view(viewer: Viewer): PlayerView {
    return projectPlayerState(this.state, this.rules, viewer);
  }

  legal(seat: Seat): readonly MatchAction[] {
    const c = createAgentContext(this.state, this.rules, seat);
    return c.ok ? c.context.legalActions : [];
  }

  log(viewer: Viewer): readonly LogEntry[] {
    return this.logs[viewer === 'SPECTATOR' ? 2 : viewer];
  }

  apply(action: MatchAction): { ok: true; events: number } | { ok: false; message: string } {
    const r = applyMatchAction(this.state, this.rules, action);
    if (!r.ok) return { ok: false, message: `${r.error.code}: ${r.error.message}` };
    this.state = r.state;
    this.record(r.events);
    return { ok: true, events: r.events.length };
  }

  /** Trusted commands a server would issue (timeouts, end of the 3 s reveal). */
  revealComplete(): void {
    if (this.state.kind !== 'REVEAL') return;
    this.system({ type: 'REVEAL_COMPLETE', matchId: this.state.matchId, phase: 'REVEAL' });
  }
  deploymentTimeout(): void {
    if (this.state.kind !== 'DEPLOYMENT') return;
    this.system({ type: 'DEPLOYMENT_TIMEOUT', matchId: this.state.matchId, phase: 'DEPLOYMENT' });
  }
  turnTimeout(): void {
    if (this.state.kind !== 'BATTLE') return;
    const t = this.state.battle.turn;
    this.system({
      type: 'TIMEOUT',
      matchId: this.state.matchId,
      turnNumber: t.turnNumber,
      seat: t.activeSeat,
    });
  }

  /** Engine dry run on a copy: only the public consequences are returned. */
  preview(action: MatchAction): Preview | null {
    const r = applyMatchAction(this.state, this.rules, action);
    if (!r.ok) return null;
    const before = this.publicUnits(this.state);
    const after = this.publicUnits(r.state);
    const deltas: UnitDelta[] = [];
    const moved: { unitId: string; to: { x: number; y: number } }[] = [];
    for (const [id, u] of before) {
      const a = after.get(id);
      if (a === undefined) {
        deltas.push({
          unitId: id,
          hpBefore: u.hp,
          hpAfter: 0,
          shieldBefore: u.shield,
          shieldAfter: 0,
          killed: true,
        });
        continue;
      }
      if (a.hp !== u.hp || a.shield !== u.shield) {
        deltas.push({
          unitId: id,
          hpBefore: u.hp,
          hpAfter: a.hp,
          shieldBefore: u.shield,
          shieldAfter: a.shield,
          killed: false,
        });
      }
      if (a.x !== u.x || a.y !== u.y) moved.push({ unitId: id, to: { x: a.x, y: a.y } });
    }
    const result =
      r.state.kind === 'FINISHED' || r.state.kind === 'BATTLE' ? r.state.battle.result : null;
    return { deltas, moved, result };
  }

  /** One AI decision (BASELINE_1D1B = BALANCED default config), applied. */
  aiStep(seat: Seat): { ok: true; action: MatchAction } | { ok: false; message: string } {
    const c = createAgentContext(this.state, this.rules, seat);
    if (!c.ok) return { ok: false, message: c.error.message };
    const d = chooseAgentAction({
      context: c.context,
      rules: this.rules,
      randomState: this.aiRandom[seat],
      config: getStrategyConfig('BALANCED'),
    });
    this.aiRandom[seat] = d.nextRandomState;
    if (!d.ok) return { ok: false, message: d.reason };
    const r = this.apply(d.action);
    return r.ok ? { ok: true, action: d.action } : r;
  }

  private publicUnits(
    s: MatchState,
  ): Map<string, { hp: number; shield: number; x: number; y: number }> {
    const m = new Map<string, { hp: number; shield: number; x: number; y: number }>();
    if (s.kind !== 'BATTLE' && s.kind !== 'FINISHED') return m;
    for (const u of s.battle.units) {
      m.set(u.id, { hp: u.hp, shield: u.shield, x: u.position.x, y: u.position.y });
    }
    return m;
  }

  private system(cmd: unknown): void {
    const r = applyMatchSystemCommand(this.state, this.rules, cmd);
    if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
    this.state = r.state;
    this.record(r.events);
  }

  private record(events: Parameters<typeof projectEventsForPlayer>[0]): void {
    for (const [i, v] of ([0, 1, 'SPECTATOR'] as const).entries()) {
      for (const e of projectEventsForPlayer(events, v)) {
        this.seq += 1;
        (this.logs[i] as LogEntry[]).push({ seq: this.seq, event: e });
      }
    }
  }
}

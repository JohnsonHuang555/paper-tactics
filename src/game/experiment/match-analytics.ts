import type { AgentContext } from '../ai/agent-context';
import type { DecisionDiagnostics } from '../ai/diagnostics/decision-trace';
import { CARD_REGISTRY } from '../cards/card-registry';
import type { CardId, Ruleset } from '../config/ruleset';
import type { MatchAction } from '../domain/action';
import type { CardInstance } from '../domain/card';
import type { GameEvent } from '../domain/event';
import type { GameResult, GameState } from '../domain/game-state';
import type { MatchState } from '../domain/match';
import type { MatchEvent } from '../domain/match-event';
import { otherSeat, type Seat } from '../domain/unit';

/**
 * TRUSTED-HOST MATCH ANALYTICS (Phase 1D.1a §31–§35, §43).
 *
 * Reads the AUTHORITATIVE states and events after the fact. It is never
 * given to an agent and never influences a decision (Agent-visible
 * diagnostics are a separate, decision-time structure). All counters are
 * plain counts; events that did not happen are `null`, not 0.
 *
 * AP accounting (single counting point, no double counting):
 *   granted  = AP at the first decision of each own turn;
 *   spent    = AP decrease caused by an action (cards cost their formal AP,
 *              not their atomic steps; conversion = 0);
 *   forfeited = AP left when END_TURN is played (incl. before a DISCARD);
 *   unusedAtFinish = AP left when an action ends the game (e.g. a win) —
 *              NOT counted as forfeited / passive.
 *   granted = spent + forfeited + unusedAtFinish (+ AP of a turn still open
 *   when the match stops abnormally).
 */
export interface SeatMetrics {
  turns: number;
  decisions: number;
  apGranted: number;
  apSpent: number;
  apForfeited: number;
  /** Subset of `apForfeited`: END_TURN that entered DISCARD. */
  apForfeitedBeforeDiscard: number;
  apUnusedAtFinish: number;
  fullApEndTurns: number;
  noAttackTurns: number;
  noDamageTurns: number;
  moves: number;
  attacks: number;
  damageDealt: number;
  damageReceived: number;
  cardsUsed: number;
  cardsByDefinition: Record<string, number>;
  conversions: number;
  endTurnReasons: Record<string, number>;
  budgetExhaustions: number;
  fallbacks: number;
}

export type NotPlayedReason =
  'NO_ELIGIBLE_UNIT' | 'INSUFFICIENT_AP' | 'NO_LEGAL_TARGET_OR_PATH' | 'LEGAL_NOT_CHOSEN';

export interface CardStats {
  apCost: number;
  /** Instances that entered a hand. */
  drawn: number;
  /** Instance × own-turn-start pairs the card was in hand. */
  held: number;
  /** Decision × instance pairs (active seat, ACTION phase) with ≥ 1 legal PLAY_CARD (any mode). */
  opportunityDecisions: number;
  /** … with ≥ 1 legal EXCLUSIVE play. */
  exclusiveOpportunityDecisions: number;
  played: number;
  exclusive: number;
  generic: number;
  discarded: number;
  converted: number;
  unusedAtFinish: number;
  hpDamage: number;
  kills: number;
  immediateWins: number;
  /** Decision × instance pairs where the EXCLUSIVE effect was not played, by reason. */
  exclusiveNotPlayed: Record<NotPlayedReason, number>;
}

export type DrawSignal =
  | 'EARLY_STAGNATION'
  | 'AP_UNDERUTILIZATION'
  | 'REPETITIVE_BOARD'
  | 'DEFENSIVE_DEADLOCK'
  | 'SHIELD_STAGNATION'
  | 'LACK_OF_OFFENSIVE_MOBILITY'
  | 'EXTREME_FORMATION_LIMITATION'
  | 'SEARCH_BUDGET_LIMITATION'
  | 'POLICY_PASSIVITY'
  | 'RANDOM_POLICY';

export interface MatchReport {
  readonly result: GameResult | null;
  readonly playerTurns: number;
  readonly firstSeat: Seat | null;
  readonly totals: {
    readonly decisions: number;
    readonly apGranted: number;
    readonly apSpent: number;
    readonly apForfeited: number;
    readonly apUnusedAtFinish: number;
    /** spent / granted over all turns (null if no AP was granted). */
    readonly apUtilization: number | null;
    /** spent / granted over turns ended by END_TURN (completed non-terminal turns). */
    readonly apUtilizationCompletedTurns: number | null;
    readonly fullApEndTurns: number;
    readonly endedTurns: number;
    readonly firstHpDamageTurn: number | null;
    readonly firstUnitKillTurn: number | null;
    readonly firstKingDamageTurn: number | null;
    readonly hpDamage: number;
    readonly shieldAbsorbed: number;
    readonly moves: number;
    readonly attacks: number;
    readonly cardsPlayed: number;
    readonly conversions: number;
    readonly maxNoProgress: number;
    /** Lengths of maximal runs of consecutive no-progress turns. */
    readonly noProgressRuns: readonly number[];
  };
  readonly seats: readonly [SeatMetrics, SeatMetrics];
  /** PUBLIC board repetition at turn starts (not full-state cycles; no rule implied). */
  readonly repetition: { readonly distinctBoards: number; readonly maxRepeat: number };
  readonly drawSignals: readonly DrawSignal[];
  /** Single signal, MULTIPLE_FACTORS, UNKNOWN, or null when not a draw. Signals ≠ proven causes. */
  readonly drawCause: string | null;
  readonly cards: Readonly<Record<string, CardStats>>;
}

const emptySeat = (): SeatMetrics => ({
  turns: 0,
  decisions: 0,
  apGranted: 0,
  apSpent: 0,
  apForfeited: 0,
  apForfeitedBeforeDiscard: 0,
  apUnusedAtFinish: 0,
  fullApEndTurns: 0,
  noAttackTurns: 0,
  noDamageTurns: 0,
  moves: 0,
  attacks: 0,
  damageDealt: 0,
  damageReceived: 0,
  cardsUsed: 0,
  cardsByDefinition: {},
  conversions: 0,
  endTurnReasons: {},
  budgetExhaustions: 0,
  fallbacks: 0,
});

const emptyCard = (rules: Ruleset, id: CardId): CardStats => ({
  apCost: rules.cards[id].actionPoints,
  drawn: 0,
  held: 0,
  opportunityDecisions: 0,
  exclusiveOpportunityDecisions: 0,
  played: 0,
  exclusive: 0,
  generic: 0,
  discarded: 0,
  converted: 0,
  unusedAtFinish: 0,
  hpDamage: 0,
  kills: 0,
  immediateWins: 0,
  exclusiveNotPlayed: {
    NO_ELIGIBLE_UNIT: 0,
    INSUFFICIENT_AP: 0,
    NO_LEGAL_TARGET_OR_PATH: 0,
    LEGAL_NOT_CHOSEN: 0,
  },
});

const battleOf = (s: MatchState): GameState | null =>
  s.kind === 'BATTLE' || s.kind === 'FINISHED' ? s.battle : null;
const inc = (r: Record<string, number>, k: string, n = 1) => {
  r[k] = (r[k] ?? 0) + n;
};

interface TurnRecord {
  seat: Seat;
  granted: number;
  spent: number;
  attacks: number;
  damage: number;
}

export interface AnalyticsOptions {
  readonly extremeLineup?: boolean;
  readonly includesRandom?: boolean;
}

export class MatchAnalytics {
  private readonly seats: [SeatMetrics, SeatMetrics] = [emptySeat(), emptySeat()];
  private readonly cards: Record<string, CardStats> = {};
  private decisions = 0;
  private hpDamage = 0;
  private shieldAbsorbed = 0;
  private firstHp: number | null = null;
  private firstKill: number | null = null;
  private firstKing: number | null = null;
  private turn: TurnRecord | null = null;
  private turnKey = -1;
  private endedTurns = 0;
  private completedGranted = 0;
  private completedSpent = 0;
  private maxNoProgress = 0;
  private runs: number[] = [];
  private currentRun = 0;
  private attacksSinceProgress = 0;
  private absorbedHitsSinceProgress = 0;
  private readonly boards = new Map<string, number>();

  constructor(
    private readonly rules: Ruleset,
    private readonly options: AnalyticsOptions = {},
  ) {
    for (const id of Object.keys(CARD_REGISTRY) as CardId[]) this.cards[id] = emptyCard(rules, id);
  }

  /** Call for every AGENT decision, before the action is applied. */
  onDecision(
    state: MatchState,
    seat: Seat,
    context: AgentContext,
    action: MatchAction,
    diagnostics: DecisionDiagnostics | undefined,
  ): void {
    const b = battleOf(state);
    this.decisions += 1;
    const sm = this.seats[seat];
    sm.decisions += 1;
    if (diagnostics !== undefined) {
      if (diagnostics.budgetExhausted) sm.budgetExhaustions += 1;
      if (/FALLBACK/i.test(diagnostics.reason) && !diagnostics.reason.startsWith('NO_CAVALRY')) {
        sm.fallbacks += 1;
      }
      if (action.type === 'END_TURN') {
        inc(sm.endTurnReasons, diagnostics.endTurnReason ?? 'UNCLASSIFIED');
      }
    } else if (action.type === 'END_TURN') inc(sm.endTurnReasons, 'NO_DIAGNOSTICS');
    if (b === null || b.phase !== 'BATTLE') return;
    // turn start bookkeeping
    if (b.turn.turnNumber !== this.turnKey && b.turn.activeSeat === seat) {
      this.turnKey = b.turn.turnNumber;
      this.turn = { seat, granted: b.turn.actionPoints, spent: 0, attacks: 0, damage: 0 };
      sm.turns += 1;
      sm.apGranted += b.turn.actionPoints;
      for (const c of b.players[seat].hand) this.card(c).held += 1;
      const sig = `${b.turn.activeSeat}|${b.units
        .map((u) => `${u.owner}${u.type}${u.position.x}${u.position.y}h${u.hp}s${u.shield}`)
        .sort()
        .join(',')}`;
      this.boards.set(sig, (this.boards.get(sig) ?? 0) + 1);
    }
    if (b.turn.phase !== 'ACTION' || b.turn.activeSeat !== seat) return;
    // card opportunities (unit = decision × card instance)
    const legal = context.legalActions;
    for (const c of b.players[seat].hand) {
      const st = this.card(c);
      const plays = legal.filter((a) => a.type === 'PLAY_CARD' && a.cardInstanceId === c.id);
      if (plays.length > 0) st.opportunityDecisions += 1;
      const excl = plays.some((a) => a.type === 'PLAY_CARD' && a.mode === 'EXCLUSIVE');
      if (excl) st.exclusiveOpportunityDecisions += 1;
      const playedExclusive =
        action.type === 'PLAY_CARD' &&
        action.cardInstanceId === c.id &&
        action.mode === 'EXCLUSIVE';
      if (playedExclusive) continue;
      let reason: NotPlayedReason;
      if (excl) reason = 'LEGAL_NOT_CHOSEN';
      else {
        const eff = CARD_REGISTRY[c.definitionId].exclusive;
        const needs = 'unitType' in eff ? eff.unitType : null;
        if (needs !== null && !b.units.some((u) => u.owner === seat && u.type === needs)) {
          reason = 'NO_ELIGIBLE_UNIT';
        } else if (b.turn.actionPoints < this.rules.cards[c.definitionId].actionPoints) {
          reason = 'INSUFFICIENT_AP';
        } else reason = 'NO_LEGAL_TARGET_OR_PATH';
      }
      st.exclusiveNotPlayed[reason] += 1;
    }
  }

  /** Call for EVERY committed transition (agent actions and host system commands). */
  onTransition(
    before: MatchState,
    after: MatchState,
    events: readonly MatchEvent[],
    action: MatchAction | null,
  ): void {
    const a = battleOf(after);
    if (a === null) return;
    const b = battleOf(before);
    // draws: new instances in a hand (initial deal, turn draws, conversions)
    for (const seat of [0, 1] as const) {
      const had = new Set(b?.players[seat].hand.map((c) => c.id) ?? []);
      for (const c of a.players[seat].hand) if (!had.has(c.id)) this.card(c).drawn += 1;
    }
    const ge = events as readonly GameEvent[];
    for (const e of ge) {
      if (e.type === 'CARDS_DISCARDED') for (const c of e.cards) this.card(c).discarded += 1;
      if (e.type === 'DAMAGE_RESOLVED' && e.absorbedDamage > 0) {
        this.shieldAbsorbed += e.absorbedDamage;
        if (e.hpLoss === 0) this.absorbedHitsSinceProgress += 1;
      }
    }
    if (b === null || action === null) {
      this.closeIfFinished(a);
      return;
    }
    const actor = action.seat;
    const sm = this.seats[actor];
    // HP damage (by the acting seat, on enemy units)
    let loss = 0;
    let kills = 0;
    let kingLoss = false;
    for (const u of b.units) {
      const now = a.units.find((x) => x.id === u.id);
      const l = u.hp - (now?.hp ?? 0);
      if (l <= 0) continue;
      loss += l;
      if (now === undefined) kills += 1;
      if (u.type === 'KING') kingLoss = true;
    }
    const turnNumber = b.turn.turnNumber;
    if (loss > 0) {
      this.hpDamage += loss;
      sm.damageDealt += loss;
      this.seats[otherSeat(actor)].damageReceived += loss;
      this.firstHp ??= turnNumber;
      if (kills > 0) this.firstKill ??= turnNumber;
      if (kingLoss) this.firstKing ??= turnNumber;
      if (this.turn !== null) this.turn.damage += loss;
    }
    for (const e of ge) {
      if (e.type === 'UNIT_MOVED') sm.moves += 1;
      if (e.type === 'UNIT_ATTACKED') {
        sm.attacks += 1;
        this.attacksSinceProgress += 1;
        if (this.turn !== null) this.turn.attacks += 1;
      }
    }
    // cards
    if (action.type === 'PLAY_CARD') {
      const card = b.players[actor].hand.find((c) => c.id === action.cardInstanceId);
      if (card !== undefined) {
        const st = this.card(card);
        st.played += 1;
        if (action.mode === 'EXCLUSIVE') st.exclusive += 1;
        else st.generic += 1;
        st.hpDamage += loss;
        st.kills += kills;
        const r = a.result;
        if (r !== null && r.kind === 'WIN' && r.winner === actor) st.immediateWins += 1;
        sm.cardsUsed += 1;
        inc(sm.cardsByDefinition, card.definitionId);
      }
    }
    if (action.type === 'TACTICAL_CONVERSION') {
      const card = b.players[actor].hand.find((c) => c.id === action.cardInstanceId);
      if (card !== undefined) this.card(card).converted += 1;
      sm.conversions += 1;
    }
    // AP
    if (action.type === 'END_TURN') {
      sm.apForfeited += b.turn.actionPoints;
      if (a.turn.phase === 'DISCARD' && a.turn.turnNumber === b.turn.turnNumber) {
        sm.apForfeitedBeforeDiscard += b.turn.actionPoints;
      }
      this.endTurn(b);
    } else if (action.type !== 'SELECT_DISCARDS' && action.type !== 'SURRENDER') {
      const spent = Math.max(0, b.turn.actionPoints - a.turn.actionPoints);
      sm.apSpent += spent;
      if (this.turn !== null) this.turn.spent += spent;
      if (a.result !== null) sm.apUnusedAtFinish += a.turn.actionPoints;
    }
    if (a.turn.turnNumber !== b.turn.turnNumber || a.result !== null) this.noProgress(a);
    this.closeIfFinished(a);
  }

  private noProgress(a: GameState): void {
    const np = a.noProgressTurnCount;
    this.maxNoProgress = Math.max(this.maxNoProgress, np);
    if (np === 0) {
      if (this.currentRun > 0) this.runs.push(this.currentRun);
      this.currentRun = 0;
      this.attacksSinceProgress = 0;
      this.absorbedHitsSinceProgress = 0;
    } else this.currentRun = np;
  }

  private endTurn(b: GameState): void {
    const t = this.turn;
    const sm = this.seats[b.turn.activeSeat];
    if (t !== null) {
      this.endedTurns += 1;
      this.completedGranted += t.granted;
      this.completedSpent += t.spent;
      if (t.spent === 0 && t.granted > 0) sm.fullApEndTurns += 1;
      if (t.attacks === 0) sm.noAttackTurns += 1;
      if (t.damage === 0) sm.noDamageTurns += 1;
    }
  }

  private closed = false;
  private closeIfFinished(a: GameState): void {
    if (a.result === null || this.closed) return;
    this.closed = true;
    if (this.currentRun > 0) this.runs.push(this.currentRun);
    for (const seat of [0, 1] as const) {
      for (const c of a.players[seat].hand) this.card(c).unusedAtFinish += 1;
    }
  }

  private card(c: CardInstance): CardStats {
    const st = this.cards[c.definitionId];
    if (st === undefined) throw new Error(`unknown card ${c.definitionId}`);
    return st;
  }

  report(final: MatchState): MatchReport {
    const f = battleOf(final);
    const sum = (k: keyof SeatMetrics) =>
      (this.seats[0][k] as number) + (this.seats[1][k] as number);
    const granted = sum('apGranted');
    const result = f?.result ?? null;
    const apUtilCompleted =
      this.completedGranted > 0 ? this.completedSpent / this.completedGranted : null;
    const maxRepeat = Math.max(0, ...this.boards.values());
    const signals: DrawSignal[] = [];
    if (result !== null && result.kind === 'DRAW' && f !== null) {
      if (this.firstHp === null || this.firstHp >= 15) signals.push('EARLY_STAGNATION');
      if (apUtilCompleted !== null && apUtilCompleted < 0.6) signals.push('AP_UNDERUTILIZATION');
      if (maxRepeat >= 3) signals.push('REPETITIVE_BOARD');
      if (this.attacksSinceProgress === 0) signals.push('DEFENSIVE_DEADLOCK');
      if (this.absorbedHitsSinceProgress >= 2) signals.push('SHIELD_STAGNATION');
      for (const seat of [0, 1] as const) {
        if (!f.units.some((u) => u.owner === seat && u.type !== 'KING')) {
          if (!signals.includes('LACK_OF_OFFENSIVE_MOBILITY'))
            signals.push('LACK_OF_OFFENSIVE_MOBILITY');
        }
      }
      if (this.options.extremeLineup === true) signals.push('EXTREME_FORMATION_LIMITATION');
      if (sum('budgetExhaustions') > 0) signals.push('SEARCH_BUDGET_LIMITATION');
      const ends = [0, 1].flatMap((s) => Object.entries(this.seats[s as Seat].endTurnReasons));
      const passive = ends
        .filter(([k]) => k === 'END_TURN_HIGHEST_SCORE')
        .reduce((n, [, v]) => n + v, 0);
      const allEnds = ends.reduce((n, [, v]) => n + v, 0);
      if (
        allEnds > 0 &&
        passive / allEnds >= 0.5 &&
        apUtilCompleted !== null &&
        apUtilCompleted < 0.8
      ) {
        signals.push('POLICY_PASSIVITY');
      }
      if (this.options.includesRandom === true) signals.push('RANDOM_POLICY');
    }
    const drawCause =
      result === null || result.kind !== 'DRAW'
        ? null
        : signals.length === 0
          ? 'UNKNOWN'
          : signals.length === 1
            ? (signals[0] as string)
            : 'MULTIPLE_FACTORS';
    return {
      result,
      playerTurns: f?.turn.turnNumber ?? 0,
      firstSeat: f?.firstSeat ?? null,
      totals: {
        decisions: this.decisions,
        apGranted: granted,
        apSpent: sum('apSpent'),
        apForfeited: sum('apForfeited'),
        apUnusedAtFinish: sum('apUnusedAtFinish'),
        apUtilization: granted > 0 ? sum('apSpent') / granted : null,
        apUtilizationCompletedTurns: apUtilCompleted,
        fullApEndTurns: sum('fullApEndTurns'),
        endedTurns: this.endedTurns,
        firstHpDamageTurn: this.firstHp,
        firstUnitKillTurn: this.firstKill,
        firstKingDamageTurn: this.firstKing,
        hpDamage: this.hpDamage,
        shieldAbsorbed: this.shieldAbsorbed,
        moves: sum('moves'),
        attacks: sum('attacks'),
        cardsPlayed: sum('cardsUsed'),
        conversions: sum('conversions'),
        maxNoProgress: this.maxNoProgress,
        noProgressRuns: [...this.runs],
      },
      seats: [structuredCopy(this.seats[0]), structuredCopy(this.seats[1])],
      repetition: { distinctBoards: this.boards.size, maxRepeat },
      drawSignals: signals,
      drawCause,
      cards: JSON.parse(JSON.stringify(this.cards)) as Record<string, CardStats>,
    };
  }
}

function structuredCopy<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

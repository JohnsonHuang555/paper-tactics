import type { AgentContext } from '../ai/agent-context';
import { captureReach, computeReach, threatOn } from '../ai/evaluation/features';
import { getAttackProfile, isTargetInAttackRange } from '../combat/attack';
import type { Ruleset } from '../config/ruleset';
import type { MatchAction } from '../domain/action';
import type { GameState } from '../domain/game-state';
import type { MatchState } from '../domain/match';
import type { MatchEvent } from '../domain/match-event';
import { positionKey, type Position } from '../domain/position';
import { otherSeat, type Seat, type Unit } from '../domain/unit';

/**
 * TRUSTED-HOST ENGAGEMENT DIAGNOSTICS (Phase 1D.3a, AI_DRAW_DIAGNOSTICS §7).
 *
 * Reads the authoritative states, the host-computed legal action lists, the
 * chosen actions and the committed events AFTER each decision. It is never
 * given to an agent, never changes a decision and never touches any RNG: the
 * runner only collects it when `engagementDiagnostics` is on, and a match
 * plays identically with it on or off (tested).
 *
 * Scope (Phase 1D.3a.1 F05): every "legal attack" / "move" metric is about the
 * BASIC actions only. A legal attack opportunity means a legal BASIC_ATTACK in
 * the decision's legal list; attack cards (ASSAULT, HEAVY_STRIKE, ARROW_VOLLEY,
 * CAVALRY_CHARGE, PINCER …) and card moves (MARCH, GALLOP, REPOSITION …) do not
 * create or count as opportunities. Reports call the derived ratios "basic
 * attack unused turn ratio", "basic move reversal ratio" and "basic moves
 * creating a basic attack"; they are NOT complete tactical-opportunity
 * measures. `attacks` (and so the "no attack" test of
 * turnsWithLegalAttackNoAttack) counts basic AND card attacks.
 *
 * Units and denominators (all counts are per SEAT, own turns only):
 *   ownTurns                    turns the seat started (first ACTION-phase decision of a turn).
 *   decisions                   the seat's BATTLE ACTION-phase decisions.
 *   decisionsWithLegalAttack    … whose legal list contained ≥ 1 BASIC_ATTACK (observed).
 *   turnsWithLegalAttack        own turns with ≥ 1 such decision (observed).
 *   turnsWithLegalAttackNoAttack  … in which the seat made NO attack at all, basic or card
 *                               (observed).
 *   attacks                     UNIT_ATTACKED events by the seat (basic + card attacks).
 *   hpDamage                    Σ DAMAGE_RESOLVED.hpLoss dealt by the seat's units.
 *   shieldOnlyHits              hits that removed shield but no HP (hpLoss 0, absorbed > 0).
 *   damageTurns                 own turns with hpDamage > 0.
 *   apSpent / moveAp            Σ AP_SPENT of the seat / of its BASIC_MOVE actions.
 *   moves                       BASIC_MOVE actions.
 *   movesCreatingAttack         HEURISTIC: after a BASIC_MOVE the moved unit has an enemy in
 *                               its formal attack range and had none before (geometry only:
 *                               AP and the once-per-turn attack limit are ignored).
 *   movesTowardEnemyBase        BASIC_MOVEs that reduce the moved unit's Manhattan distance to
 *                               the enemy base (geometry, observed).
 *   movesExposingKing           HEURISTIC: the enemy's one-turn POTENTIAL HP threat on the own
 *                               king (features.threatOn) is higher after the move than before.
 *   moveReversals               BASIC_MOVEs that return a unit to the cell it left on its
 *                               previous move (observed; may be a sound defensive choice).
 *   kingThreatTurns             own turns starting with an enemy POTENTIAL threat ≥ 1 HP on the
 *                               own king (heuristic threat model of the AI features).
 *   ownBaseThreatTurns          own turns starting with an enemy basic-move capture of the own
 *                               base available (heuristic: features.captureReach).
 *   enemyBaseThreatTurns        own turns starting with an own basic-move capture available.
 *   baseCaptureOpportunities    decisions whose legal list contained a BASIC_MOVE onto the
 *                               enemy base (observed).
 *   first*Turn                  global player-turn number of the first legal attack /
 *                               attack / HP damage of the seat (null = never).
 *   archer*                     attacks / HP damage by the seat's archers; REPOSITION and
 *                               ARROW_VOLLEY plays by mode.
 * Repetition of the public board is already in MatchAnalytics (`repetition`).
 * The heuristics are AI-engagement indicators only: they define no game rule
 * and are not proofs of a missed win.
 */
export const ENGAGEMENT_SCHEMA_VERSION = 1;

export interface SeatEngagement {
  ownTurns: number;
  decisions: number;
  decisionsWithLegalAttack: number;
  turnsWithLegalAttack: number;
  turnsWithLegalAttackNoAttack: number;
  attacks: number;
  hpDamage: number;
  shieldOnlyHits: number;
  damageTurns: number;
  apSpent: number;
  moves: number;
  moveAp: number;
  movesCreatingAttack: number;
  movesTowardEnemyBase: number;
  movesExposingKing: number;
  moveReversals: number;
  kingThreatTurns: number;
  ownBaseThreatTurns: number;
  enemyBaseThreatTurns: number;
  baseCaptureOpportunities: number;
  firstLegalAttackTurn: number | null;
  firstAttackTurn: number | null;
  firstDamageTurn: number | null;
  archerAttacks: number;
  archerHpDamage: number;
  repositionExclusive: number;
  repositionGeneric: number;
  volleyExclusive: number;
  volleyGeneric: number;
  archersAtStart: number;
  archersAtEnd: number;
}

export interface EngagementReport {
  readonly schemaVersion: typeof ENGAGEMENT_SCHEMA_VERSION;
  readonly seats: readonly [SeatEngagement, SeatEngagement];
}

export const SEAT_ENGAGEMENT_KEYS: readonly (keyof SeatEngagement)[] = [
  'ownTurns',
  'decisions',
  'decisionsWithLegalAttack',
  'turnsWithLegalAttack',
  'turnsWithLegalAttackNoAttack',
  'attacks',
  'hpDamage',
  'shieldOnlyHits',
  'damageTurns',
  'apSpent',
  'moves',
  'moveAp',
  'movesCreatingAttack',
  'movesTowardEnemyBase',
  'movesExposingKing',
  'moveReversals',
  'kingThreatTurns',
  'ownBaseThreatTurns',
  'enemyBaseThreatTurns',
  'baseCaptureOpportunities',
  'firstLegalAttackTurn',
  'firstAttackTurn',
  'firstDamageTurn',
  'archerAttacks',
  'archerHpDamage',
  'repositionExclusive',
  'repositionGeneric',
  'volleyExclusive',
  'volleyGeneric',
  'archersAtStart',
  'archersAtEnd',
];
export const NULLABLE_ENGAGEMENT_KEYS: readonly (keyof SeatEngagement)[] = [
  'firstLegalAttackTurn',
  'firstAttackTurn',
  'firstDamageTurn',
];

const empty = (): SeatEngagement => ({
  ownTurns: 0,
  decisions: 0,
  decisionsWithLegalAttack: 0,
  turnsWithLegalAttack: 0,
  turnsWithLegalAttackNoAttack: 0,
  attacks: 0,
  hpDamage: 0,
  shieldOnlyHits: 0,
  damageTurns: 0,
  apSpent: 0,
  moves: 0,
  moveAp: 0,
  movesCreatingAttack: 0,
  movesTowardEnemyBase: 0,
  movesExposingKing: 0,
  moveReversals: 0,
  kingThreatTurns: 0,
  ownBaseThreatTurns: 0,
  enemyBaseThreatTurns: 0,
  baseCaptureOpportunities: 0,
  firstLegalAttackTurn: null,
  firstAttackTurn: null,
  firstDamageTurn: null,
  archerAttacks: 0,
  archerHpDamage: 0,
  repositionExclusive: 0,
  repositionGeneric: 0,
  volleyExclusive: 0,
  volleyGeneric: 0,
  archersAtStart: 0,
  archersAtEnd: 0,
});

const battleOf = (s: MatchState): GameState | null =>
  s.kind === 'BATTLE' || s.kind === 'FINISHED' ? s.battle : null;
const manhattan = (a: Position, b: Position) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

interface OpenTurn {
  turnNumber: number;
  legalAttack: boolean;
  attacked: boolean;
  damaged: boolean;
}

export class EngagementAnalytics {
  private readonly seats: [SeatEngagement, SeatEngagement] = [empty(), empty()];
  private readonly open: [OpenTurn | null, OpenTurn | null] = [null, null];
  /** unitId → cell it left on its last BASIC_MOVE. */
  private readonly lastFrom = new Map<string, string>();
  private startCounted = false;

  constructor(private readonly rules: Ruleset) {}

  /** Before the chosen action is applied (same call site as MatchAnalytics.onDecision). */
  onDecision(state: MatchState, seat: Seat, context: AgentContext, action: MatchAction): void {
    const b = battleOf(state);
    if (b?.phase !== 'BATTLE' || b.turn.phase !== 'ACTION' || b.turn.activeSeat !== seat) return;
    const e = this.seats[seat];
    if (!this.startCounted) {
      this.startCounted = true;
      for (const s of [0, 1] as const)
        this.seats[s].archersAtStart = b.units.filter(
          (u) => u.owner === s && u.type === 'ARCHER',
        ).length;
    }
    if (this.open[seat]?.turnNumber !== b.turn.turnNumber) {
      this.closeTurn(seat);
      this.open[seat] = {
        turnNumber: b.turn.turnNumber,
        legalAttack: false,
        attacked: false,
        damaged: false,
      };
      e.ownTurns += 1;
      this.turnStartThreats(b, seat);
    }
    const t = this.open[seat];
    e.decisions += 1;
    const legal = context.legalActions;
    if (legal.some((a) => a.type === 'BASIC_ATTACK')) {
      e.decisionsWithLegalAttack += 1;
      t.legalAttack = true;
      e.firstLegalAttackTurn ??= b.turn.turnNumber;
    }
    const enemyBase = positionKey(b.bases[otherSeat(seat)]);
    if (legal.some((a) => a.type === 'BASIC_MOVE' && positionKey(a.destination) === enemyBase))
      e.baseCaptureOpportunities += 1;
    if (action.type === 'BASIC_MOVE') this.onMove(b, seat, action.unitId, action.destination);
  }

  /** After a committed transition (same call site as MatchAnalytics.onTransition). */
  onTransition(
    before: MatchState,
    after: MatchState,
    events: readonly MatchEvent[],
    action: MatchAction | null,
  ): void {
    const b = battleOf(before);
    const a = battleOf(after);
    if (b === null || a === null || action === null) return;
    const actor = b.turn.activeSeat;
    const e = this.seats[actor];
    const t = this.open[actor];
    const ownerOf = (id: string): Unit | undefined => b.units.find((u) => u.id === id);
    for (const ev of events) {
      if (ev.type === 'AP_SPENT' && ev.seat === actor) {
        e.apSpent += ev.amount;
        if (action.type === 'BASIC_MOVE') e.moveAp += ev.amount;
      } else if (ev.type === 'UNIT_ATTACKED' && ev.seat === actor) {
        e.attacks += 1;
        e.firstAttackTurn ??= b.turn.turnNumber;
        if (t !== null) t.attacked = true;
        if (ownerOf(ev.attackerId)?.type === 'ARCHER') e.archerAttacks += 1;
      } else if (ev.type === 'DAMAGE_RESOLVED') {
        const attacker = ownerOf(ev.attackerId);
        if (attacker?.owner !== actor) continue;
        e.hpDamage += ev.hpLoss;
        if (attacker.type === 'ARCHER') e.archerHpDamage += ev.hpLoss;
        if (ev.hpLoss === 0 && ev.absorbedDamage > 0) e.shieldOnlyHits += 1;
        if (ev.hpLoss > 0) {
          e.firstDamageTurn ??= b.turn.turnNumber;
          if (t !== null) t.damaged = true;
        }
      }
    }
    if (action.type === 'PLAY_CARD') {
      const card = b.players[actor].hand.find((c) => c.id === action.cardInstanceId);
      const excl = action.mode === 'EXCLUSIVE';
      if (card?.definitionId === 'REPOSITION') {
        if (excl) e.repositionExclusive += 1;
        else e.repositionGeneric += 1;
      } else if (card?.definitionId === 'ARROW_VOLLEY') {
        if (excl) e.volleyExclusive += 1;
        else e.volleyGeneric += 1;
      }
    }
  }

  report(final: MatchState | null): EngagementReport {
    this.closeTurn(0);
    this.closeTurn(1);
    const f = final === null ? null : battleOf(final);
    for (const s of [0, 1] as const)
      this.seats[s].archersAtEnd =
        f === null ? 0 : f.units.filter((u) => u.owner === s && u.type === 'ARCHER').length;
    return {
      schemaVersion: ENGAGEMENT_SCHEMA_VERSION,
      seats: [{ ...this.seats[0] }, { ...this.seats[1] }],
    };
  }

  private closeTurn(seat: Seat): void {
    const t = this.open[seat];
    if (t === null) return;
    const e = this.seats[seat];
    if (t.legalAttack) {
      e.turnsWithLegalAttack += 1;
      if (!t.attacked) e.turnsWithLegalAttackNoAttack += 1;
    }
    if (t.damaged) e.damageTurns += 1;
    this.open[seat] = null;
  }

  private turnStartThreats(b: GameState, seat: Seat): void {
    const e = this.seats[seat];
    const op = otherSeat(seat);
    const reaches = computeReach(b, this.rules);
    const ap = this.rules.turn.actionPoints;
    const king = b.units.find((u) => u.owner === seat && u.type === 'KING');
    if (king !== undefined && threatOn(this.rules, reaches, op, king, ap).potential >= 1)
      e.kingThreatTurns += 1;
    const occupied = (p: Position) =>
      b.units.some((u) => positionKey(u.position) === positionKey(p));
    if (!occupied(b.bases[seat]) && captureReach(reaches, op, b.bases[seat]).potential)
      e.ownBaseThreatTurns += 1;
    if (!occupied(b.bases[op]) && captureReach(reaches, seat, b.bases[op]).potential)
      e.enemyBaseThreatTurns += 1;
  }

  private onMove(b: GameState, seat: Seat, unitId: string, to: Position): void {
    const e = this.seats[seat];
    const unit = b.units.find((u) => u.id === unitId);
    if (unit === undefined) return;
    e.moves += 1;
    const op = otherSeat(seat);
    const enemies = b.units.filter((u) => u.owner === op);
    const profile = getAttackProfile(this.rules, unit.type);
    const canHit = (from: Position) =>
      enemies.some((t) => isTargetInAttackRange(profile, from, t.position));
    if (!canHit(unit.position) && canHit(to)) e.movesCreatingAttack += 1;
    if (manhattan(to, b.bases[op]) < manhattan(unit.position, b.bases[op]))
      e.movesTowardEnemyBase += 1;
    const toKey = positionKey(to);
    if (this.lastFrom.get(unitId) === toKey) e.moveReversals += 1;
    this.lastFrom.set(unitId, positionKey(unit.position));
    const king = b.units.find((u) => u.owner === seat && u.type === 'KING');
    if (king !== undefined) {
      const ap = this.rules.turn.actionPoints;
      const before = threatOn(this.rules, computeReach(b, this.rules), op, king, ap).potential;
      const movedUnits = b.units.map((u) => (u.id === unitId ? { ...u, position: to } : u));
      const kingAfter = movedUnits.find((u) => u.id === king.id) ?? king;
      const after = threatOn(
        this.rules,
        computeReach({ units: movedUnits }, this.rules),
        op,
        kingAfter,
        ap,
      ).potential;
      if (after > before) e.movesExposingKing += 1;
    }
  }
}

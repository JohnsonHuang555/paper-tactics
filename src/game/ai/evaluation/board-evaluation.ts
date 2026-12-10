import type { Ruleset } from '../../config/ruleset';
import type { GameResult, GameState } from '../../domain/game-state';
import { loneKingTimeoutAtTurnEnd } from '../../engine/lone-king';
import { previewPlayerTurnEnd } from '../../turn/turn-manager';
import type { Position } from '../../domain/position';
import { isSamePosition } from '../../board/coordinates';
import { chebyshevDistance } from '../../board/distance';
import { otherSeat, type Seat, type Unit } from '../../domain/unit';
import { getAttackProfile, isTargetInAttackRange } from '../../combat/attack';
import type { CardPreference, EvaluationModel, EvaluationWeights } from '../ai-config';
import { ATTACK_CARDS, MOVE_CARDS, probabilityHolds, type HandBelief } from '../search/belief';
import { aliveOf, handUtility } from './card-value';
import {
  approxMoves,
  approxMovesToAttack,
  captureReach,
  computeReach,
  threatOn,
  type UnitReach,
} from './features';

/**
 * Board evaluation from ONE seat's perspective (Phase 1D.1, AI_EVALUATION_SPEC.md).
 * Positive = good for `seat`. Pure, deterministic, finite.
 *
 * Terminal ranking (lexicographic in effect): WIN = +1,000,000, LOSS =
 * −1,000,000, DRAW = 0; every non-terminal total is CLAMPED to ±100,000, so no
 * non-terminal position can ever outrank a win or underrank a loss.
 *
 * Reads only: units, bases, turn, the own hand, the opponent's hand COUNT and
 * public discard (through `HandBelief`). Never the opponent's hand contents,
 * deck order or RNG (the synthetic state's placeholders are never read).
 */
export const TERMINAL_WIN = 1_000_000;
export const TERMINAL_LOSS = -1_000_000;
export const NON_TERMINAL_BOUND = 100_000;

export interface EvaluationBreakdown {
  readonly material: number;
  readonly damage: number;
  readonly shield: number;
  readonly kingSafety: number;
  readonly enemyKingPressure: number;
  readonly ownBaseSafety: number;
  readonly enemyBasePressure: number;
  readonly mobility: number;
  readonly attackPressure: number;
  readonly cardUtility: number;
  readonly apEfficiency: number;
  /** TURN_END model: own − enemy approach to attack range (heuristic). */
  readonly engagement: number;
  /** TURN_END model: urgency × (realised enemy HP loss + offensive potential). */
  readonly progress: number;
  /** TURN_END model: −drawAversion × advantage when ending here is a CERTAIN draw. */
  readonly drawAdjustment: number;
  /** TURN_END_1D3A: extra share of our one-turn offensive potential. */
  readonly offenseEmphasis: number;
  /** TURN_END_1D3A: coordinated pressure (enemies attackable by ≥ 2 of our units). */
  readonly focusFire: number;
  /** TURN_END_1D3A: archer shooting positions, focus and cavalry risk. */
  readonly archerPressure: number;
  readonly terminal: number;
  readonly total: number;
}

export type ThreatClass = 'NONE' | 'CERTAIN' | 'POTENTIAL' | 'CONDITIONAL';

export interface Evaluation {
  readonly breakdown: EvaluationBreakdown;
  /** Classified threats against OUR king and OUR base (diagnostics, tests). */
  readonly ownKingThreat: ThreatClass;
  readonly ownBaseThreat: ThreatClass;
  /** TURN_END model: the formal draw a player END_TURN here would trigger (public data), else null. */
  readonly turnEndDraw: GameResult | null;
}

/** Decision-level context for the progress urgency (constant for every plan of one decision). */
export interface ProgressContext {
  /** No-progress counter at the decision root (public). */
  readonly noProgressTurnCount: number;
  /** Total enemy HP at the decision root: realised damage = root − plan state. */
  readonly rootEnemyHp: number;
  /** Advantage at the root (same scale as `advantageOf`). */
  readonly rootAdvantage: number;
}

export interface EvaluationInput {
  readonly state: GameState;
  readonly rules: Ruleset;
  readonly seat: Seat;
  readonly weights: EvaluationWeights;
  readonly cardPreference: CardPreference;
  /** Opponent hand belief (public data only). */
  readonly enemyBelief: HandBelief;
  /** LEGACY_1D1 only: AP already spent by the evaluated plan (penalised). */
  readonly apSpent: number;
  /** Default TURN_END_1D1A; LEGACY_1D1 reproduces PR #5 for Experiment B. */
  readonly model?: EvaluationModel;
  /** TURN_END model: decision-root progress data (null = no urgency). */
  readonly progress?: ProgressContext | null;
}

const ZERO: Omit<EvaluationBreakdown, 'terminal' | 'total'> = {
  material: 0,
  damage: 0,
  shield: 0,
  kingSafety: 0,
  enemyKingPressure: 0,
  ownBaseSafety: 0,
  enemyBasePressure: 0,
  mobility: 0,
  attackPressure: 0,
  cardUtility: 0,
  apEfficiency: 0,
  engagement: 0,
  progress: 0,
  drawAdjustment: 0,
  offenseEmphasis: 0,
  focusFire: 0,
  archerPressure: 0,
};

const isKing = (u: Unit) => u.type === 'KING';

export function evaluate(input: EvaluationInput): Evaluation {
  const { state, rules, seat, weights: w } = input;
  const op = otherSeat(seat);
  if (state.result !== null) {
    const terminal =
      state.result.kind === 'DRAW'
        ? 0
        : state.result.winner === seat
          ? TERMINAL_WIN
          : TERMINAL_LOSS;
    return {
      breakdown: { ...ZERO, terminal, total: terminal },
      ownKingThreat: 'NONE',
      ownBaseThreat: 'NONE',
      turnEndDraw: null,
    };
  }
  // Phase 1D.3b (experimental lone-king COUNTDOWN; never under v1.2-baseline): ending this
  // turn at the active seat's deadline is a CERTAIN formal loss (public data).
  if (
    (input.model ?? 'TURN_END_1D1A') !== 'LEGACY_1D1' &&
    state.turn.activeSeat === seat &&
    state.phase === 'BATTLE'
  ) {
    const timeout = loneKingTimeoutAtTurnEnd(state);
    if (timeout !== null && timeout.kind === 'WIN') {
      const terminal = timeout.winner === seat ? TERMINAL_WIN : TERMINAL_LOSS;
      return {
        breakdown: { ...ZERO, terminal, total: terminal },
        ownKingThreat: 'NONE',
        ownBaseThreat: 'NONE',
        turnEndDraw: null,
      };
    }
  }
  const reaches = computeReach(state, rules);
  const mine = state.units.filter((u) => u.owner === seat);
  const theirs = state.units.filter((u) => u.owner === op);
  const cost = (u: Unit) => rules.units[u.type].cost;
  const hpPts = (u: Unit) => (u.hp * cost(u)) / Math.max(1, u.maxHp);
  const sum = (us: Unit[], f: (u: Unit) => number) => us.reduce((s, u) => s + f(u), 0);
  const ap = rules.turn.actionPoints;

  // ---- material / HP / shield (non-king; the king is valued by king safety)
  const material =
    sum(
      mine.filter((u) => !isKing(u)),
      cost,
    ) -
    sum(
      theirs.filter((u) => !isKing(u)),
      cost,
    );
  const damage =
    sum(
      mine.filter((u) => !isKing(u)),
      hpPts,
    ) -
    sum(
      theirs.filter((u) => !isKing(u)),
      hpPts,
    );
  const shield = sum(mine, (u) => u.shield) - sum(theirs, (u) => u.shield);

  // ---- card possession: ours is known exactly, theirs only as a public-data belief
  const ownHand = state.players[seat].hand;
  const ownHas = (defs: readonly string[]) =>
    ownHand.some((c) => defs.includes(c.definitionId)) ? 1 : 0;
  const pEnemyAttack = probabilityHolds(input.enemyBelief, [...ATTACK_CARDS, ...MOVE_CARDS]);
  const pEnemyMove = probabilityHolds(input.enemyBelief, MOVE_CARDS);
  const pOwnAttack = ownHas([...ATTACK_CARDS, ...MOVE_CARDS]);
  const pOwnMove = ownHas(MOVE_CARDS);

  // ---- kings
  const myKing = mine.find(isKing);
  const theirKing = theirs.find(isKing);
  let kingSafety = 0;
  let ownKingThreat: ThreatClass = 'NONE';
  if (myKing !== undefined) {
    const t = threatOn(rules, reaches, op, myKing, ap);
    const hp = myKing.hp;
    ownKingThreat =
      t.certain >= hp
        ? 'CERTAIN'
        : t.potential >= hp
          ? 'POTENTIAL'
          : t.conditional >= hp
            ? 'CONDITIONAL'
            : 'NONE';
    const lethal =
      ownKingThreat === 'CERTAIN'
        ? 120
        : ownKingThreat === 'POTENTIAL'
          ? 60
          : ownKingThreat === 'CONDITIONAL'
            ? 30 * pEnemyAttack
            : 0;
    kingSafety =
      3 * hp +
      myKing.shield -
      2 * t.potential -
      pEnemyAttack * (t.conditional - t.potential) -
      lethal +
      Math.min(3, guards(mine, myKing)) +
      0.5 * Math.min(4, escapes(reaches, myKing));
  }
  let enemyKingPressure = 0;
  if (theirKing !== undefined) {
    const t = threatOn(rules, reaches, seat, theirKing, ap);
    const hp = theirKing.hp;
    const lethal =
      t.certain >= hp ? 60 : t.potential >= hp ? 30 : t.conditional >= hp ? 15 * pOwnAttack : 0;
    enemyKingPressure =
      -3 * hp -
      theirKing.shield +
      2 * t.potential +
      pOwnAttack * (t.conditional - t.potential) +
      lethal -
      Math.min(3, guards(theirs, theirKing)) -
      0.5 * Math.min(4, escapes(reaches, theirKing));
  }

  // ---- fixed bases (bases[seat] is permanent; NOT the king's cell)
  const myBase = state.bases[seat];
  const theirBase = state.bases[op];
  let ownBaseSafety = 0;
  let ownBaseThreat: ThreatClass = 'NONE';
  if (mine.some((u) => isSamePosition(u.position, myBase))) {
    ownBaseSafety += 4;
  } else {
    const cap = captureReach(reaches, op, myBase);
    ownBaseThreat = cap.potential ? 'POTENTIAL' : cap.conditional ? 'CONDITIONAL' : 'NONE';
    ownBaseSafety -= cap.potential ? 150 : cap.conditional ? 75 * pEnemyMove : 0;
  }
  ownBaseSafety += Math.min(
    3,
    mine.filter((u) => chebyshevDistance(u.position, myBase) === 1).length,
  );
  // Approach gradient: linear in the APPROXIMATE move count (0 … 8). Cavalry,
  // the fastest base raider, counts double. A heuristic, not a proven path length.
  const approach = (u: Unit, cell: Position) =>
    ((u.type === 'CAVALRY' ? 1.5 : 0.75) * (8 - approxMoves(state, rules, u, cell))) / 2;
  ownBaseSafety -= sum(theirs, (u) => approach(u, myBase));

  let enemyBasePressure = 0;
  if (theirs.some((u) => isSamePosition(u.position, theirBase))) {
    enemyBasePressure -= 2;
  } else {
    const cap = captureReach(reaches, seat, theirBase);
    enemyBasePressure += cap.potential ? 40 : cap.conditional ? 20 * (0.5 + 0.5 * pOwnMove) : 0;
  }
  enemyBasePressure += sum(mine, (u) => approach(u, theirBase));

  // ---- mobility (geometric: basic-move destinations, independent of current AP)
  const mob = (s: Seat) =>
    reaches.filter((r) => r.unit.owner === s).reduce((n, r) => n + r.basic.length, 0);
  const mobility = mob(seat) - mob(op);

  // ---- combat pressure on non-king units (ours next turn ×0.5; theirs is imminent ×1)
  const lossValue = (loss: number, t: Unit) =>
    (loss * cost(t)) / Math.max(1, t.maxHp) + (loss >= t.hp ? cost(t) * 0.5 : 0);
  const myOffense = sum(
    theirs.filter((u) => !isKing(u)),
    (t) => lossValue(threatOn(rules, reaches, seat, t, ap).potential, t),
  );
  const attackPressure =
    0.5 * myOffense -
    sum(
      mine.filter((u) => !isKing(u)),
      (t) => lossValue(threatOn(rules, reaches, op, t, ap).potential, t),
    );

  const cardUtility = handUtility(rules, ownHand, aliveOf(state.units, seat), input.cardPreference);
  const model = input.model ?? 'TURN_END_1D1A';

  // ---- 1D.1a TURN_END terms (AI_EVALUATION_SPEC.md §1.1, §9–§11)
  let apEfficiency: number;
  let engagement = 0;
  let offenseEmphasis = 0;
  let focusFire = 0;
  let archerPressure = 0;
  /** TURN_END_1D3A: bounded stagnation multiplier on the engagement term (1 = none). */
  let engagementScale = 1;
  let progress = 0;
  let turnEndDraw: GameResult | null = null;
  if (model === 'LEGACY_1D1') {
    apEfficiency = -input.apSpent; // PR #5 semantics (Experiment B only)
  } else {
    // The plan is valued as "the turn ends here": unused AP is forfeited.
    const preview =
      state.turn.activeSeat === seat && state.phase === 'BATTLE'
        ? previewPlayerTurnEnd(state, rules)
        : { noProgressTurnCount: state.noProgressTurnCount, result: null };
    turnEndDraw = preview.result;
    apEfficiency = turnEndDraw === null ? -state.turn.actionPoints : 0;
    if (w.engagement > 0) {
      engagement =
        sum(
          mine.filter((u) => !isKing(u)),
          (u) => engagementOf(state, rules, u, theirs),
        ) -
        sum(
          theirs.filter((u) => !isKing(u)),
          (u) => engagementOf(state, rules, u, mine),
        );
    }
    const pc = input.progress ?? null;
    if (pc !== null && w.progressUrgency > 0) {
      const stage = Math.min(3, Math.floor(pc.noProgressTurnCount / 5)); // 0–4, 5–9, 10–14, 15–19
      // Behind on material: a draw is an acceptable result, so urgency is damped.
      const gate = pc.rootAdvantage < -2 ? 0.25 : 1;
      const urgency = (stage / 3) * gate;
      const realised = Math.max(0, pc.rootEnemyHp - sum(theirs, (u) => u.hp));
      const kingPotential =
        theirKing === undefined ? 0 : threatOn(rules, reaches, seat, theirKing, ap).potential;
      progress = urgency * (2 * realised + 0.5 * myOffense + kingPotential);
    }
    if (model === 'TURN_END_1D3A') {
      // AI_EVALUATION_SPEC.md §14. All four terms are gated by their weights (0 = off).
      offenseEmphasis = 0.5 * myOffense;
      if (w.focusFire > 0) focusFire = focusFireOf(rules, reaches, seat, theirs);
      if (w.archerPressure > 0)
        archerPressure = archerPressureOf(rules, reaches, seat, mine, theirs, ap);
      if (pc !== null && w.stagnationEngagement > 0 && pc.rootAdvantage >= -2) {
        const stage = Math.min(3, Math.floor(pc.noProgressTurnCount / 5));
        engagementScale = 1 + (w.stagnationEngagement * stage) / 3;
      }
    }
  }

  const weighted = {
    material: w.material * material,
    damage: w.damage * damage,
    shield: w.shield * shield,
    kingSafety: w.kingSafety * kingSafety,
    enemyKingPressure: w.enemyKingPressure * enemyKingPressure,
    ownBaseSafety: w.ownBaseSafety * ownBaseSafety,
    enemyBasePressure: w.enemyBasePressure * enemyBasePressure,
    mobility: w.mobility * mobility,
    attackPressure: w.attackPressure * attackPressure,
    cardUtility: w.cardUtility * cardUtility,
    apEfficiency: w.apEfficiency * apEfficiency,
    engagement: w.engagement * engagement * engagementScale,
    progress: w.progressUrgency * progress,
    drawAdjustment: 0,
    offenseEmphasis: w.offenseEmphasis * offenseEmphasis,
    focusFire: w.focusFire * focusFire,
    archerPressure: w.archerPressure * archerPressure,
  };
  let raw = Object.values(weighted).reduce((s, v) => s + v, 0);
  if (turnEndDraw !== null) {
    // CERTAIN draw (formal rules, public data): the game ends here, so future
    // potentials are worthless. Explicit draw value = −drawAversion × our
    // material advantage: below playing on when ahead, above it when behind,
    // 0 when even; never comparable to a win or a loss (|value| ≤ the clamp).
    const drawValue = -w.drawAversion * advantageOf(state, rules, seat);
    weighted.drawAdjustment = drawValue - raw;
    raw = drawValue;
  }
  const total = Number.isFinite(raw)
    ? Math.max(-NON_TERMINAL_BOUND, Math.min(NON_TERMINAL_BOUND, raw))
    : 0;
  return {
    breakdown: { ...weighted, terminal: 0, total },
    ownKingThreat,
    ownBaseThreat,
    turnEndDraw,
  };
}

/**
 * Symmetric material-style advantage (own − enemy): army cost, HP value and
 * shields of non-king units plus 3 × king HP difference. Same scale as the
 * material / damage features. Used for draw valuation and urgency gating.
 */
export function advantageOf(state: Pick<GameState, 'units'>, rules: Ruleset, seat: Seat): number {
  let a = 0;
  for (const u of state.units) {
    const sign = u.owner === seat ? 1 : -1;
    if (u.type === 'KING') a += sign * 3 * u.hp;
    else {
      const c = rules.units[u.type].cost;
      a += sign * (c + (u.hp * c) / Math.max(1, u.maxHp) + u.shield);
    }
  }
  return a;
}

/**
 * Coordinated pressure (TURN_END_1D3A, HEURISTIC): for every enemy unit, how many
 * of our NON-king units could attack it in our next turn — from their current
 * cell or after one BASIC move (formal attack range, current board). Each
 * attacker beyond the first adds 1 (at most 2 extra), × 2 for the enemy king.
 * AP and the one-attack-per-unit limit are not modelled: an indicator of
 * focus potential, not a plan.
 */
function focusFireOf(
  rules: Ruleset,
  reaches: readonly UnitReach[],
  seat: Seat,
  theirs: readonly Unit[],
): number {
  let v = 0;
  for (const t of theirs) {
    let n = 0;
    for (const r of reaches) {
      const a = r.unit;
      if (a.owner !== seat || a.type === 'KING') continue;
      const profile = getAttackProfile(rules, a.type);
      if (
        isTargetInAttackRange(profile, a.position, t.position) ||
        r.basic.some((c) => isTargetInAttackRange(profile, c, t.position))
      )
        n += 1;
    }
    v += Math.min(2, Math.max(0, n - 1)) * (t.type === 'KING' ? 2 : 1);
  }
  return v;
}

/**
 * Archer pressure (TURN_END_1D3A, HEURISTIC; ARCHER_PRESSURE_PROFILE.md). Per own
 * archer, using only the formal attack range and the current board:
 *   +1 an enemy is in range now (+0.5 if it is infantry — the archer's counter
 *      target, +1 if it is the king); otherwise +0.4 if one basic move, or
 *      +0.2 if a card move (REPOSITION), brings an enemy into range;
 *   −1 if the enemy's one-turn POTENTIAL threat would kill the archer
 *      (−0.4 if it would only damage it) — e.g. cavalry in charge distance;
 *   +0.5 for every enemy in range of ≥ 2 archers (volley focus).
 * No archer → 0: the profile then plays exactly like its base weights.
 */
function archerPressureOf(
  rules: Ruleset,
  reaches: readonly UnitReach[],
  seat: Seat,
  mine: readonly Unit[],
  theirs: readonly Unit[],
  ap: number,
): number {
  const archers = mine.filter((u) => u.type === 'ARCHER');
  if (archers.length === 0) return 0;
  const profile = getAttackProfile(rules, 'ARCHER');
  const op = otherSeat(seat);
  const covered = new Map<string, number>();
  let v = 0;
  for (const a of archers) {
    const inRange = theirs.filter((t) => isTargetInAttackRange(profile, a.position, t.position));
    if (inRange.length > 0) {
      v += 1;
      if (inRange.some((t) => t.type === 'INFANTRY')) v += 0.5;
      if (inRange.some((t) => t.type === 'KING')) v += 1;
      for (const t of inRange) covered.set(t.id, (covered.get(t.id) ?? 0) + 1);
    } else {
      const r = reaches.find((x) => x.unit.id === a.id);
      const reachable = (cells: readonly Position[]) =>
        cells.some((c) => theirs.some((t) => isTargetInAttackRange(profile, c, t.position)));
      if (r !== undefined && reachable(r.basic)) v += 0.4;
      else if (r !== undefined && reachable(r.card)) v += 0.2;
    }
    const danger = threatOn(rules, reaches, op, a, ap).potential;
    if (danger >= a.hp) v -= 1;
    else if (danger > 0) v -= 0.4;
  }
  for (const n of covered.values()) if (n >= 2) v += 0.5;
  return v;
}

/** (8 − heuristic moves to attack range of the nearest target) / 8 ∈ [0, 1]. */
function engagementOf(
  state: Pick<GameState, 'units'>,
  rules: Ruleset,
  unit: Unit,
  targets: readonly Unit[],
): number {
  if (targets.length === 0) return 0;
  return (8 - approxMovesToAttack(state, rules, unit, targets, 8)) / 8;
}

function guards(side: readonly Unit[], king: Unit): number {
  return side.filter((u) => u.id !== king.id && chebyshevDistance(u.position, king.position) === 1)
    .length;
}

function escapes(reaches: readonly UnitReach[], king: Unit): number {
  return reaches.find((r) => r.unit.id === king.id)?.basic.length ?? 0;
}

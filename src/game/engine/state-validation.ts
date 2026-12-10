import { isInsideBoard, isSamePosition, isWellFormedPosition } from '../board/coordinates';
import { getTurnActionPointLimit, getUnitShieldLimit, validateArmyLimits } from '../config/limits';
import { validateCardConservation } from '../cards/deck-manager';
import type { Ruleset } from '../config/ruleset';
import { ENGINE_RANDOM_VERSION, isValidRngState } from '../random/prng';
import type { PlayerState } from '../domain/card';
import type { GamePhase, GameState, TurnPhase } from '../domain/game-state';
import { positionKey } from '../domain/position';
import { SEATS, UNIT_TYPES, otherSeat, type Seat } from '../domain/unit';
import { isLoneKing, loneKingRule } from './lone-king';

const GAME_PHASES: readonly GamePhase[] = ['DEPLOYMENT', 'REVEAL', 'BATTLE', 'FINISHED'];
const TURN_PHASES: readonly TurnPhase[] = ['TURN_START', 'ACTION', 'DISCARD', 'TURN_END'];
const WIN_REASONS: readonly string[] = [
  'KING_KILLED',
  'BASE_CAPTURED',
  'SURRENDER',
  'AFK',
  'ARMY_ELIMINATED',
  'LONE_KING_TIMEOUT',
];
const DRAW_REASONS: readonly string[] = ['DRAW_NO_PROGRESS', 'DRAW_TURN_LIMIT'];

const isNonNegSafeInt = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isSeat = (v: unknown): v is Seat => v === 0 || v === 1;

/**
 * Runtime invariants of a GameState.
 *
 * Input contract: a value that already has the GameState SHAPE (objects and
 * arrays where the type says so), e.g. produced by this engine or by a trusted
 * loader. Field VALUES are checked at runtime (enums, integers, ranges, rule
 * limits) and never trusted from the type system. It is not a JSON-schema
 * validator for arbitrary `unknown` input; a future replay/DB loader must
 * check the shape first.
 *
 * Returns human-readable issues; empty = valid. Never mutates or clamps.
 */
export function validateGameState(state: GameState, rules: Ruleset): string[] {
  const issues: string[] = [];
  if (state.rulesetVersion !== rules.version) issues.push('rulesetVersion does not match ruleset');
  if (state.engineRandomVersion !== ENGINE_RANDOM_VERSION) {
    issues.push(`engineRandomVersion must be ${ENGINE_RANDOM_VERSION}`);
  }
  if (typeof state.matchId !== 'string' || state.matchId.length === 0)
    issues.push('matchId is empty');
  if (!isNonNegSafeInt(state.stateVersion))
    issues.push('stateVersion must be a non-negative safe integer');
  if (!GAME_PHASES.includes(state.phase)) issues.push('phase is not a valid game phase');

  const t = state.turn;
  if (!Number.isSafeInteger(t.turnNumber) || t.turnNumber < 1)
    issues.push('turnNumber must be a safe integer >= 1');
  if (!isSeat(t.activeSeat)) issues.push('activeSeat must be 0 or 1');
  if (!TURN_PHASES.includes(t.phase)) issues.push('turn phase is not valid');
  if (typeof t.hadProgressThisTurn !== 'boolean')
    issues.push('hadProgressThisTurn must be boolean');
  if (typeof t.tacticalConversionUsed !== 'boolean')
    issues.push('tacticalConversionUsed must be boolean');
  if (typeof t.hadPlayerActionThisTurn !== 'boolean')
    issues.push('hadPlayerActionThisTurn must be boolean');
  issues.push(...validateTurnAndCards(state, rules));
  const apLimit = getTurnActionPointLimit(rules, t.turnNumber);
  if (!isNonNegSafeInt(t.actionPoints) || t.actionPoints > apLimit) {
    issues.push(`actionPoints out of range (turn ${t.turnNumber} allows 0..${apLimit})`);
  }

  const ids = new Set<string>();
  const cells = new Set<string>();
  for (const u of state.units) {
    if (typeof u.id !== 'string' || u.id.length === 0) issues.push('unit id is empty');
    if (ids.has(u.id)) issues.push(`duplicate unit id ${u.id}`);
    ids.add(u.id);
    if (!isSeat(u.owner)) issues.push(`unit ${u.id} has invalid owner`);
    if (!UNIT_TYPES.includes(u.type)) {
      issues.push(`unit ${u.id} has invalid type`);
      continue;
    }
    if (!isWellFormedPosition(u.position) || !isInsideBoard(u.position, rules.board)) {
      issues.push(`unit ${u.id} has an invalid position`);
    } else {
      const k = positionKey(u.position);
      if (cells.has(k)) issues.push(`units overlap at ${k}`);
      cells.add(k);
    }
    if (u.maxHp !== rules.units[u.type].hp) issues.push(`unit ${u.id} maxHp differs from ruleset`);
    if (!Number.isSafeInteger(u.hp) || u.hp < 1 || u.hp > rules.units[u.type].hp) {
      issues.push(`unit ${u.id} hp out of range`);
    }
    const shieldLimit = getUnitShieldLimit(rules, u.type);
    if (!isNonNegSafeInt(u.shield) || u.shield > shieldLimit) {
      issues.push(`unit ${u.id} shield must be an integer in 0..${shieldLimit}`);
    }
  }

  const kingsOf = (seat: Seat) =>
    state.units.filter((u) => u.owner === seat && u.type === 'KING').length;
  for (const seat of SEATS) {
    const base = state.bases[seat];
    if (!isWellFormedPosition(base) || !isInsideBoard(base, rules.board)) {
      issues.push(`base of seat ${seat} is invalid`);
    } else if (base.y !== rules.deployment.kingRow[seat]) {
      issues.push(`base of seat ${seat} is not on its king row`);
    }
    issues.push(...validateArmyLimits(state.units, rules, seat));
    if (state.phase === 'BATTLE' && kingsOf(seat) !== 1) {
      issues.push(`seat ${seat} has no king during BATTLE`);
    }
  }

  for (const [label, list] of [
    ['movedUnitIds', t.movedUnitIds],
    ['attackedUnitIds', t.attackedUnitIds],
  ] as const) {
    if (new Set(list).size !== list.length) issues.push(`${label} has duplicates`);
    for (const id of list) {
      const u = state.units.find((x) => x.id === id);
      if (u === undefined) issues.push(`${label} references missing unit ${id}`);
      else if (u.owner !== t.activeSeat)
        issues.push(`${label} references a unit of the inactive seat`);
    }
  }

  issues.push(...validateLoneKing(state, rules));
  issues.push(...validateResult(state, rules));
  return issues;
}

/**
 * Phase 1D.3b experimental lone-king state: present iff the ruleset has the
 * rule (during BATTLE / FINISHED); well-formed; a countdown only for a
 * non-exempt seat without an army, never in ARMY_ELIMINATED mode; a
 * non-exempt lone king of a running COUNTDOWN game must be counting down.
 *
 * Phase 1D.3b.1 F01: exempt / deadline are HISTORY that a finished game keeps
 * (e.g. a lone king that was then killed: KING_KILLED). Their consistency is
 * therefore checked against "the seat has no non-king unit" — true before and
 * after its king dies, since an army never grows back — not against
 * isLoneKing (which needs a living king).
 *
 * F04 bounds (from settleLoneKing: deadline = nextOwnTurn(trigger turn) +
 * 2·(ownTurns − 1), trigger turn ≤ current turn t): a deadline lies on a turn
 * of its seat, is never before t (the game ends at the deadline's TURN_END at
 * the latest), and is at most nextOwnTurn(t) + 2·(ownTurns − 1), i.e. at most
 * ownTurns own turns remain.
 */
function validateLoneKing(state: GameState, rules: Ruleset): string[] {
  const rule = loneKingRule(rules);
  const lk = state.loneKing;
  const battle = state.phase === 'BATTLE' || state.phase === 'FINISHED';
  if (rule === null || !battle) {
    return lk === undefined ? [] : ['loneKing state exists without a lone-king rule'];
  }
  if (lk === undefined) return ['loneKing state missing under a lone-king rule'];
  const issues: string[] = [];
  for (const seat of SEATS) {
    const exempt: unknown = lk.exempt[seat];
    const d: unknown = lk.deadline[seat];
    if (typeof exempt !== 'boolean') issues.push(`loneKing.exempt[${seat}] must be boolean`);
    if (d !== null && !(Number.isSafeInteger(d) && (d as number) >= 2))
      issues.push(`loneKing.deadline[${seat}] must be null or an integer ≥ 2`);
    const lone = isLoneKing(state.units, seat);
    const noArmy = !state.units.some((u) => u.owner === seat && u.type !== 'KING');
    if (exempt === true && !noArmy) issues.push(`seat ${seat} is exempt but has non-king units`);
    if (d !== null) {
      if (rule.mode !== 'COUNTDOWN') issues.push('a lone-king deadline requires COUNTDOWN mode');
      if (exempt === true) issues.push(`exempt seat ${seat} cannot count down`);
      if (!noArmy) issues.push(`seat ${seat} counts down but still has non-king units`);
      if (typeof d === 'number' && rule.mode === 'COUNTDOWN') {
        const t = state.turn.turnNumber;
        const nextOwn = state.turn.activeSeat === seat ? t + 2 : t + 1;
        const latest = nextOwn + 2 * (rule.ownTurns - 1);
        if (d > latest)
          issues.push(
            `loneKing.deadline[${seat}] ${d} leaves more than ${rule.ownTurns} own turns (latest ${latest})`,
          );
      }
      if (
        typeof d === 'number' &&
        (d % 2 === 1) !== (seat === state.firstSeat) // own turns: firstSeat on odd turns
      )
        issues.push(`loneKing.deadline[${seat}] is not a turn of seat ${seat}`);
      if (typeof d === 'number' && d < state.turn.turnNumber)
        issues.push(`loneKing.deadline[${seat}] already passed`);
    } else if (rule.mode === 'COUNTDOWN' && exempt === false && lone && state.result === null) {
      issues.push(`non-exempt lone king of seat ${seat} must be counting down`);
    }
  }
  return issues;
}

/** Phase 1B: turn lifecycle, card zones, AFK, draw counters and RNG. */
function validateTurnAndCards(state: GameState, rules: Ruleset): string[] {
  const issues: string[] = [];
  const t = state.turn;
  const inBattle = state.phase === 'BATTLE' || state.phase === 'FINISHED';
  if (!isSeat(state.firstSeat)) issues.push('firstSeat must be 0 or 1');
  if (inBattle) {
    if (t.phase !== 'ACTION' && t.phase !== 'DISCARD') {
      issues.push(`turn phase ${t.phase} is transient and cannot be stored`);
    }
    if (isSeat(state.firstSeat) && Number.isSafeInteger(t.turnNumber)) {
      const expected = t.turnNumber % 2 === 1 ? state.firstSeat : otherSeat(state.firstSeat);
      if (t.activeSeat !== expected)
        issues.push('activeSeat does not match firstSeat and turnNumber parity');
    }
    if (t.turnNumber > rules.draw.totalTurnLimit) {
      issues.push(`turnNumber exceeds the total turn limit ${rules.draw.totalTurnLimit}`);
    }
    if (t.phase === 'DISCARD') {
      // F03: END_TURN forfeits all remaining AP before the discard step.
      if (!t.hadPlayerActionThisTurn) {
        issues.push('DISCARD phase requires a player action (END_TURN) this turn');
      }
      if (t.actionPoints !== 0) issues.push('DISCARD phase requires actionPoints = 0');
    }
  }
  const players: unknown = state.players;
  if (!Array.isArray(players) || players.length !== 2) {
    issues.push('players must hold exactly two seats');
    return issues;
  }
  for (const seat of SEATS) {
    const p: unknown = state.players[seat];
    if (p === null || typeof p !== 'object') {
      issues.push(`player state of seat ${seat} is missing`);
      continue;
    }
    const zoneIssues = validateCardConservation(p as PlayerState, rules, seat);
    issues.push(...zoneIssues);
    if (zoneIssues.some((i) => i.includes('not an array') || i.includes('malformed'))) continue;
    issues.push(...validatePlayerSeat(state, rules, seat, p as PlayerState));
  }
  issues.push(...validateNoProgressCounter(state, rules));
  return issues;
}

function validatePlayerSeat(
  state: GameState,
  rules: Ruleset,
  seat: Seat,
  p: PlayerState,
): string[] {
  const issues: string[] = [];
  const t = state.turn;
  const r = state.result;
  const afkLimit = rules.afk.consecutiveAfkTimeoutLimit;
  if (!isValidRngState(p.rngState)) issues.push(`seat ${seat} rngState must be a uint32`);
  // Only the loser of an AFK result may sit at the limit; everyone else is below it.
  const afkLoser =
    r !== null && r.kind === 'WIN' && r.reason === 'AFK' && otherSeat(r.winner) === seat;
  const maxAfk = afkLoser ? afkLimit : afkLimit - 1;
  if (!isNonNegSafeInt(p.consecutiveAfkTimeouts) || p.consecutiveAfkTimeouts > maxAfk) {
    issues.push(`seat ${seat} consecutiveAfkTimeouts out of range 0..${maxAfk}`);
  }
  if (afkLoser && p.consecutiveAfkTimeouts !== afkLimit) {
    issues.push(`AFK result requires seat ${seat} to have ${afkLimit} consecutive AFK timeouts`);
  }
  if (state.phase !== 'BATTLE' && state.phase !== 'FINISHED') return issues;
  // Phase 1C (1B.1 P2): a streak can never exceed the seat's COMPLETED own turns.
  const ownDone = completedOwnTurns(state, seat);
  if (
    ownDone !== null &&
    isNonNegSafeInt(p.consecutiveAfkTimeouts) &&
    p.consecutiveAfkTimeouts > ownDone
  ) {
    issues.push(
      `seat ${seat} consecutiveAfkTimeouts ${p.consecutiveAfkTimeouts} exceeds its ${ownDone} completed turns`,
    );
  }
  const limit = rules.turn.handLimit;
  const maxActive = limit + Math.max(rules.turn.drawPerTurn, rules.turn.firstTurnDraw);
  const hand = p.hand.length;
  if (seat !== t.activeSeat) {
    if (hand > limit) issues.push(`inactive seat ${seat} holds ${hand} cards (limit ${limit})`);
  } else if (t.phase === 'DISCARD') {
    if (hand <= limit || hand > maxActive) {
      issues.push(`DISCARD phase requires ${limit + 1}..${maxActive} cards in hand (has ${hand})`);
    }
  } else if (hand > maxActive) {
    issues.push(`active seat ${seat} holds ${hand} cards (max ${maxActive} during ACTION)`);
  }
  return issues;
}

/** Results that are decided at TURN_END (the current turn counts as completed). */
const TURN_END_REASONS: readonly string[] = ['AFK', 'DRAW_NO_PROGRESS', 'DRAW_TURN_LIMIT'];

/**
 * Completed global turns: turnNumber − 1 while the turn is running (or ended
 * mid-turn by a win / surrender), turnNumber when the game ended at TURN_END.
 */
function completedTurns(state: GameState): number | null {
  const n = state.turn.turnNumber;
  if (!Number.isSafeInteger(n) || n < 1) return null;
  const r = state.result;
  return r !== null && TURN_END_REASONS.includes(r.reason) ? n : n - 1;
}

/** Completed own turns of `seat` (the first seat plays the odd global turns). */
function completedOwnTurns(state: GameState, seat: Seat): number | null {
  const done = completedTurns(state);
  if (done === null || !isSeat(state.firstSeat)) return null;
  return seat === state.firstSeat ? Math.ceil(done / 2) : Math.floor(done / 2);
}

/**
 * No-progress counter snapshot invariants:
 *  - non-negative integer, never above the draw limit;
 *  - equal to the limit only in a DRAW_NO_PROGRESS result;
 *  - never above the number of COMPLETED turns (turnNumber − 1 while the turn
 *    is running; turnNumber when the game ended at TURN_END).
 */
function validateNoProgressCounter(state: GameState, rules: Ruleset): string[] {
  const issues: string[] = [];
  const np = state.noProgressTurnCount;
  const npLimit = rules.draw.noProgressTurnLimit;
  if (!isNonNegSafeInt(np)) return ['noProgressTurnCount must be a non-negative integer'];
  const r = state.result;
  const isNoProgressDraw = r !== null && r.kind === 'DRAW' && r.reason === 'DRAW_NO_PROGRESS';
  if (np > npLimit || (np === npLimit && !isNoProgressDraw)) {
    issues.push(`noProgressTurnCount ${np} out of range`);
  }
  if (state.phase === 'BATTLE' || state.phase === 'FINISHED') {
    const endedAtTurnEnd = r !== null && TURN_END_REASONS.includes(r.reason);
    const completed = state.turn.turnNumber - (endedAtTurnEnd ? 0 : 1);
    if (Number.isSafeInteger(state.turn.turnNumber) && np > completed) {
      issues.push(`noProgressTurnCount ${np} exceeds the ${completed} completed turns`);
    }
  }
  return issues;
}

function standsOnEnemyBase(state: GameState, seat: Seat): boolean {
  const enemyBase = state.bases[otherSeat(seat)];
  return (
    isWellFormedPosition(enemyBase) &&
    state.units.some((u) => u.owner === seat && isSamePosition(u.position, enemyBase))
  );
}

/**
 * Result invariant matrix (SNAPSHOT invariants only, Phase 1B.1 F04).
 * A final state alone cannot prove the history (who surrendered, which action
 * killed the king); transition invariants are enforced by the engine and
 * replay invariants need a replay loader (Phase 1C+). Each row lists what any
 * engine-produced final state of that reason must satisfy:
 *
 * | reason           | kings            | enemy base occupied | turn phase      | other                                   |
 * |------------------|------------------|---------------------|-----------------|-----------------------------------------|
 * | KING_KILLED      | winner 1, loser 0| nobody              | ACTION          | winner = activeSeat                     |
 * | BASE_CAPTURED    | both             | winner only         | ACTION          | winner = activeSeat                     |
 * | SURRENDER        | both             | nobody              | ACTION, DISCARD | winner may be either seat               |
 * | AFK              | both             | nobody              | ACTION          | loser = activeSeat, loser AFK = limit   |
 * | DRAW_NO_PROGRESS | both             | nobody              | ACTION          | noProgress = limit                      |
 * | DRAW_TURN_LIMIT  | both             | nobody              | ACTION          | turnNumber = limit, noProgress < limit  |
 * For every reason: no AFK counter at the limit except the AFK loser, and the
 * no-progress counter is below its limit except in DRAW_NO_PROGRESS
 * (validatePlayerSeat / validateNoProgressCounter).
 */
function validateResult(state: GameState, rules: Ruleset): string[] {
  const issues: string[] = [];
  const r = state.result;
  const finished = state.phase === 'FINISHED';
  const onBase = (seat: Seat) => standsOnEnemyBase(state, seat);
  if (r === null) {
    if (finished) issues.push('a FINISHED game must have a result');
    for (const seat of SEATS) {
      if (onBase(seat)) issues.push(`seat ${seat} stands on the enemy base in an unfinished game`);
    }
    return issues;
  }
  if (!finished) issues.push('only a FINISHED game may have a result');
  if (onBase(0) && onBase(1)) issues.push('both seats stand on the enemy base');
  const kingOf = (seat: Seat) => state.units.some((u) => u.owner === seat && u.type === 'KING');
  const bothKings = kingOf(0) && kingOf(1);
  const t = state.turn;
  const requireBothKings = (reason: string) => {
    if (!bothKings) issues.push(`${reason} requires both kings alive`);
  };
  const requireNoBase = (reason: string) => {
    if (onBase(0) || onBase(1)) issues.push(`${reason} cannot have an occupied enemy base`);
  };
  const requireActionPhase = (reason: string) => {
    if (t.phase !== 'ACTION') issues.push(`${reason} must end in the ACTION phase`);
  };
  const kind: unknown = (r as { kind: unknown }).kind;
  if (kind === 'WIN' && r.kind === 'WIN') {
    if (!WIN_REASONS.includes(r.reason)) issues.push('result reason is not a valid win reason');
    if (!isSeat(r.winner)) {
      issues.push('result winner must be 0 or 1');
      return issues;
    }
    const winner = r.winner;
    const loser = otherSeat(winner);
    switch (r.reason) {
      case 'KING_KILLED':
        if (kingOf(loser)) issues.push('KING_KILLED but the loser king is alive');
        if (!kingOf(winner)) issues.push('KING_KILLED but the winner has no king');
        requireNoBase('KING_KILLED');
        requireActionPhase('KING_KILLED');
        if (t.activeSeat !== winner) issues.push('KING_KILLED winner must be the active seat');
        break;
      case 'BASE_CAPTURED':
        if (!onBase(winner)) {
          issues.push('BASE_CAPTURED but no winner unit stands on the enemy base');
        }
        if (onBase(loser)) issues.push('BASE_CAPTURED but the loser also occupies a base');
        requireBothKings('BASE_CAPTURED');
        requireActionPhase('BASE_CAPTURED');
        if (t.activeSeat !== winner) issues.push('BASE_CAPTURED winner must be the active seat');
        break;
      case 'SURRENDER':
        // Either seat may surrender at any time in BATTLE (incl. the opponent's turn / DISCARD).
        requireBothKings('SURRENDER');
        requireNoBase('SURRENDER');
        break;
      case 'ARMY_ELIMINATED': {
        // Phase 1D.3b: decided after an atomic step of the active seat (the winner).
        const lk = state.loneKing;
        if (loneKingRule(rules)?.mode !== 'ARMY_ELIMINATED')
          issues.push('ARMY_ELIMINATED requires the ARMY_ELIMINATED lone-king rule');
        if (!isLoneKing(state.units, loser))
          issues.push('ARMY_ELIMINATED loser must be a lone king');
        if (isLoneKing(state.units, winner) && lk?.exempt[winner] === false)
          issues.push('ARMY_ELIMINATED cannot hold when both seats are lone kings');
        if (lk?.exempt[loser] !== false) issues.push('ARMY_ELIMINATED loser cannot be exempt');
        requireBothKings('ARMY_ELIMINATED');
        requireNoBase('ARMY_ELIMINATED');
        requireActionPhase('ARMY_ELIMINATED');
        if (t.activeSeat !== winner) issues.push('ARMY_ELIMINATED winner must be the active seat');
        break;
      }
      case 'LONE_KING_TIMEOUT':
        if (loneKingRule(rules)?.mode !== 'COUNTDOWN')
          issues.push('LONE_KING_TIMEOUT requires the COUNTDOWN lone-king rule');
        if (state.loneKing?.deadline[loser] !== t.turnNumber)
          issues.push('LONE_KING_TIMEOUT requires the loser deadline = this turn');
        if (t.activeSeat !== loser) issues.push('LONE_KING_TIMEOUT loser must be the active seat');
        requireBothKings('LONE_KING_TIMEOUT');
        requireNoBase('LONE_KING_TIMEOUT');
        requireActionPhase('LONE_KING_TIMEOUT');
        if (t.actionPoints !== 0) issues.push('LONE_KING_TIMEOUT requires actionPoints = 0');
        break;
      case 'AFK':
        requireBothKings('AFK');
        requireNoBase('AFK');
        requireActionPhase('AFK');
        if (t.activeSeat !== loser) issues.push('AFK loser must be the seat whose turn timed out');
        // Phase 1C (1B.1 P2): an AFK turn had no successful player action and ended with AP 0.
        if (t.hadPlayerActionThisTurn)
          issues.push('AFK result cannot follow a player action this turn');
        if (t.actionPoints !== 0) issues.push('AFK result requires actionPoints = 0 (turn ended)');
        break;
      default:
        break;
    }
  } else if (kind === 'DRAW' && r.kind === 'DRAW') {
    if (!DRAW_REASONS.includes(r.reason)) {
      issues.push('result reason is not a valid draw reason');
      return issues;
    }
    requireBothKings(r.reason);
    requireNoBase(r.reason);
    requireActionPhase(r.reason);
    // Phase 1C (1B.1 P2): draws are decided at TURN_END, after AP was set to 0.
    if (t.actionPoints !== 0) issues.push(`${r.reason} requires actionPoints = 0 (turn ended)`);
    const npLimit = rules.draw.noProgressTurnLimit;
    if (r.reason === 'DRAW_NO_PROGRESS' && state.noProgressTurnCount !== npLimit) {
      issues.push(`DRAW_NO_PROGRESS requires noProgressTurnCount = ${npLimit}`);
    }
    if (r.reason === 'DRAW_TURN_LIMIT') {
      if (t.turnNumber !== rules.draw.totalTurnLimit) {
        issues.push(`DRAW_TURN_LIMIT requires turnNumber = ${rules.draw.totalTurnLimit}`);
      }
      if (state.noProgressTurnCount >= npLimit) {
        issues.push('DRAW_TURN_LIMIT cannot hold when the no-progress draw applies');
      }
    }
  } else {
    issues.push('result kind must be WIN or DRAW');
  }
  return issues;
}

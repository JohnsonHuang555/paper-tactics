import { isInsideBoard, isSamePosition, isWellFormedPosition } from '../board/coordinates';
import { getTurnActionPointLimit, getUnitShieldLimit, validateArmyLimits } from '../config/limits';
import { validateCardConservation } from '../cards/deck-manager';
import type { Ruleset } from '../config/ruleset';
import { isValidRngState } from '../random/prng';
import type { GamePhase, GameState, TurnPhase } from '../domain/game-state';
import { positionKey } from '../domain/position';
import { SEATS, UNIT_TYPES, otherSeat, type Seat } from '../domain/unit';

const GAME_PHASES: readonly GamePhase[] = ['DEPLOYMENT', 'REVEAL', 'BATTLE', 'FINISHED'];
const TURN_PHASES: readonly TurnPhase[] = ['TURN_START', 'ACTION', 'DISCARD', 'TURN_END'];
const WIN_REASONS: readonly string[] = ['KING_KILLED', 'BASE_CAPTURED', 'SURRENDER', 'AFK'];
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

  issues.push(...validateResult(state));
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
    if (t.phase === 'DISCARD' && !t.hadPlayerActionThisTurn) {
      issues.push('DISCARD phase requires a player action (END_TURN) this turn');
    }
  }
  const limit = rules.turn.handLimit;
  const maxActive = limit + Math.max(rules.turn.drawPerTurn, rules.turn.firstTurnDraw);
  const afkLimit = rules.afk.consecutiveAfkTimeoutLimit;
  const r = state.result;
  const players: unknown = state.players;
  if (!Array.isArray(players) || players.length !== 2) {
    issues.push('players must hold exactly two seats');
    return issues;
  }
  for (const seat of SEATS) {
    const p = state.players[seat];
    issues.push(...validateCardConservation(p, rules, seat));
    if (!isValidRngState(p.rngState)) issues.push(`seat ${seat} rngState must be a uint32`);
    const afkLoser =
      r !== null && r.kind === 'WIN' && r.reason === 'AFK' && otherSeat(r.winner) === seat;
    const maxAfk = afkLoser ? afkLimit : afkLimit - 1;
    if (!isNonNegSafeInt(p.consecutiveAfkTimeouts) || p.consecutiveAfkTimeouts > maxAfk) {
      issues.push(`seat ${seat} consecutiveAfkTimeouts out of range 0..${maxAfk}`);
    }
    if (afkLoser && p.consecutiveAfkTimeouts !== afkLimit) {
      issues.push(`AFK result requires seat ${seat} to have ${afkLimit} consecutive AFK timeouts`);
    }
    if (!inBattle) continue;
    const hand = p.hand.length;
    if (seat !== t.activeSeat) {
      if (hand > limit) issues.push(`inactive seat ${seat} holds ${hand} cards (limit ${limit})`);
    } else if (t.phase === 'DISCARD') {
      if (hand <= limit || hand > maxActive) {
        issues.push(
          `DISCARD phase requires ${limit + 1}..${maxActive} cards in hand (has ${hand})`,
        );
      }
    } else if (hand > maxActive) {
      issues.push(`active seat ${seat} holds ${hand} cards (max ${maxActive} during ACTION)`);
    }
  }
  const np = state.noProgressTurnCount;
  const npLimit = rules.draw.noProgressTurnLimit;
  if (!isNonNegSafeInt(np)) issues.push('noProgressTurnCount must be a non-negative integer');
  else if (np > npLimit || (state.phase !== 'FINISHED' && np >= npLimit)) {
    issues.push(`noProgressTurnCount ${np} out of range`);
  }
  if (r !== null && r.kind === 'DRAW') {
    if (r.reason === 'DRAW_NO_PROGRESS' && np !== npLimit) {
      issues.push(`DRAW_NO_PROGRESS requires noProgressTurnCount = ${npLimit}`);
    }
    if (r.reason === 'DRAW_TURN_LIMIT') {
      if (t.turnNumber !== rules.draw.totalTurnLimit) {
        issues.push(`DRAW_TURN_LIMIT requires turnNumber = ${rules.draw.totalTurnLimit}`);
      }
      if (np >= npLimit)
        issues.push('DRAW_TURN_LIMIT cannot hold when the no-progress draw applies');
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

/** Phase ↔ result consistency (win reasons; counter semantics live in validateTurnAndCards). */
function validateResult(state: GameState): string[] {
  const issues: string[] = [];
  const r = state.result;
  const finished = state.phase === 'FINISHED';
  if (r === null) {
    if (finished) issues.push('a FINISHED game must have a result');
    for (const seat of SEATS) {
      if (standsOnEnemyBase(state, seat)) {
        issues.push(`seat ${seat} stands on the enemy base in an unfinished game`);
      }
    }
    return issues;
  }
  if (!finished) issues.push('only a FINISHED game may have a result');
  if (standsOnEnemyBase(state, 0) && standsOnEnemyBase(state, 1)) {
    issues.push('both seats stand on the enemy base');
  }
  const kind: unknown = (r as { kind: unknown }).kind;
  if (kind === 'WIN' && r.kind === 'WIN') {
    if (!WIN_REASONS.includes(r.reason)) issues.push('result reason is not a valid win reason');
    if (!isSeat(r.winner)) {
      issues.push('result winner must be 0 or 1');
      return issues;
    }
    const loser = otherSeat(r.winner);
    const loserKing = state.units.some((u) => u.owner === loser && u.type === 'KING');
    const winnerKing = state.units.some((u) => u.owner === r.winner && u.type === 'KING');
    if (r.reason === 'KING_KILLED') {
      if (loserKing) issues.push('KING_KILLED but the loser king is alive');
      if (!winnerKing) issues.push('KING_KILLED but the winner has no king');
    } else if (r.reason === 'BASE_CAPTURED') {
      if (!standsOnEnemyBase(state, r.winner)) {
        issues.push('BASE_CAPTURED but no winner unit stands on the enemy base');
      }
      if (!loserKing || !winnerKing) issues.push('BASE_CAPTURED requires both kings alive');
    }
    // SURRENDER: any time in BATTLE; AFK: loser counter checked in validateTurnAndCards.
  } else if (kind === 'DRAW' && r.kind === 'DRAW') {
    if (!DRAW_REASONS.includes(r.reason)) issues.push('result reason is not a valid draw reason');
    // Counter / turn-number semantics are checked in validateTurnAndCards.
  } else {
    issues.push('result kind must be WIN or DRAW');
  }
  return issues;
}

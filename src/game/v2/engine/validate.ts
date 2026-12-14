import { STATUS_RULES_V2 } from './status';
import { isInsideBoard, isWellFormedPosition } from '../../board/coordinates';
import { isLoneKing } from '../../engine/lone-king';
import { SEATS, UNIT_TYPES } from '../../domain/unit';
import { isCardIdV2 } from '../config/card-ids';
import type { RulesetV2 } from '../config/ruleset-v2';
import type { CardInstanceV2, GameStateV2 } from '../domain/state';

/**
 * Validation layers (V2-B.1 F05):
 * A. Battle creation — `validateBattleSetupV2` (apply.ts) + this function on the new state.
 * B. Persistent invariants after EVERY committed transaction — this function, plus
 *    `cardConservationIssues` comparing the card instances before / after.
 * C. External snapshot / replay schema validation — NOT implemented in V2-B: this function
 *    assumes a structurally typed `GameStateV2` (it is not a parser for untrusted JSON).
 *
 * `deckSize` is the trusted, fixed deck capacity (DECK_SIZE_V2), never a count taken from the
 * state being checked.
 */
/** Defensive (values may come from a corrupted transaction): typed as unknown on purpose. */
const isSeat = (v: unknown): boolean => v === 0 || v === 1;
const int = (v: number, min = 0): boolean => Number.isSafeInteger(v) && v >= min;

export function validateStateV2(s: GameStateV2, rules: RulesetV2, deckSize: number): string[] {
  const issues: string[] = [];
  if (!int(s.stateVersion)) issues.push('stateVersion must be a non-negative integer');
  if (!int(s.turn.turnNumber, 1)) issues.push('turnNumber must be a positive integer');
  if (!isSeat(s.turn.activeSeat)) issues.push('activeSeat must be 0 or 1');
  if (!int(s.noProgressTurnCount))
    issues.push('noProgressTurnCount must be a non-negative integer');
  // phase / result consistency
  if (s.phase === 'BATTLE' && s.result !== null) issues.push('BATTLE state carries a result');
  if (s.phase === 'FINISHED' && s.result === null) issues.push('FINISHED state has no result');
  const choice = s.pendingChoice;
  if ((s.turn.phase === 'CARD_CHOICE') !== (choice !== null)) {
    issues.push('choice phase mismatch');
  }
  if (choice !== null) {
    if (s.phase !== 'BATTLE' || choice.seat !== s.turn.activeSeat) {
      issues.push('invalid pending choice owner or phase');
    }
    if (choice.options.length < 1 || choice.options.length > 3 || choice.selectable.length < 1) {
      issues.push('invalid pending choice options');
    }
    if (
      new Set(choice.selectable).size !== choice.selectable.length ||
      choice.selectable.some((id) => !choice.options.some((c) => c.id === id))
    ) {
      issues.push('invalid selectable ids');
    }
    if (
      !s.players[choice.seat].discardPile.some(
        (c) => c.id === choice.sourceCardId && c.definitionId === 'SCOUT',
      )
    ) {
      issues.push('missing SCOUT source');
    }
  }
  // cards
  const ids = new Set<string>();
  // V2-C.2: the largest shield any card grants (STRONGHOLD 3)
  const maxShieldValue = Math.max(
    rules.cardValues.fortifyShield,
    rules.cardValues.protectKingShield,
    rules.cardValues.ironWallShield,
    rules.cardValues.strongholdShield,
  );
  for (const seat of SEATS) {
    const p = s.players[seat];
    const all = [
      ...p.deck,
      ...p.hand,
      ...p.discardPile,
      ...(choice?.seat === seat ? choice.options : []),
    ];
    if (all.length !== deckSize) {
      issues.push(`seat ${seat} holds ${String(all.length)} cards, expected ${String(deckSize)}`);
    }
    for (const c of all) {
      if (ids.has(c.id)) issues.push(`duplicate card id ${c.id}`);
      ids.add(c.id);
      if (!c.id.startsWith(`s${String(seat)}-`))
        issues.push(`card ${c.id} is not seat ${String(seat)}'s`);
      if (!isCardIdV2(c.definitionId)) issues.push(`card ${c.id} has unknown kind`);
    }
    if (p.hand.length > rules.hand.limit) issues.push(`seat ${String(seat)} hand over the limit`);
    // AP: integers, maxAP = min(ownTurnNumber, cap), current within [0, max (+ LAST_STAND)]
    if (!int(p.ownTurnNumber) || !int(p.maxAP) || !int(p.currentAP)) {
      issues.push(`seat ${String(seat)} AP / ownTurnNumber must be non-negative integers`);
    } else {
      if (p.maxAP !== Math.min(p.ownTurnNumber, rules.ap.cap))
        issues.push(`seat ${String(seat)} maxAP mismatch`);
      const cap = p.maxAP + (p.lastStandUsedThisTurn ? rules.ap.lastStandBonus : 0);
      if (p.currentAP > cap) issues.push(`seat ${String(seat)} currentAP out of bounds`);
    }
    if (!int(p.consecutiveAfkTimeouts))
      issues.push(`seat ${String(seat)} AFK count must be an integer`);
  }
  // units
  const unitIds = new Set<string>();
  const cells = new Set<string>();
  for (const u of s.units) {
    if (unitIds.has(u.id)) issues.push(`duplicate unit ${u.id}`);
    unitIds.add(u.id);
    if (!isSeat(u.owner) || !(UNIT_TYPES as readonly unknown[]).includes(u.type)) {
      issues.push(`unit ${u.id} has an invalid owner / type`);
      continue;
    }
    if (!isWellFormedPosition(u.position) || !isInsideBoard(u.position, rules.board)) {
      issues.push(`unit ${u.id} is off the board`);
    } else {
      const cell = `${String(u.position.x)},${String(u.position.y)}`;
      if (cells.has(cell)) issues.push(`two units on ${cell}`);
      cells.add(cell);
    }
    const maxHp = rules.units[u.type].hp;
    if (
      u.maxHp !== maxHp ||
      !int(u.hp, 1) ||
      u.hp > maxHp ||
      !int(u.shield) ||
      u.shield > maxShieldValue
    ) {
      issues.push(`unit ${u.id} hp/shield`);
    }
  }
  // kings (V2-C.1 F09): exactly one per seat during BATTLE; a finished game keeps both kings
  // unless it ended by KING_KILLED (then exactly the loser's king is gone)
  const kings = SEATS.map((seat) => s.units.filter((u) => u.owner === seat && u.type === 'KING'));
  const r = s.result;
  for (const seat of SEATS) {
    const n = kings[seat]?.length ?? 0;
    const killedSeat = r?.kind === 'WIN' && r.reason === 'KING_KILLED' && r.winner !== seat;
    const expected = killedSeat ? 0 : 1;
    if (n !== expected) {
      issues.push(
        `seat ${String(seat)} has ${String(n)} kings, expected ${String(expected)}` +
          (s.phase === 'BATTLE'
            ? ' during BATTLE'
            : ` after ${r?.kind === 'WIN' ? r.reason : 'the end'}`),
      );
    }
  }
  // terminal board consistency (F09): BASE_CAPTURED ⇒ a winner's unit stands on the loser's base
  if (r?.kind === 'WIN' && r.reason === 'BASE_CAPTURED') {
    const base = s.bases[r.winner === 0 ? 1 : 0];
    if (
      !s.units.some(
        (u) => u.owner === r.winner && u.position.x === base.x && u.position.y === base.y,
      )
    ) {
      issues.push('BASE_CAPTURED without a winner unit on the enemy base');
    }
  }
  // statuses (V2-C.2): a living holder of the recorded seat, VALOR only on the active seat and
  // granted this turn (it never outlives the turn), no duplicate (non-stacking)
  const statusList: unknown = s.statuses;
  if (!Array.isArray(statusList)) {
    issues.push('statuses must be an array');
  } else {
    const seen = new Set<string>();
    for (const st of s.statuses) {
      const kind: string = st.kind;
      if (!Object.hasOwn(STATUS_RULES_V2, kind)) {
        issues.push(`unknown status kind ${kind}`);
        continue;
      }
      if (!SEATS.includes(st.seat)) issues.push('invalid status seat');
      if (st.kind === 'FOG') {
        if (Object.hasOwn(st, 'unitId')) issues.push('FOG must be held by a seat');
      } else {
        const holder = s.units.find((u) => u.id === st.unitId);
        if (holder === undefined) issues.push(`${st.kind} on missing unit ${st.unitId}`);
        else if (holder.owner !== st.seat) issues.push(`${st.kind} seat does not own ${st.unitId}`);
        else if (st.kind === 'FROST' && holder.type === 'KING') issues.push('FROST on king');
      }
      if (st.kind === 'VALOR') {
        if (st.seat !== s.turn.activeSeat) issues.push(`VALOR on ${st.unitId} outside its turn`);
        if (st.grantedOnTurn !== s.turn.turnNumber) issues.push(`VALOR on ${st.unitId} is stale`);
      } else if (
        st.grantedOnTurn < 1 ||
        st.grantedOnTurn !== s.turn.turnNumber - (st.seat === s.turn.activeSeat ? 1 : 0)
      )
        issues.push(`stale ${st.kind}`);
      const key = st.kind === 'FOG' ? `FOG:${st.seat}` : `${st.kind}:${st.unitId}`;
      if (seen.has(key)) issues.push(`duplicate ${key}`);
      seen.add(key);
    }
  }
  // lone king
  if (s.phase === 'BATTLE') {
    for (const seat of SEATS) {
      const deadline = s.loneKing.deadline[seat];
      if (s.loneKing.exempt[seat] && deadline !== null)
        issues.push(`exempt seat ${String(seat)} has a deadline`);
      if (deadline !== null && (!int(deadline, 1) || !isLoneKing(s.units, seat))) {
        issues.push(`seat ${String(seat)} lone-king deadline without a lone king`);
      }
      if (deadline === null && !s.loneKing.exempt[seat] && isLoneKing(s.units, seat)) {
        issues.push(`seat ${String(seat)} is a lone king without a countdown`);
      }
    }
  }
  return issues;
}

/** Card instances (id → kind) of both seats must be identical before / after a transaction. */
export function cardConservationIssues(before: GameStateV2, after: GameStateV2): string[] {
  const key = (s: GameStateV2) =>
    SEATS.map((seat) => {
      const p = s.players[seat];
      return [
        ...p.deck,
        ...p.hand,
        ...p.discardPile,
        ...(s.pendingChoice?.seat === seat ? s.pendingChoice.options : []),
      ]
        .map((c: CardInstanceV2) => `${c.id}:${c.definitionId}`)
        .sort()
        .join(',');
    });
  const [b0, b1] = key(before);
  const [a0, a1] = key(after);
  const out: string[] = [];
  if (b0 !== a0) out.push('seat 0 card instances changed during the transaction');
  if (b1 !== a1) out.push('seat 1 card instances changed during the transaction');
  return out;
}

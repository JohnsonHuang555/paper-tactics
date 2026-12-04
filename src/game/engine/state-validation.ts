import { isInsideBoard, isSamePosition, isWellFormedPosition } from '../board/coordinates';
import type { Ruleset } from '../config/ruleset';
import type { GameState } from '../domain/game-state';
import { positionKey } from '../domain/position';
import { SEATS, UNIT_TYPES, otherSeat } from '../domain/unit';

const isNonNegInt = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/**
 * Structural invariants of a GameState. Returns human-readable issues; an
 * empty array means valid. `applyAction` refuses to act on an invalid state.
 */
export function validateGameState(state: GameState, rules: Ruleset): string[] {
  const issues: string[] = [];
  if (state.rulesetVersion !== rules.version) issues.push('rulesetVersion does not match ruleset');
  if (typeof state.matchId !== 'string' || state.matchId.length === 0)
    issues.push('matchId is empty');
  if (!isNonNegInt(state.stateVersion)) issues.push('stateVersion must be a non-negative integer');
  const t = state.turn;
  if (!Number.isInteger(t.turnNumber) || t.turnNumber < 1) issues.push('turnNumber must be >= 1');
  if (!SEATS.includes(t.activeSeat)) issues.push('activeSeat must be 0 or 1');
  if (!isNonNegInt(t.actionPoints) || t.actionPoints > rules.turn.actionPoints) {
    issues.push('actionPoints out of range');
  }

  const ids = new Set<string>();
  const cells = new Set<string>();
  for (const u of state.units) {
    if (typeof u.id !== 'string' || u.id.length === 0) issues.push('unit id is empty');
    if (ids.has(u.id)) issues.push(`duplicate unit id ${u.id}`);
    ids.add(u.id);
    if (!SEATS.includes(u.owner)) issues.push(`unit ${u.id} has invalid owner`);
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
    if (!Number.isInteger(u.hp) || u.hp < 1 || u.hp > u.maxHp)
      issues.push(`unit ${u.id} hp out of range`);
    if (!isNonNegInt(u.shield)) issues.push(`unit ${u.id} shield must be a non-negative integer`);
  }

  for (const seat of SEATS) {
    const base = state.bases[seat];
    if (!isWellFormedPosition(base) || !isInsideBoard(base, rules.board)) {
      issues.push(`base of seat ${seat} is invalid`);
    } else if (base.y !== rules.deployment.kingRow[seat]) {
      issues.push(`base of seat ${seat} is not on its king row`);
    }
    const kings = state.units.filter((u) => u.owner === seat && u.type === 'KING').length;
    if (kings > 1) issues.push(`seat ${seat} has more than one king`);
    if (state.result === null && kings !== 1)
      issues.push(`seat ${seat} has no king in an unfinished game`);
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

  if ((state.result === null) !== (state.phase !== 'FINISHED')) {
    issues.push('result must be set exactly when phase is FINISHED');
  }
  if (state.result === null) {
    for (const u of state.units) {
      const enemyBase = state.bases[otherSeat(u.owner)];
      if (isWellFormedPosition(enemyBase) && isSamePosition(u.position, enemyBase)) {
        issues.push(`unit ${u.id} stands on the enemy base in an unfinished game`);
      }
    }
  }
  return issues;
}

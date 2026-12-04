import { isSamePosition } from '../board/coordinates';
import type { Ruleset } from '../config/ruleset';
import type { MatchState, SeatDeployment } from '../domain/match';
import { SEATS, type Seat } from '../domain/unit';
import { validateCompleteDeployment, validatePartialDeployment } from '../deployment/army';
import { validateGameState } from '../engine/state-validation';
import { ENGINE_RANDOM_VERSION, deriveFirstSeat, isValidRngState } from '../random/prng';
import { deploymentUnitId } from './deployment-actions';

/**
 * MatchState snapshot invariants (Phase 1C). Never throws for structurally
 * malformed input; returns human-readable issues (empty = valid).
 *
 *   all     : matchId, ruleset / random version, uint32 seed, phase-owned version
 *   DEPLOYMENT: each seat a valid PARTIAL deployment (budget, counts, rows,
 *             king row, overlap, king slot reserved), locked ⇒ COMPLETE,
 *             counters / revisions non-negative integers, ids of the seat's
 *             own id stream; no bases, first seat, decks or result exist (by type)
 *   REVEAL  : both formations complete, bases = kings' cells, first seat =
 *             the seed's first-seat draw, revealVersion = stateVersion
 *   BATTLE / FINISHED: the full Phase 1B validator (incl. the result matrix),
 *             kind = battle.phase, same match id / versions, first seat =
 *             seed's draw, revealVersion < battle.stateVersion
 */
const isNonNegInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

export function validateMatchState(state: MatchState, rules: Ruleset): string[] {
  const issues: string[] = [];
  const raw: unknown = state;
  if (raw === null || typeof raw !== 'object') return ['match state must be an object'];
  if (typeof state.matchId !== 'string' || state.matchId.length === 0) {
    issues.push('matchId must be a non-empty string');
  }
  if (state.rulesetVersion !== rules.version) issues.push('rulesetVersion does not match ruleset');
  if (state.engineRandomVersion !== ENGINE_RANDOM_VERSION) {
    issues.push(`engineRandomVersion must be ${ENGINE_RANDOM_VERSION}`);
  }
  if (!isValidRngState(state.seed)) {
    issues.push('seed must be a uint32');
    return issues;
  }
  switch (state.kind) {
    case 'DEPLOYMENT': {
      if (!isNonNegInt(state.stateVersion))
        issues.push('stateVersion must be a non-negative integer');
      const ds: unknown = state.deployments;
      if (!Array.isArray(ds) || ds.length !== 2)
        return [...issues, 'deployments must hold two seats'];
      const allIds = new Set<string>();
      for (const seat of SEATS) {
        const d: unknown = state.deployments[seat];
        if (d === null || typeof d !== 'object') {
          issues.push(`deployment of seat ${seat} is missing`);
          continue;
        }
        issues.push(
          ...validateSeatDeployment(state.seed, rules, seat, d as SeatDeployment, allIds),
        );
      }
      const d0: unknown = state.deployments[0];
      const d1: unknown = state.deployments[1];
      const isLocked = (d: unknown) =>
        d !== null && typeof d === 'object' && (d as { locked?: unknown }).locked === true;
      if (isLocked(d0) && isLocked(d1)) {
        issues.push('both seats locked: the match must already be in REVEAL');
      }
      return issues;
    }
    case 'REVEAL': {
      if (!isNonNegInt(state.stateVersion))
        issues.push('stateVersion must be a non-negative integer');
      if (state.revealVersion !== state.stateVersion) {
        issues.push('REVEAL must be stored at its reveal version (no action is allowed in REVEAL)');
      }
      const units: unknown = state.units;
      if (!Array.isArray(units)) return [...issues, 'units must be an array'];
      for (const seat of SEATS) {
        const own = state.units.filter((u) => u.owner === seat);
        issues.push(...validateCompleteDeployment(own, rules, seat));
        const king = own.find((u) => u.type === 'KING');
        const base = state.bases[seat];
        if (king !== undefined && !isSamePosition(king.position, base)) {
          issues.push(`seat ${seat} base must be its king's revealed cell`);
        }
      }
      if (new Set(state.units.map((u) => u.id)).size !== state.units.length) {
        issues.push('unit ids must be unique');
      }
      if (state.firstSeat !== deriveFirstSeat(state.seed)) {
        issues.push('firstSeat must be the seed-derived first seat');
      }
      return issues;
    }
    case 'BATTLE':
    case 'FINISHED': {
      const b = state.battle as unknown;
      if (b === null || typeof b !== 'object') return [...issues, 'battle state is missing'];
      issues.push(...validateGameState(state.battle, rules));
      if (state.battle.phase !== state.kind) issues.push('match kind must equal the battle phase');
      if (state.battle.matchId !== state.matchId)
        issues.push('battle matchId differs from the match');
      if (state.battle.engineRandomVersion !== state.engineRandomVersion) {
        issues.push('battle random version differs from the match');
      }
      if (state.battle.firstSeat !== deriveFirstSeat(state.seed)) {
        issues.push('battle firstSeat must be the seed-derived first seat');
      }
      if (!isNonNegInt(state.revealVersion) || state.revealVersion >= state.battle.stateVersion) {
        issues.push(
          'revealVersion must be below the battle version (the battle starts after REVEAL)',
        );
      }
      return issues;
    }
    default:
      return [...issues, 'unknown match kind'];
  }
}

function validateSeatDeployment(
  seed: number,
  rules: Ruleset,
  seat: Seat,
  d: SeatDeployment,
  allIds: Set<string>,
): string[] {
  const issues: string[] = [];
  const unitsRaw: unknown = d.units;
  if (!Array.isArray(unitsRaw)) return [`seat ${seat} units must be an array`];
  if (typeof d.locked !== 'boolean') issues.push(`seat ${seat} locked must be boolean`);
  if (!isNonNegInt(d.revision)) issues.push(`seat ${seat} revision must be a non-negative integer`);
  if (!isNonNegInt(d.unitIdCounter) || d.unitIdCounter > 0x1_0000_0000) {
    issues.push(`seat ${seat} unitIdCounter out of range`);
  } else if (d.units.length > d.unitIdCounter) {
    issues.push(`seat ${seat} has more units than ids ever issued`);
  }
  const entries: readonly unknown[] = d.units;
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    if (!Object.hasOwn(entries, i) || e === null || typeof e !== 'object') {
      return [...issues, `seat ${seat} has a malformed unit entry`];
    }
  }
  issues.push(
    ...(d.locked
      ? validateCompleteDeployment(d.units, rules, seat)
      : validatePartialDeployment(d.units, rules, seat)),
  );
  // Ids must come from this seat's own id stream (cheap format check + no
  // cross-seat duplicates). The exact counter value is checked for small counters.
  const prefix = `u${seat}-`;
  for (const u of d.units) {
    const id: unknown = u.id;
    if (typeof id !== 'string' || !/^u[01]-[0-9a-f]{8}$/.test(id) || !id.startsWith(prefix)) {
      issues.push(`seat ${seat} unit ${String(id)} is not an engine-issued id`);
    }
    if (allIds.has(u.id)) issues.push(`unit id ${u.id} is used twice`);
    allIds.add(u.id);
  }
  if (isNonNegInt(d.unitIdCounter) && d.unitIdCounter <= 4096) {
    const issued = new Set<string>();
    for (let c = 0; c < d.unitIdCounter; c += 1) issued.add(deploymentUnitId(seed, seat, c));
    for (const u of d.units) {
      if (!issued.has(u.id))
        issues.push(`seat ${seat} unit ${u.id} was never issued by its id stream`);
    }
  }
  return issues;
}

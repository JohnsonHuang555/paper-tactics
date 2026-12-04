import { isInsideBoard, isSamePosition, isWellFormedPosition } from '../board/coordinates';
import type { Ruleset } from '../config/ruleset';
import type { MatchState, SeatDeployment } from '../domain/match';
import { positionKey, type Position } from '../domain/position';
import { SEATS, UNIT_TYPES, type Seat, type Unit } from '../domain/unit';
import { validateCompleteDeployment, validatePartialDeployment } from '../deployment/army';
import { backRowY } from '../deployment/geometry';
import { validateGameState } from '../engine/state-validation';
import { ENGINE_RANDOM_VERSION, deriveFirstSeat, isValidRngState } from '../random/prng';
import { deploymentUnitId } from './deployment-actions';
import { validateMatchStateStructure } from './match-structure';

/**
 * MatchState snapshot validation (Phase 1C, hardened in 1C.1 F02 / F03).
 *
 * Runtime contract: accepts ANY JSON-compatible value (`unknown`) and never
 * throws for it (see `validateMatchStateStructure` for the supported input
 * range). Two layers, in order:
 *   1. STRUCTURE (`validateMatchStateStructure`): shape and primitive types;
 *      on failure the structure issues are returned and nothing else runs.
 *   2. DOMAIN invariants on the now well-typed value:
 *   all       : matchId, ruleset / random version, uint32 seed, phase-owned version
 *   DEPLOYMENT: each seat a valid PARTIAL deployment (budget, counts, rows,
 *               king row, overlap, king slot reserved), locked ⇒ COMPLETE,
 *               ids of the seat's own id stream, unique; revision of each
 *               seat ≤ stateVersion and r0 + r1 = stateVersion (every
 *               successful DEPLOYMENT action is exactly one own edit); the
 *               next ids the counter will issue collide with no existing id;
 *               not both locked
 *   REVEAL    : the WHOLE unit set first (owner ∈ {0,1}, type, engine id,
 *               on-board cell, full HP = ruleset, shield 0, no overlap, unique
 *               ids), then each seat's complete formation; all units = seat 0
 *               + seat 1; bases = two cells, each on its seat's king row and
 *               equal to that king's revealed cell; first seat = seed draw;
 *               revealVersion = stateVersion
 *   BATTLE / FINISHED: the full Phase 1B validator (incl. bases on their king
 *               rows and the result matrix), kind = battle.phase, same match
 *               id / versions, first seat = seed's draw, revealVersion <
 *               battle.stateVersion
 * A snapshot cannot prove history (e.g. that a base was the king's cell at
 * reveal): that is a TRANSITION invariant (bases never change) plus a REPLAY
 * invariant (the replayed reveal sets them), see REPLAY_SPEC.md.
 */
const isNonNegInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const UNIT_ID = /^u[01]-[0-9a-f]{8}$/;
const MAX_UNIT_IDS = 0x1_0000_0000;

export function validateMatchState(input: unknown, rules: Ruleset): string[] {
  const structure = validateMatchStateStructure(input);
  if (structure.length > 0) return structure;
  const state = input as MatchState; // shape proven by the structure layer
  const issues: string[] = [];
  if (state.matchId.length === 0) issues.push('matchId must be a non-empty string');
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
      if (!isNonNegInt(state.stateVersion)) {
        issues.push('stateVersion must be a non-negative integer');
      }
      const allIds = new Set<string>();
      for (const seat of SEATS) {
        issues.push(
          ...validateSeatDeployment(state.seed, rules, seat, state.deployments[seat], allIds),
        );
      }
      const [d0, d1] = state.deployments;
      if (d0.locked && d1.locked) {
        issues.push('both seats locked: the match must already be in REVEAL');
      }
      if (isNonNegInt(state.stateVersion) && isNonNegInt(d0.revision) && isNonNegInt(d1.revision)) {
        if (d0.revision > state.stateVersion || d1.revision > state.stateVersion) {
          issues.push('a seat revision cannot exceed the match stateVersion');
        }
        if (d0.revision + d1.revision !== state.stateVersion) {
          issues.push('seat revisions must add up to the DEPLOYMENT stateVersion');
        }
      }
      return issues;
    }
    case 'REVEAL': {
      if (!isNonNegInt(state.stateVersion)) {
        issues.push('stateVersion must be a non-negative integer');
      }
      if (state.revealVersion !== state.stateVersion) {
        issues.push('REVEAL must be stored at its reveal version (no action is allowed in REVEAL)');
      }
      issues.push(...validateRevealedArmies(state.units, state.bases, rules));
      if (state.firstSeat !== deriveFirstSeat(state.seed)) {
        issues.push('firstSeat must be the seed-derived first seat');
      }
      return issues;
    }
    case 'BATTLE':
    case 'FINISHED': {
      issues.push(...validateGameState(state.battle, rules));
      if (state.battle.phase !== state.kind) issues.push('match kind must equal the battle phase');
      if (state.battle.matchId !== state.matchId) {
        issues.push('battle matchId differs from the match');
      }
      if (state.battle.rulesetVersion !== state.rulesetVersion) {
        issues.push('battle ruleset version differs from the match');
      }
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
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

/**
 * F02: the revealed board. The WHOLE set is checked before grouping by seat,
 * so a unit with an illegal owner can never fall outside both groups.
 */
function validateRevealedArmies(
  units: readonly Unit[],
  bases: readonly [Position, Position],
  rules: Ruleset,
): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  const cells = new Set<string>();
  for (const u of units) {
    const owner: unknown = u.owner;
    if (owner !== 0 && owner !== 1) {
      issues.push(`unit ${u.id} has an invalid owner`);
      continue;
    }
    if (!UNIT_TYPES.includes(u.type)) {
      issues.push(`unit ${u.id} has an invalid type`);
      continue;
    }
    if (!UNIT_ID.test(u.id) || !u.id.startsWith(`u${u.owner}-`)) {
      issues.push(`unit ${u.id} is not an engine-issued id of seat ${u.owner}`);
    }
    if (ids.has(u.id)) issues.push(`unit id ${u.id} is used twice`);
    ids.add(u.id);
    if (!isWellFormedPosition(u.position) || !isInsideBoard(u.position, rules.board)) {
      issues.push(`unit ${u.id} is off the board`);
    } else {
      const k = positionKey(u.position);
      if (cells.has(k)) issues.push(`units overlap at ${k}`);
      cells.add(k);
    }
    const hp = rules.units[u.type].hp;
    if (u.hp !== hp || u.maxHp !== hp) issues.push(`unit ${u.id} must be at full ruleset HP`);
    if (u.shield !== 0) issues.push(`unit ${u.id} must have no shield`);
  }
  if (issues.length > 0) return issues;
  // Every unit has a legal owner: all units = seat 0 + seat 1.
  for (const seat of SEATS) {
    const own = units.filter((u) => u.owner === seat);
    issues.push(...validateCompleteDeployment(own, rules, seat));
    const base = bases[seat];
    if (!isWellFormedPosition(base) || base.y !== backRowY(rules, seat)) {
      issues.push(`seat ${seat} base must be a cell on its king row`);
    }
    const king = own.find((u) => u.type === 'KING');
    if (king === undefined || !isSamePosition(king.position, base)) {
      issues.push(`seat ${seat} base must be its king's revealed cell`);
    }
  }
  return issues;
}

function validateSeatDeployment(
  seed: number,
  rules: Ruleset,
  seat: Seat,
  d: SeatDeployment,
  allIds: Set<string>,
): string[] {
  const issues: string[] = [];
  if (!isNonNegInt(d.revision)) issues.push(`seat ${seat} revision must be a non-negative integer`);
  if (!isNonNegInt(d.unitIdCounter) || d.unitIdCounter > MAX_UNIT_IDS) {
    issues.push(`seat ${seat} unitIdCounter out of range`);
  } else if (d.units.length > d.unitIdCounter) {
    issues.push(`seat ${seat} has more units than ids ever issued`);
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
    if (!UNIT_ID.test(u.id) || !u.id.startsWith(prefix)) {
      issues.push(`seat ${seat} unit ${u.id} is not an engine-issued id`);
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
  } else if (isNonNegInt(d.unitIdCounter) && d.unitIdCounter <= MAX_UNIT_IDS) {
    // Large counters: the ids the next allocation can issue (≤ one full army:
    // preset / auto-complete / timeout) must not collide with an existing id.
    const own = new Set(d.units.map((u) => u.id));
    const end = Math.min(MAX_UNIT_IDS, d.unitIdCounter + rules.army.maxUnits);
    for (let c = d.unitIdCounter; c < end; c += 1) {
      if (own.has(deploymentUnitId(seed, seat, c))) {
        issues.push(`seat ${seat} counter would re-issue an existing unit id`);
        break;
      }
    }
  }
  return issues;
}

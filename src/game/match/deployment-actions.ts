import { validateArmyLimits } from '../config/limits';
import type { Ruleset } from '../config/ruleset';
import type { DeploymentAction } from '../domain/action';
import { gameError, type GameError } from '../domain/error';
import type { DeploymentMatchState, SeatDeployment } from '../domain/match';
import type { DeploymentEvent } from '../domain/match-event';
import { isSamePosition } from '../board/coordinates';
import type { Position } from '../domain/position';
import type { Seat, Unit, UnitType } from '../domain/unit';
import { validateCompleteDeployment, validatePartialDeployment } from '../deployment/army';
import { autoCompletePlacements, type Placement } from '../deployment/auto-complete';
import { backRowY, isDeploymentCell } from '../deployment/geometry';
import { presetPlacements, presetIssues } from '../deployment/presets';
import { deploymentUnitIdValue, isValidRngState } from '../random/prng';

/**
 * Deployment edits of ONE seat (DEPLOYMENT phase, not locked). Each edit is
 * atomic: the new formation is built and validated as a whole; on any error
 * nothing changes (no id consumed, no revision, no version). Edits never read
 * or touch the other seat. Never cost AP and never count as battle actions.
 */
export type DeploymentResolution =
  | {
      readonly ok: true;
      readonly deployment: SeatDeployment;
      readonly events: readonly DeploymentEvent[];
      /** LOCK_DEPLOYMENT only. */
      readonly locked: boolean;
    }
  | { readonly ok: false; readonly error: GameError };

const fail = (code: GameError['code'], message: string): DeploymentResolution => ({
  ok: false,
  error: gameError(code, message),
});

/** Deterministic, opaque unit id for (seed, seat, counter). */
export function deploymentUnitId(seed: number, seat: Seat, counter: number): string {
  return `u${seat}-${deploymentUnitIdValue(seed, seat, counter).toString(16).padStart(8, '0')}`;
}

export function makeDeployedUnit(
  rules: Ruleset,
  seat: Seat,
  type: UnitType,
  position: Position,
  id: string,
): Unit {
  const hp = rules.units[type].hp;
  return {
    id,
    owner: seat,
    type,
    position: { x: position.x, y: position.y },
    hp,
    maxHp: hp,
    shield: 0,
  };
}

/** Create units for `placements`, consuming ids from the seat's counter. */
export function createUnits(
  rules: Ruleset,
  seed: number,
  seat: Seat,
  counter: number,
  placements: readonly Placement[],
): { readonly units: Unit[]; readonly counter: number } | GameError {
  if (!isValidRngState(counter + placements.length - 1) && placements.length > 0) {
    return gameError('UNIT_ID_EXHAUSTED', 'unit id counter exhausted');
  }
  const units = placements.map((p, i) =>
    makeDeployedUnit(rules, seat, p.type, p.position, deploymentUnitId(seed, seat, counter + i)),
  );
  return { units, counter: counter + placements.length };
}

/** Map validator issues of an edited formation to one stable error code. */
function partialError(units: readonly Unit[], rules: Ruleset, seat: Seat): GameError | null {
  if (validateArmyLimits(units, rules, seat).length > 0) {
    return gameError('ARMY_LIMIT_EXCEEDED', validateArmyLimits(units, rules, seat).join('; '));
  }
  const issues = validatePartialDeployment(units, rules, seat);
  if (issues.length === 0) return null;
  if (issues.some((i) => i.includes('king slot') || i.includes('empty cell for the king'))) {
    return gameError('KING_SLOT_RESERVED', issues.join('; '));
  }
  return gameError('INVALID_DEPLOYMENT', issues.join('; '));
}

/** Cell checks shared by PLACE / MOVE (own rows, king row, free). */
function cellError(
  rules: Ruleset,
  seat: Seat,
  units: readonly Unit[],
  type: UnitType,
  position: Position,
  ignoreUnitId: string | null,
): GameError | null {
  if (!isDeploymentCell(rules, seat, position)) {
    return gameError(
      'OUTSIDE_DEPLOYMENT_AREA',
      `(${position.x},${position.y}) is not in your deployment rows`,
    );
  }
  if (type === 'KING' && position.y !== backRowY(rules, seat)) {
    return gameError('KING_ROW_REQUIRED', 'the king must be placed on your back row');
  }
  if (units.some((u) => u.id !== ignoreUnitId && isSamePosition(u.position, position))) {
    return gameError('DESTINATION_OCCUPIED', `(${position.x},${position.y}) is occupied`);
  }
  return null;
}

// ------------------------------------------------------------------ shared eligibility
// Used by BOTH the resolver below and the agent query (Phase 1C.1), so the
// query can never disagree with the real rules. All pure; nothing is created
// or consumed (hypothetical units use a placeholder id outside the id format).

const candidateId = (seat: Seat, i = 0): string => `u${seat}-candidate-${i}`;

/** Can `n` more ids be issued from `counter`? (≤ 2^32 ids per seat) */
export function checkIdCapacity(counter: number, n: number): GameError | null {
  return n > 0 && !isValidRngState(counter + n - 1)
    ? gameError('UNIT_ID_EXHAUSTED', 'unit id counter exhausted')
    : null;
}

/** Could `seat` place a `type` on `position` now? (seat not locked is checked by the caller) */
export function checkPlacement(
  rules: Ruleset,
  seat: Seat,
  d: SeatDeployment,
  type: UnitType,
  position: Position,
): GameError | null {
  const ce = cellError(rules, seat, d.units, type, position, null);
  if (ce !== null) return ce;
  const cap = checkIdCapacity(d.unitIdCounter, 1);
  if (cap !== null) return cap;
  return partialError(
    [...d.units, makeDeployedUnit(rules, seat, type, position, candidateId(seat))],
    rules,
    seat,
  );
}

/** Could `seat` move its unit `unitId` to `position` now? Returns the unit or the error. */
export function checkMove(
  rules: Ruleset,
  seat: Seat,
  d: SeatDeployment,
  unitId: string,
  position: Position,
): Unit | GameError {
  // Unknown ids and ids of the other seat get the SAME answer (no existence leak).
  const u = d.units.find((x) => x.id === unitId);
  if (u === undefined) return gameError('UNIT_NOT_FOUND', `no own deployed unit ${unitId}`);
  const ce = cellError(rules, seat, d.units, u.type, position, null);
  if (ce !== null) return ce;
  const moved = d.units.map((x) => (x.id === u.id ? { ...x, position: { ...position } } : x));
  const pe = partialError(moved, rules, seat);
  return pe ?? u;
}

export function checkLock(rules: Ruleset, seat: Seat, d: SeatDeployment): GameError | null {
  const issues = validateCompleteDeployment(d.units, rules, seat);
  if (issues.length === 0) return null;
  const noKing = !d.units.some((u) => u.type === 'KING');
  return gameError(noKing ? 'KING_REQUIRED' : 'INVALID_DEPLOYMENT', issues.join('; '));
}

export function checkPreset(
  rules: Ruleset,
  seat: Seat,
  d: SeatDeployment,
  presetId: Parameters<typeof presetPlacements>[2],
): GameError | null {
  // P2-01: the WHOLE table must be a legal complete army under the current
  // ruleset (shared with the resolver and the agent query), then id capacity.
  const issues = presetIssues(rules, seat, presetId);
  if (issues.length > 0) return gameError('INVALID_DEPLOYMENT', issues.join('; '));
  return checkIdCapacity(d.unitIdCounter, presetPlacements(rules, seat, presetId).length);
}

/** The auto-completion plan of `seat` (no ids issued), or why it is impossible. */
export function checkAutoComplete(
  rules: Ruleset,
  seat: Seat,
  d: SeatDeployment,
): { readonly added: readonly Placement[]; readonly usedPreset: boolean } | GameError {
  const plan = autoCompletePlacements(rules, seat, d.units);
  if (!plan.ok) return gameError('INVALID_DEPLOYMENT', plan.reason);
  const cap = checkIdCapacity(d.unitIdCounter, plan.added.length);
  if (cap !== null) return cap;
  const final = [
    ...d.units,
    ...plan.added.map((p, i) =>
      makeDeployedUnit(rules, seat, p.type, p.position, candidateId(seat, i)),
    ),
  ];
  const issues = validateCompleteDeployment(final, rules, seat);
  if (issues.length > 0) return gameError('INVALID_DEPLOYMENT', issues.join('; '));
  return { added: plan.added, usedPreset: plan.usedPreset };
}

export function resolveDeploymentAction(
  state: DeploymentMatchState,
  rules: Ruleset,
  action: DeploymentAction,
): DeploymentResolution {
  const seat = action.seat;
  const d = state.deployments[seat];
  if (d.locked) return fail('DEPLOYMENT_ALREADY_LOCKED', 'deployment is locked');
  const done = (
    units: readonly Unit[],
    counter: number,
    events: DeploymentEvent[],
    locked = false,
  ): DeploymentResolution => ({
    ok: true,
    deployment: { units, locked, unitIdCounter: counter, revision: d.revision + 1 },
    events,
    locked,
  });

  switch (action.type) {
    case 'PLACE_UNIT': {
      const e = checkPlacement(rules, seat, d, action.unitType, action.position);
      if (e !== null) return { ok: false, error: e };
      const created = createUnits(rules, state.seed, seat, d.unitIdCounter, [
        { type: action.unitType, position: action.position },
      ]);
      if ('code' in created) return { ok: false, error: created };
      const unit = created.units[0] as Unit;
      return done([...d.units, unit], created.counter, [{ type: 'UNIT_DEPLOYED', seat, unit }]);
    }
    case 'MOVE_DEPLOYED_UNIT': {
      const u = checkMove(rules, seat, d, action.unitId, action.position);
      if ('code' in u) return { ok: false, error: u };
      const units = d.units.map((x) =>
        x.id === u.id ? { ...x, position: { ...action.position } } : x,
      );
      return done(units, d.unitIdCounter, [
        {
          type: 'DEPLOYED_UNIT_MOVED',
          seat,
          unitId: u.id,
          from: { ...u.position },
          to: { ...action.position },
        },
      ]);
    }
    case 'REMOVE_DEPLOYED_UNIT': {
      const u = d.units.find((x) => x.id === action.unitId);
      if (u === undefined) return fail('UNIT_NOT_FOUND', `no own deployed unit ${action.unitId}`);
      const units = d.units.filter((x) => x.id !== u.id);
      return done(units, d.unitIdCounter, [{ type: 'DEPLOYED_UNIT_REMOVED', seat, unit: u }]);
    }
    case 'CLEAR_DEPLOYMENT':
      return done([], d.unitIdCounter, [{ type: 'DEPLOYMENT_CLEARED', seat, removed: d.units }]);
    case 'APPLY_FORMATION_PRESET': {
      const e = checkPreset(rules, seat, d, action.presetId);
      if (e !== null) return { ok: false, error: e };
      const created = createUnits(
        rules,
        state.seed,
        seat,
        d.unitIdCounter,
        presetPlacements(rules, seat, action.presetId),
      );
      if ('code' in created) return { ok: false, error: created };
      const issues = validateCompleteDeployment(created.units, rules, seat);
      if (issues.length > 0) return fail('INVALID_DEPLOYMENT', issues.join('; ')); // never: presets are legal
      return done(created.units, created.counter, [
        {
          type: 'FORMATION_PRESET_APPLIED',
          seat,
          presetId: action.presetId,
          removed: d.units,
          units: created.units,
        },
      ]);
    }
    case 'AUTO_COMPLETE_DEPLOYMENT': {
      const r = autoCompleteSeat(rules, state.seed, seat, d, 'MANUAL');
      if ('code' in r) return { ok: false, error: r };
      return done(r.units, r.counter, [r.event]);
    }
    case 'LOCK_DEPLOYMENT': {
      const e = checkLock(rules, seat, d);
      if (e !== null) return { ok: false, error: e };
      // Manual lock never adds units: an under-spent army stays exactly as placed.
      return done(d.units, d.unitIdCounter, [{ type: 'DEPLOYMENT_LOCKED', seat }], true);
    }
    default: {
      const unreachable: never = action;
      return unreachable;
    }
  }
}

/**
 * Auto-complete one seat's formation (manual action or timeout). Keeps every
 * existing unit (same id, type and cell) and only appends. Uses ONLY this
 * seat's own deployment. The result is validated as a complete deployment;
 * an impossible completion is reported, never "fixed" by deleting units.
 */
export function autoCompleteSeat(
  rules: Ruleset,
  seed: number,
  seat: Seat,
  d: SeatDeployment,
  reason: 'MANUAL' | 'TIMEOUT',
):
  | {
      readonly units: Unit[];
      readonly counter: number;
      readonly event: Extract<DeploymentEvent, { type: 'DEPLOYMENT_AUTO_COMPLETED' }>;
    }
  | GameError {
  const plan = checkAutoComplete(rules, seat, d);
  if ('code' in plan) return plan;
  const created = createUnits(rules, seed, seat, d.unitIdCounter, plan.added);
  if ('code' in created) return created;
  const units = [...d.units, ...created.units];
  const issues = validateCompleteDeployment(units, rules, seat);
  if (issues.length > 0) return gameError('INVALID_DEPLOYMENT', issues.join('; '));
  return {
    units,
    counter: created.counter,
    event: {
      type: 'DEPLOYMENT_AUTO_COMPLETED',
      seat,
      reason,
      usedPreset: plan.usedPreset,
      added: created.units,
    },
  };
}

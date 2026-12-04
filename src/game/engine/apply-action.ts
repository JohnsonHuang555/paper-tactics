import { deepFreeze, type Ruleset } from '../config/ruleset';
import { resolveDamage } from '../combat/damage';
import type { GameEvent } from '../domain/event';
import type { GameState, TurnState } from '../domain/game-state';
import type { ActionResult } from '../domain/result';
import type { Unit } from '../domain/unit';
import { validateAction, type ActionPlan } from './validate-action';
import { resolveVictory } from './victory-resolver';

const addId = (list: readonly string[], id: string): string[] => [...list, id].sort();

/** Fresh copy of every nested object so freezing the result never touches the input. */
function cloneState(s: GameState): GameState {
  return {
    ...s,
    turn: {
      ...s.turn,
      movedUnitIds: [...s.turn.movedUnitIds],
      attackedUnitIds: [...s.turn.attackedUnitIds],
    },
    units: s.units.map((u) => ({ ...u, position: { ...u.position } })),
    bases: [{ ...s.bases[0] }, { ...s.bases[1] }],
    result: s.result === null ? null : { ...s.result },
  };
}

function finish(
  state: GameState,
  events: GameEvent[],
  actingSeat: GameState['turn']['activeSeat'],
): GameState {
  const result = resolveVictory(state, actingSeat);
  if (result === null) return state;
  events.push({ type: 'GAME_FINISHED', result });
  return { ...state, phase: 'FINISHED', result };
}

function applyMove(
  state: GameState,
  plan: ActionPlan & { kind: 'MOVE' },
): { state: GameState; events: GameEvent[] } {
  const seat = state.turn.activeSeat;
  const from = plan.unit.position;
  const to = plan.path[plan.path.length - 1] ?? from;
  const events: GameEvent[] = [];
  const turn: TurnState = {
    ...state.turn,
    actionPoints: state.turn.actionPoints - plan.apCost,
    movedUnitIds: addId(state.turn.movedUnitIds, plan.unit.id),
  };
  events.push({ type: 'AP_SPENT', seat, amount: plan.apCost, remaining: turn.actionPoints });
  const units = state.units.map((u): Unit =>
    u.id === plan.unit.id ? { ...u, position: { ...to } } : u,
  );
  events.push({
    type: 'UNIT_MOVED',
    unitId: plan.unit.id,
    seat,
    from: { ...from },
    to: { ...to },
    path: plan.path.map((p) => ({ ...p })),
    stoppedByZoneOfControl: plan.stoppedByZoneOfControl,
  });
  const next = finish({ ...state, turn, units }, events, seat);
  return { state: next, events };
}

function applyAttack(
  state: GameState,
  plan: ActionPlan & { kind: 'ATTACK' },
): { state: GameState; events: GameEvent[] } {
  const seat = state.turn.activeSeat;
  const { attacker, target, damage } = plan;
  const events: GameEvent[] = [];
  const updatedTarget = resolveDamage(target, damage);
  let turn: TurnState = {
    ...state.turn,
    actionPoints: state.turn.actionPoints - plan.apCost,
    attackedUnitIds: addId(state.turn.attackedUnitIds, attacker.id),
    hadProgressThisTurn: state.turn.hadProgressThisTurn || damage.hpLoss >= 1,
  };
  events.push({ type: 'AP_SPENT', seat, amount: plan.apCost, remaining: turn.actionPoints });
  events.push({ type: 'UNIT_ATTACKED', seat, attackerId: attacker.id, targetId: target.id });
  events.push({ type: 'DAMAGE_RESOLVED', attackerId: attacker.id, targetId: target.id, ...damage });
  let units: Unit[];
  if (updatedTarget === null) {
    units = state.units.filter((u) => u.id !== target.id);
    // A removed unit can no longer appear in per-turn usage records.
    turn = {
      ...turn,
      movedUnitIds: turn.movedUnitIds.filter((id) => id !== target.id),
      attackedUnitIds: turn.attackedUnitIds.filter((id) => id !== target.id),
    };
    events.push({
      type: 'UNIT_REMOVED',
      unitId: target.id,
      owner: target.owner,
      unitType: target.type,
      position: { ...target.position },
      reason: 'KILLED',
    });
  } else {
    units = state.units.map((u) => (u.id === target.id ? updatedTarget : u));
  }
  const next = finish({ ...state, turn, units }, events, seat);
  return { state: next, events };
}

/**
 * The only way to change a GameState in Phase 1A. Never mutates `state`.
 * Success: new frozen state with stateVersion + 1 and the ordered events.
 * Failure: the SAME state object, an error, and no events.
 */
export function applyAction(state: GameState, rules: Ruleset, input: unknown): ActionResult {
  const validation = validateAction(state, rules, input);
  if (!validation.ok) return { ok: false, error: validation.error, state, events: [] };
  const { plan } = validation;
  const applied = plan.kind === 'MOVE' ? applyMove(state, plan) : applyAttack(state, plan);
  const nextState: GameState = cloneState({
    ...applied.state,
    stateVersion: state.stateVersion + 1,
  });
  return { ok: true, state: deepFreeze(nextState), events: deepFreeze(applied.events) };
}

/**
 * TEST-ONLY legacy oracle (the Phase 1C `createAgentContext` algorithm):
 * every syntactic candidate of a seat, kept only if the REAL
 * `applyMatchAction` accepts it. Slow on purpose (one full transaction per
 * candidate); it is the reference the optimized Phase 1C.1 enumeration is
 * compared against. Never imported by `src/`.
 */
import type { Ruleset } from '../../../src/game/config/ruleset';
import type { MatchAction } from '../../../src/game/domain/action';
import type { MatchState } from '../../../src/game/domain/match';
import { UNIT_TYPES, type Seat } from '../../../src/game/domain/unit';
import { enumerateLegalCardPlays } from '../../../src/game/cards/legal-card-actions';
import { deploymentCells } from '../../../src/game/deployment/geometry';
import { FORMATION_PRESET_IDS } from '../../../src/game/deployment/presets';
import {
  getExecutableAttackTargets,
  getExecutableMoves,
} from '../../../src/game/engine/executable-actions';
import { applyMatchAction } from '../../../src/game/match/match-engine';

export function legacyCandidates(state: MatchState, rules: Ruleset, seat: Seat): MatchAction[] {
  switch (state.kind) {
    case 'DEPLOYMENT': {
      const d = state.deployments[seat];
      if (d.locked) return [];
      const cells = deploymentCells(rules, seat);
      const out: MatchAction[] = [
        { type: 'LOCK_DEPLOYMENT', seat },
        { type: 'AUTO_COMPLETE_DEPLOYMENT', seat },
        { type: 'CLEAR_DEPLOYMENT', seat },
        ...FORMATION_PRESET_IDS.map((presetId): MatchAction => ({
          type: 'APPLY_FORMATION_PRESET',
          seat,
          presetId,
        })),
      ];
      for (const unitType of UNIT_TYPES) {
        for (const position of cells) out.push({ type: 'PLACE_UNIT', seat, unitType, position });
      }
      for (const u of d.units) {
        out.push({ type: 'REMOVE_DEPLOYED_UNIT', seat, unitId: u.id });
        for (const position of cells) {
          out.push({ type: 'MOVE_DEPLOYED_UNIT', seat, unitId: u.id, position });
        }
      }
      return out;
    }
    case 'REVEAL':
    case 'FINISHED':
      return [];
    case 'BATTLE': {
      const b = state.battle;
      const out: MatchAction[] = [{ type: 'SURRENDER', seat }];
      if (b.turn.activeSeat !== seat) return out;
      const hand = b.players[seat].hand;
      if (b.turn.phase === 'DISCARD') {
        for (const ids of combinations(
          hand.map((c) => c.id),
          hand.length - rules.turn.handLimit,
        )) {
          out.push({ type: 'SELECT_DISCARDS', seat, cardInstanceIds: ids });
        }
        return out;
      }
      out.push({ type: 'END_TURN', seat });
      for (const u of b.units.filter((x) => x.owner === seat)) {
        for (const destination of getExecutableMoves(b, rules, seat, u.id)) {
          out.push({ type: 'BASIC_MOVE', seat, unitId: u.id, destination });
        }
        for (const t of getExecutableAttackTargets(b, rules, seat, u.id)) {
          out.push({ type: 'BASIC_ATTACK', seat, unitId: u.id, targetId: t.id });
        }
      }
      for (const c of hand) {
        for (const mode of ['EXCLUSIVE', 'GENERIC'] as const) {
          out.push(...enumerateLegalCardPlays(b, rules, seat, c.id, mode));
        }
        out.push({ type: 'TACTICAL_CONVERSION', seat, cardInstanceId: c.id });
      }
      return out;
    }
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

function combinations<T>(items: readonly T[], k: number): T[][] {
  if (k <= 0) return [[]];
  const out: T[][] = [];
  const rec = (start: number, acc: T[]) => {
    if (acc.length === k) {
      out.push([...acc]);
      return;
    }
    for (let i = start; i < items.length; i += 1) rec(i + 1, [...acc, items[i] as T]);
  };
  rec(0, []);
  return out;
}

/** The Phase 1C legal-action list: candidates filtered by the real transaction. */
export function legacyLegalActions(state: MatchState, rules: Ruleset, seat: Seat): MatchAction[] {
  return legacyCandidates(state, rules, seat).filter((a) => applyMatchAction(state, rules, a).ok);
}

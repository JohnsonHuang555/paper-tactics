import { enumerateLegalCardPlays } from '../cards/legal-card-actions';
import type { Ruleset } from '../config/ruleset';
import type { MatchAction } from '../domain/action';
import type { MatchState } from '../domain/match';
import { UNIT_TYPES, type Seat } from '../domain/unit';
import { deploymentCells } from '../deployment/geometry';
import { FORMATION_PRESET_IDS } from '../deployment/presets';
import { getExecutableAttackTargets, getExecutableMoves } from '../engine/executable-actions';
import { applyMatchAction } from '../match/match-engine';
import { projectPlayerState, type PlayerView } from '../view/player-view';

/**
 * AI hidden-information boundary (Phase 1C contract for Phase 1D).
 *
 * A strategy NEVER receives the authoritative MatchState. A TRUSTED HOST
 * (server / simulator) builds an `AgentContext` for one seat:
 *   - `observation`: exactly what that player may see (`projectPlayerState`);
 *   - `legalActions`: every action that seat could submit now, computed by
 *     the host. They depend only on that seat's own information (own
 *     formation in DEPLOYMENT; public board + own hand / AP in BATTLE), so
 *     they leak nothing about the opponent.
 * The strategy returns one of `legalActions`; the host applies it with
 * `applyMatchAction`. Guessing the opponent's hidden hand (Phase 1D search)
 * must sample from the public information set, never read real hidden data.
 *
 * Soundness: every listed action is accepted by `applyMatchAction` (checked
 * here). Lists are complete for the action families listed in
 * PLAYER_STATE_PROJECTION.md §7; the Phase 1D search may need canonical
 * de-duplication of card plays (Phase 1B.1 P2 note).
 */
export interface AgentContext {
  readonly seat: Seat;
  readonly observation: PlayerView;
  readonly legalActions: readonly MatchAction[];
}

/** A decision policy: pure function of the context (Phase 1D implements these). */
export interface AgentStrategy {
  chooseAction(context: AgentContext): MatchAction;
}

function candidates(state: MatchState, rules: Ruleset, seat: Seat): MatchAction[] {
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
        for (const position of cells)
          out.push({ type: 'MOVE_DEPLOYED_UNIT', seat, unitId: u.id, position });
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
        const k = hand.length - rules.turn.handLimit;
        for (const ids of combinations(
          hand.map((c) => c.id),
          k,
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

/** TRUSTED HOST ONLY: build the information-safe decision context of `seat`. */
export function createAgentContext(state: MatchState, rules: Ruleset, seat: Seat): AgentContext {
  const legalActions = candidates(state, rules, seat).filter(
    (a) => applyMatchAction(state, rules, a).ok,
  );
  return { seat, observation: projectPlayerState(state, rules, seat), legalActions };
}

import type { Seat } from '../../domain/unit';
import type { CardIdV2 } from '../config/card-ids';
import type { CardInstanceV2, GameStateV2, PlayerStateV2 } from '../domain/state';
import { projectPendingChoiceV2 } from '../engine/scout';

type PublicSeat = Pick<
  PlayerStateV2,
  'ownTurnNumber' | 'maxAP' | 'currentAP' | 'lastStandUsedThisTurn' | 'consecutiveAfkTimeouts'
> & {
  readonly handCount: number;
  readonly deckCount: number;
  readonly discards: readonly CardIdV2[];
};
export type PlayerViewV2 = Pick<
  GameStateV2,
  | 'family'
  | 'matchId'
  | 'rulesetVersion'
  | 'deckId'
  | 'stateVersion'
  | 'phase'
  | 'turn'
  | 'units'
  | 'statuses'
  | 'bases'
  | 'firstSeat'
  | 'noProgressTurnCount'
  | 'result'
  | 'loneKing'
  | 'pendingChoice'
> & {
  readonly viewer: Seat | 'SPECTATOR';
  readonly hand: readonly CardInstanceV2[];
  readonly players: readonly [PublicSeat, PublicSeat];
};

const publicSeat = (p: PlayerStateV2): PublicSeat => ({
  ownTurnNumber: p.ownTurnNumber,
  maxAP: p.maxAP,
  currentAP: p.currentAP,
  lastStandUsedThisTurn: p.lastStandUsedThisTurn,
  consecutiveAfkTimeouts: p.consecutiveAfkTimeouts,
  handCount: p.hand.length,
  deckCount: p.deck.length,
  discards: p.discardPile.map((c) => c.definitionId),
});
const copyCard = ({ id, definitionId }: CardInstanceV2) => ({ id, definitionId });

/** Authority boundary. Never spread a player or a whole state into a worker message. */
export function projectPlayerStateV2(s: GameStateV2, viewer: PlayerViewV2['viewer']): PlayerViewV2 {
  const pending = projectPendingChoiceV2(s, viewer);
  return {
    viewer,
    family: s.family,
    matchId: s.matchId,
    rulesetVersion: s.rulesetVersion,
    deckId: s.deckId,
    stateVersion: s.stateVersion,
    phase: s.phase,
    turn: { ...s.turn },
    units: s.units.map((u) => ({ ...u, position: { ...u.position } })),
    statuses: s.statuses.map((x) => ({ ...x })),
    bases: [{ ...s.bases[0] }, { ...s.bases[1] }],
    firstSeat: s.firstSeat,
    noProgressTurnCount: s.noProgressTurnCount,
    result: s.result === null ? null : { ...s.result },
    loneKing: { deadline: [...s.loneKing.deadline], exempt: [...s.loneKing.exempt] },
    players: [publicSeat(s.players[0]), publicSeat(s.players[1])],
    hand: viewer === 'SPECTATOR' ? [] : s.players[viewer].hand.map(copyCard),
    pendingChoice:
      pending === null
        ? null
        : {
            ...pending,
            options: pending.options.map(copyCard),
            selectable: [...pending.selectable],
          },
  };
}

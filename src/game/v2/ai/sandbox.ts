import type { Seat } from '../../domain/unit';
import type { CardInstanceV2, GameStateV2, PlayerStateV2 } from '../domain/state';
import type { PlayerViewV2 } from '../view/player-view';

/** Only for legal queries and previews. Unknown zones expose length and fail on any card access. */
function countsOnly(length: number): readonly CardInstanceV2[] {
  return new Proxy<CardInstanceV2[]>([], {
    get(_target, key) {
      if (key === 'length') return length;
      throw new Error('Hidden card access during AI preview');
    },
  });
}
export function previewBoard(v: PlayerViewV2): GameStateV2 {
  const seatState = (seat: Seat): PlayerStateV2 => {
    const p = v.players[seat];
    return {
      ownTurnNumber: p.ownTurnNumber,
      currentAP: p.currentAP,
      maxAP: p.maxAP,
      lastStandUsedThisTurn: p.lastStandUsedThisTurn,
      consecutiveAfkTimeouts: p.consecutiveAfkTimeouts,
      deck: countsOnly(p.deckCount),
      hand: v.viewer === seat ? v.hand : countsOnly(p.handCount),
      discardPile: p.discards.map((definitionId, index) => ({
        definitionId,
        id: `public-${seat}-${index}`,
      })),
      rngState: Number.NaN,
    };
  };
  return {
    family: v.family,
    matchId: v.matchId,
    rulesetVersion: v.rulesetVersion,
    engineRandomVersion: 0,
    deckId: v.deckId,
    stateVersion: v.stateVersion,
    phase: v.phase,
    turn: v.turn,
    pendingChoice: v.pendingChoice,
    units: v.units,
    statuses: v.statuses,
    bases: v.bases,
    firstSeat: v.firstSeat,
    players: [seatState(0), seatState(1)],
    noProgressTurnCount: v.noProgressTurnCount,
    result: v.result,
    loneKing: v.loneKing,
  };
}

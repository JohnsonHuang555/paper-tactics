import type { GameErrorCode } from '../../domain/error';

/** V2 error codes: the shared geometry / combat codes plus the V2 card-engine codes. */
export type GameErrorCodeV2 =
  | GameErrorCode
  | 'CARD_NOT_IMPLEMENTED'
  | 'DECK_HAS_UNIMPLEMENTED_CARD'
  | 'INVALID_DECK'
  | 'LAST_STAND_ALREADY_USED'
  | 'INCOMPLETE_DECLARATION'
  | 'TRAILING_AFTER_VICTORY'
  | 'WRONG_UNIT_TYPE'
  | 'NOT_ADJACENT'
  | 'NOT_CLOSER_TO_BASE'
  | 'STALE_STATE_VERSION'
  | 'ACTION_NOT_IN_RULESET';

export interface GameErrorV2 {
  readonly code: GameErrorCodeV2;
  readonly message: string;
}

export const errV2 = (code: GameErrorCodeV2, message: string): GameErrorV2 =>
  Object.freeze({ code, message });

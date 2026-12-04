/** Stable error codes. Never rename a code: clients and tests depend on them. */
export type GameErrorCode =
  | 'MALFORMED_ACTION'
  | 'INVALID_STATE'
  | 'GAME_FINISHED'
  | 'INVALID_PHASE'
  | 'INVALID_TURN_PHASE'
  | 'NOT_YOUR_TURN'
  | 'UNIT_NOT_FOUND'
  | 'UNIT_NOT_OWNED'
  | 'INSUFFICIENT_AP'
  | 'ALREADY_MOVED'
  | 'ALREADY_ATTACKED'
  | 'INVALID_POSITION'
  | 'ILLEGAL_DESTINATION'
  | 'DESTINATION_OCCUPIED'
  | 'PATH_BLOCKED'
  | 'ZOC_VIOLATION'
  | 'INVALID_TARGET'
  | 'TARGET_NOT_FOUND'
  | 'FRIENDLY_TARGET'
  | 'TARGET_OUT_OF_RANGE'
  | 'INVALID_MOVE_MODE'
  // Phase 1B
  | 'STATE_VERSION_OVERFLOW'
  | 'CARD_NOT_IN_HAND'
  | 'INVALID_CARD_MODE'
  | 'INVALID_CARD_PARAMS'
  | 'INVALID_CARD_TARGET'
  | 'DUPLICATE_UNIT'
  | 'CHARGE_TARGET_REQUIRED'
  | 'CONVERSION_ALREADY_USED'
  | 'NOT_CONVERTIBLE'
  | 'NO_CARD_TO_DRAW'
  | 'INVALID_DISCARD_SELECTION'
  | 'STALE_TIMEOUT'
  | 'INVALID_SETUP';

export interface GameError {
  readonly code: GameErrorCode;
  readonly message: string;
}

export function gameError(code: GameErrorCode, message: string): GameError {
  return Object.freeze({ code, message });
}

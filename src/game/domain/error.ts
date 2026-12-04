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
  | 'INVALID_MOVE_MODE';

export interface GameError {
  readonly code: GameErrorCode;
  readonly message: string;
}

export function gameError(code: GameErrorCode, message: string): GameError {
  return Object.freeze({ code, message });
}

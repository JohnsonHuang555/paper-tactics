import type { UnitType } from '../domain/unit';

export type CardId =
  | 'ASSAULT'
  | 'HEAVY_STRIKE'
  | 'PINCER'
  | 'MOBILIZE'
  | 'MARCH'
  | 'GALLOP'
  | 'REPOSITION'
  | 'ARROW_VOLLEY'
  | 'CAVALRY_CHARGE'
  | 'FORTIFY';

export type DirectionSet = 'ORTHOGONAL' | 'DIAGONAL' | 'EIGHT';

/**
 * Internal rule data describing HOW a unit may move. Never accepted from a
 * client: players only submit BASIC_MOVE; the engine picks the profile.
 */
export interface MovementProfile {
  readonly id: string;
  readonly directions: DirectionSet;
  /** STEP = exactly one cell; STRAIGHT_LINE = 1..maxDistance cells in one direction, no turning. */
  readonly pathMode: 'STEP' | 'STRAIGHT_LINE';
  readonly maxDistance: number;
  readonly zoneOfControlApplies: boolean;
}

export interface AttackProfile {
  readonly id: string;
  readonly metric: 'MANHATTAN' | 'CHEBYSHEV';
  readonly minDistance: number;
  readonly maxDistance: number;
}

export interface UnitDefinition {
  readonly hp: number;
  readonly baseDamage: number;
  readonly cost: number;
  readonly maxCount: number;
  readonly movement: {
    readonly basic: MovementProfile;
    readonly normal: MovementProfile;
    /** Card-only profiles (Reposition for archers, Gallop for cavalry), authorized by cards. */
    readonly reposition?: MovementProfile;
    readonly gallop?: MovementProfile;
  };
  readonly attack: AttackProfile;
}

export interface CardDefinition {
  readonly count: number;
  readonly actionPoints: number;
}

/**
 * Phase 1D.3b EXPERIMENTAL lone-king endgame (BALANCE_EXPERIMENT_PLAN.md §3.1).
 * Never present in v1.2-baseline; only experimental rulesets set it.
 */
export type LoneKingRule =
  { readonly mode: 'ARMY_ELIMINATED' } | { readonly mode: 'COUNTDOWN'; readonly ownTurns: number };

/** Experimental rule extensions (absent in the formal ruleset, so its content hash is unchanged). */
export interface ExperimentalRules {
  readonly loneKing?: LoneKingRule;
}

export interface Ruleset {
  readonly version: string;
  readonly board: { readonly width: number; readonly height: number };
  /** Deployment rows per seat and the king row (= base row). */
  readonly deployment: {
    readonly rows: readonly [readonly number[], readonly number[]];
    readonly kingRow: readonly [number, number];
    readonly durationSeconds: number;
    readonly revealSeconds: number;
  };
  readonly units: Readonly<Record<UnitType, UnitDefinition>>;
  /** attacker → target → bonus. Missing entries mean +0. KING never appears. */
  readonly counters: Readonly<Partial<Record<UnitType, Partial<Record<UnitType, number>>>>>;
  readonly army: { readonly budget: number; readonly maxUnits: number; readonly kingCount: number };
  readonly turn: {
    readonly actionPoints: number;
    readonly firstTurnActionPoints: number;
    readonly initialHand: number;
    readonly drawPerTurn: number;
    readonly firstTurnDraw: number;
    readonly handLimit: number;
    readonly turnSeconds: number;
    readonly maxMovesPerUnit: number;
    readonly maxAttacksPerUnit: number;
    readonly basicMoveCost: number;
    readonly basicAttackCost: number;
  };
  readonly draw: {
    readonly noProgressTurnLimit: number;
    readonly totalTurnLimit: number;
    readonly progressMode: 'hpOnly';
  };
  readonly afk: { readonly consecutiveAfkTimeoutLimit: number };
  readonly tacticalConversion: {
    readonly enabled: boolean;
    readonly apCost: number;
    readonly perTurn: number;
    readonly sourceCards: readonly CardId[];
  };
  readonly shields: { readonly fortifyExclusive: number; readonly fortifyGeneric: number };
  readonly cards: Readonly<Record<CardId, CardDefinition>>;
  /** Phase 1D.3b: experimental extensions; never set in v1.2-baseline. */
  readonly experimental?: ExperimentalRules;
  /**
   * Phase 1E: FORMAL lone-king endgame (v1.3: COUNTDOWN, 5 own turns). Same semantics as
   * `experimental.loneKing` (engine/lone-king.ts reads either; a ruleset sets at most one).
   * Absent in v1.2-baseline.
   */
  readonly loneKing?: LoneKingRule;
}

/** Recursively freeze plain data so a ruleset cannot be mutated by accident. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

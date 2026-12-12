import type { Ruleset } from './config/ruleset';
import type { GameAction } from './domain/action';
import type { GameState } from './domain/game-state';
import type { ActionResult } from './domain/result';
import {
  applyAction,
  applyTimeout,
  createBattle,
  type BattleResult,
  type BattleSetup,
} from './engine/apply-action';
import { isRulesetV2, type AnyRuleset, type RulesetV2 } from './v2/config/ruleset-v2';
import type { GameActionV2 } from './v2/domain/action';
import type { GameStateV2 } from './v2/domain/state';
import {
  applyActionV2,
  applyTimeoutV2,
  createBattleV2,
  type BattleSetupV2,
  type CreateBattleV2Options,
  type ResultV2,
} from './v2/engine/apply';

/**
 * Rule-family dispatch (docs/v2/ENGINE_ARCHITECTURE_V2.md §5.4). The ONLY place that chooses
 * between the V1 and V2 engines. `FamilyTypes` keeps rules / state / action / result paired, so
 * a V2 state can never reach the V1 engine (and vice versa) through the typed API; `bindMatch`
 * enforces the pairing at run time for untyped data.
 */
export interface FamilyTypes {
  readonly V1: {
    readonly rules: Ruleset;
    readonly state: GameState;
    readonly action: GameAction;
    readonly setup: BattleSetup;
    readonly created: BattleResult;
    readonly result: ActionResult;
  };
  readonly V2: {
    readonly rules: RulesetV2;
    readonly state: GameStateV2;
    readonly action: GameActionV2;
    readonly setup: BattleSetupV2;
    readonly created: ResultV2;
    readonly result: ResultV2;
  };
}
export type Family = keyof FamilyTypes;

export interface MatchEngineAdapter<F extends Family> {
  readonly family: F;
  createBattle(
    rules: FamilyTypes[F]['rules'],
    setup: FamilyTypes[F]['setup'],
  ): FamilyTypes[F]['created'];
  applyAction(
    rules: FamilyTypes[F]['rules'],
    state: FamilyTypes[F]['state'],
    input: unknown,
  ): FamilyTypes[F]['result'];
  applyTimeout(
    rules: FamilyTypes[F]['rules'],
    state: FamilyTypes[F]['state'],
    command: unknown,
  ): FamilyTypes[F]['result'];
}

export const V1_ADAPTER: MatchEngineAdapter<'V1'> = Object.freeze<MatchEngineAdapter<'V1'>>({
  family: 'V1',
  createBattle: (rules, setup) => createBattle(rules, setup),
  applyAction: (rules, state, input) => applyAction(state, rules, input),
  applyTimeout: (rules, state, command) => applyTimeout(state, rules, command),
});

/**
 * V2 adapter factory. `options.deck` is a CONTROLLED development / test option (e.g.
 * V2_CORE_TEST) — never a player default. V2-B limitation (F06): `V2_ADAPTER` uses the
 * ruleset's default deck (V2_BALANCED), which cannot start a match until V2-C implements all of
 * its cards.
 */
export function createV2Adapter(options: CreateBattleV2Options = {}): MatchEngineAdapter<'V2'> {
  return Object.freeze<MatchEngineAdapter<'V2'>>({
    family: 'V2',
    createBattle: (rules, setup) => createBattleV2(rules, setup, options),
    applyAction: (rules, state, input) => applyActionV2(state, rules, input),
    applyTimeout: (rules, state, command) => applyTimeoutV2(state, rules, command),
  });
}

export const V2_ADAPTER: MatchEngineAdapter<'V2'> = createV2Adapter();

/** A match whose rules, state and engine belong to the same family. */
export type BoundMatch =
  | {
      readonly family: 'V1';
      readonly rules: Ruleset;
      readonly state: GameState;
      readonly adapter: MatchEngineAdapter<'V1'>;
    }
  | {
      readonly family: 'V2';
      readonly rules: RulesetV2;
      readonly state: GameStateV2;
      readonly adapter: MatchEngineAdapter<'V2'>;
    };

const isStateV2 = (s: GameState | GameStateV2): s is GameStateV2 =>
  'family' in s && (s as { family?: unknown }).family === 'V2';

/** Pair a ruleset with a state; throws when their families (or versions) disagree. */
export function bindMatch(rules: AnyRuleset, state: GameState | GameStateV2): BoundMatch {
  if (state.rulesetVersion !== rules.version) {
    throw new Error(`state is for ${state.rulesetVersion}, rules are ${rules.version}`);
  }
  if (isRulesetV2(rules)) {
    if (!isStateV2(state)) throw new Error('V2 rules need a V2 state');
    // a V2 state already exists: deck options only matter for createBattle
    return { family: 'V2', rules, state, adapter: V2_ADAPTER };
  }
  if (isStateV2(state)) throw new Error('V1 rules cannot run a V2 state');
  return { family: 'V1', rules, state, adapter: V1_ADAPTER };
}

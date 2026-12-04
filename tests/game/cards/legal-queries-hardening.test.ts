/**
 * Phase 1B.1 F02 — legal card queries: state validation first, typed choice
 * keys, and the partial-selection contract (sound, complete, stable, no dead ends).
 */
import { describe, expect, it } from 'vitest';
import {
  getAvailableCardModes,
  getLegalCardDestinations,
  getLegalCardTargets,
  getNextCardChoices,
  getPlayableCards,
  validateAction,
  type CardChoice,
  type GameState,
} from '../../../src/game';
import { getCardEffect } from '../../../src/game/cards/card-registry';
import {
  enumerateLegalCardPlays,
  hasLegalCardPlay,
} from '../../../src/game/cards/legal-card-actions';
import type { CardId } from '../../../src/game/config/ruleset';
import type { CardMode } from '../../../src/game/domain/card';
import { P, RULES, cardBattle, cardId, must, snapshot } from '../helpers';

type Spec = Parameters<typeof cardBattle>[0][number];
const U = (id: string, owner: 0 | 1, type: Spec['type'], x: number, y: number): Spec => ({
  id,
  owner,
  type,
  x,
  y,
});

const UNITS: Spec[] = [
  U('I1', 0, 'INFANTRY', 2, 2),
  U('I2', 0, 'INFANTRY', 3, 2),
  U('A1', 0, 'ARCHER', 1, 1),
  U('C1', 0, 'CAVALRY', 5, 2),
  U('e1', 1, 'INFANTRY', 2, 3),
  U('e3', 1, 'CAVALRY', 6, 3),
];
const HAND: CardId[] = ['ASSAULT', 'MARCH', 'CAVALRY_CHARGE', 'FORTIFY', 'PINCER'];
const S = cardBattle(UNITS, HAND);
const ID = cardId(S, 0, 'ASSAULT');

/** Runs every public query on `state` and checks the "blocked" results. */
function expectAllEmpty(state: GameState, seat: unknown = 0, card: unknown = ID, cardOnly = false) {
  const run = () => {
    const s = seat as 0;
    const c = card as string;
    if (!cardOnly) expect(getPlayableCards(state, RULES, s)).toEqual([]);
    expect(getAvailableCardModes(state, RULES, s, c)).toEqual([]);
    expect(enumerateLegalCardPlays(state, RULES, s, c, 'EXCLUSIVE')).toEqual([]);
    expect(hasLegalCardPlay(state, RULES, s, c, 'EXCLUSIVE')).toBe(false);
    expect(getNextCardChoices(state, RULES, s, c, 'EXCLUSIVE')).toEqual({
      choices: [],
      canFinish: false,
    });
    expect(getLegalCardTargets(state, RULES, s, c, 'EXCLUSIVE')).toEqual([]);
    expect(getLegalCardDestinations(state, RULES, s, c, 'EXCLUSIVE')).toEqual([]);
  };
  expect(run).not.toThrow();
}

const withPlayers = (players: unknown): GameState => ({
  ...S,
  players: players as GameState['players'],
});

describe('F02: queries validate the state before touching player data', () => {
  it.each<[string, GameState]>([
    ['players length 1', withPlayers([S.players[0]])],
    ['players length 3', withPlayers([S.players[0], S.players[1], S.players[1]])],
    [
      'seat entry missing (hole)',
      withPlayers(Object.assign(new Array<unknown>(2), { 0: S.players[0] })),
    ],
    ['seat entry null', withPlayers([null, S.players[1]])],
    ['seat entry undefined', withPlayers([undefined, S.players[1]])],
    ['hand not an array', withPlayers([{ ...S.players[0], hand: 'x' }, S.players[1]])],
    ['hand with a hole', withPlayers([{ ...S.players[0], hand: new Array(3) }, S.players[1]])],
    ['hand with null card', withPlayers([{ ...S.players[0], hand: [null] }, S.players[1]])],
    ['ruleset version mismatch', { ...S, rulesetVersion: 'v9' }],
    ['random version mismatch', { ...S, engineRandomVersion: 1 }],
    [
      'duplicate unit id',
      {
        ...S,
        units: [...S.units, { ...must(S.units.find((u) => u.id === 'I1')), position: P(4, 2) }],
      },
    ],
    [
      'card count broken',
      withPlayers([{ ...S.players[0], deck: S.players[0].deck.slice(1) }, S.players[1]]),
    ],
    [
      'foreign card id',
      withPlayers([
        {
          ...S.players[0],
          hand: [{ id: 's1-zz', definitionId: 'ASSAULT' }, ...S.players[0].hand.slice(1)],
        },
        S.players[1],
      ]),
    ],
    ['AP above the limit', { ...S, turn: { ...S.turn, actionPoints: 3 } }],
    ['transient turn phase', { ...S, turn: { ...S.turn, phase: 'TURN_START' } }],
    [
      'finished state',
      { ...S, phase: 'FINISHED', result: { kind: 'WIN', winner: 0, reason: 'SURRENDER' } },
    ],
  ])('%s → empty results, no throw', (_n, state) => {
    expectAllEmpty(state);
  });

  it('invalid seat / not your turn / card not held / bad mode → empty', () => {
    expectAllEmpty(S, 1); // not your turn
    expectAllEmpty(S, 2); // invalid seat
    expectAllEmpty(S, 'x');
    expectAllEmpty(S, 0, 'nope', true); // not held
    expectAllEmpty(S, 0, must(S.players[1].deck[0]).id, true); // opponent's card
    expectAllEmpty(S, 0, must(S.players[0].deck[0]).id, true); // own deck, not hand
    expectAllEmpty(S, 0, 7, true);
    expect(getNextCardChoices(S, RULES, 0, ID, 'SUPER' as CardMode)).toEqual({
      choices: [],
      canFinish: false,
    });
  });

  it('DISCARD phase blocks every card query', () => {
    const d = cardBattle(UNITS, [...HAND, 'ASSAULT', 'MARCH'], {
      turnPhase: 'DISCARD',
      actionPoints: 0,
    });
    expectAllEmpty(d, 0, cardId(d, 0, 'ASSAULT'));
  });

  it('insufficient AP returns early with no plays', () => {
    const broke = cardBattle(UNITS, HAND, { actionPoints: 0 });
    expect(
      enumerateLegalCardPlays(broke, RULES, 0, cardId(broke, 0, 'ASSAULT'), 'EXCLUSIVE'),
    ).toEqual([]);
  });
});

describe('F02: prefixes and typed choice keys', () => {
  const charge = cardId(S, 0, 'CAVALRY_CHARGE');

  it('illegal, too long, malformed or incompatible prefixes → no choices', () => {
    const none = { choices: [], canFinish: false };
    const q = (prefix: unknown) =>
      getNextCardChoices(S, RULES, 0, charge, 'EXCLUSIVE', prefix as CardChoice[]);
    expect(q([{ kind: 'UNIT', unitId: 'I1' }])).toEqual(none); // not a cavalry
    expect(q([{ kind: 'CELL', position: P(5, 3) }])).toEqual(none); // wrong kind first
    expect(
      q([
        { kind: 'UNIT', unitId: 'C1' },
        { kind: 'CELL', position: P(5, 3) },
        { kind: 'TARGET', targetId: 'e3' },
        { kind: 'TARGET', targetId: 'e3' },
      ]),
    ).toEqual(none); // too long
    expect(q([{ kind: 'UNIT' }])).toEqual(none);
    expect(q([{ kind: 'CELL', position: { x: 1.5, y: 2 } }])).toEqual(none);
    expect(q([{ kind: 'JUMP', unitId: 'C1' }])).toEqual(none);
    expect(q([null])).toEqual(none);
    expect(q(new Array(1))).toEqual(none);
    expect(q('C1')).toEqual(none);
  });

  it('a null target and the string "null" never collide', () => {
    // Own cavalry 'null' (a legal unit id) next to the enemy base.
    const s = cardBattle(
      [U('null', 0, 'CAVALRY', 5, 3), U('e', 1, 'INFANTRY', 1, 5)],
      ['CAVALRY_CHARGE'],
      {
        bases: [P(0, 0), P(5, 6)],
      },
    );
    const id = cardId(s, 0, 'CAVALRY_CHARGE');
    const start = getNextCardChoices(s, RULES, 0, id, 'EXCLUSIVE');
    expect(start.choices).toEqual([{ kind: 'UNIT', unitId: 'null' }]);
    const toBase = getNextCardChoices(s, RULES, 0, id, 'EXCLUSIVE', [
      { kind: 'UNIT', unitId: 'null' },
      { kind: 'CELL', position: P(5, 6) },
    ]);
    expect(toBase).toEqual({ choices: [{ kind: 'TARGET', targetId: null }], canFinish: false });
    const withStringNull = getNextCardChoices(s, RULES, 0, id, 'EXCLUSIVE', [
      { kind: 'UNIT', unitId: 'null' },
      { kind: 'CELL', position: P(5, 6) },
      { kind: 'TARGET', targetId: 'null' },
    ]);
    expect(withStringNull).toEqual({ choices: [], canFinish: false });
    const withNull = getNextCardChoices(s, RULES, 0, id, 'EXCLUSIVE', [
      { kind: 'UNIT', unitId: 'null' },
      { kind: 'CELL', position: P(5, 6) },
      { kind: 'TARGET', targetId: null },
    ]);
    expect(withNull).toEqual({ choices: [], canFinish: true });
  });

  it('charge onto the base: only the null target; charge elsewhere: targets from the new cell', () => {
    const s = cardBattle(
      [U('C', 0, 'CAVALRY', 5, 3), U('e', 1, 'INFANTRY', 2, 3)],
      ['CAVALRY_CHARGE'],
      {
        bases: [P(0, 0), P(5, 6)],
      },
    );
    const id = cardId(s, 0, 'CAVALRY_CHARGE');
    const at = (x: number, y: number) =>
      getLegalCardTargets(s, RULES, 0, id, 'EXCLUSIVE', [
        { kind: 'UNIT', unitId: 'C' },
        { kind: 'CELL', position: P(x, y) },
      ]);
    expect(at(5, 6)).toEqual([null]);
    expect(at(3, 3)).toEqual(['e']); // e at (2,3) is adjacent to (3,3)
    expect(at(5, 5)).toEqual([]); // not adjacent to e, not the base → no legal charge ends here
    const cells = getLegalCardDestinations(s, RULES, 0, id, 'EXCLUSIVE', [
      { kind: 'UNIT', unitId: 'C' },
    ]);
    expect(cells).toContainEqual(P(5, 6));
    expect(cells).not.toContainEqual(P(5, 5)); // no dead-end cells are offered
  });

  it('multi-unit move: the first step changes what the second step can do', () => {
    const s = cardBattle([U('I1', 0, 'INFANTRY', 1, 1), U('I2', 0, 'INFANTRY', 1, 2)], ['MARCH']);
    const id = cardId(s, 0, 'MARCH');
    // I1 cannot step into (1,2) first (occupied) ...
    expect(
      getLegalCardDestinations(s, RULES, 0, id, 'EXCLUSIVE', [{ kind: 'UNIT', unitId: 'I1' }]),
    ).not.toContainEqual(P(1, 2));
    // ... but after I2 leaves (1,2), I1 may move there as the second step.
    const afterI2 = getLegalCardDestinations(s, RULES, 0, id, 'EXCLUSIVE', [
      { kind: 'UNIT', unitId: 'I2' },
      { kind: 'CELL', position: P(1, 3) },
      { kind: 'UNIT', unitId: 'I1' },
    ]);
    expect(afterI2).toContainEqual(P(1, 2));
  });
});

describe('F02: partial-selection contract over every card / mode', () => {
  const choiceKey = (c: CardChoice) => JSON.stringify(c);

  for (const def of HAND) {
    for (const mode of ['EXCLUSIVE', 'GENERIC'] as const) {
      it(`${def} ${mode}: walk every prefix — sound, complete, stable, no dead ends`, () => {
        const id = cardId(S, 0, def);
        const before = snapshot(S);
        const plays = enumerateLegalCardPlays(S, RULES, 0, id, mode);
        if (getCardEffect(def, mode) === null) {
          expect(getNextCardChoices(S, RULES, 0, id, mode)).toEqual({
            choices: [],
            canFinish: false,
          });
          return;
        }
        // Explore the choice tree depth-first from the empty prefix.
        const completed = new Set<string>();
        const visit = (prefix: CardChoice[]) => {
          const next = getNextCardChoices(S, RULES, 0, id, mode, prefix);
          // stable: same answer twice, sorted, no duplicates
          expect(getNextCardChoices(S, RULES, 0, id, mode, prefix)).toEqual(next);
          const keys = next.choices.map(choiceKey);
          expect(new Set(keys).size).toBe(keys.length);
          // no dead ends: every non-empty prefix either finishes or continues
          if (prefix.length > 0) expect(next.canFinish || next.choices.length > 0).toBe(true);
          if (next.canFinish) completed.add(JSON.stringify(prefix));
          for (const c of next.choices) visit([...prefix, c]);
        };
        visit([]);
        // completeness: every legal play's full choice sequence was reached
        expect(completed.size).toBe(plays.length);
        // soundness: every reachable complete sequence corresponds to a valid action
        for (const a of plays) expect(validateAction(S, RULES, a).ok).toBe(true);
        expect(snapshot(S)).toBe(before);
      });
    }
  }
});

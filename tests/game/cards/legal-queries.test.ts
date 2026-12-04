/**
 * Section H — legal card queries: soundness and completeness against
 * validateAction (independent brute-force oracle), partial selection.
 */
import { describe, expect, it } from 'vitest';
import {
  getAvailableCardModes,
  getLegalCardDestinations,
  getLegalCardTargets,
  getNextCardChoices,
  getPlayableCards,
  validateAction,
  type GameState,
} from '../../../src/game';
import { getCardEffect } from '../../../src/game/cards/card-registry';
import { enumerateLegalCardPlays } from '../../../src/game/cards/legal-card-actions';
import type { CardId } from '../../../src/game/config/ruleset';
import type { CardMode } from '../../../src/game/domain/card';
import type { Position } from '../../../src/game/domain/position';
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
  U('A2', 0, 'ARCHER', 4, 1),
  U('C1', 0, 'CAVALRY', 5, 2),
  U('e1', 1, 'INFANTRY', 2, 3),
  U('e2', 1, 'ARCHER', 4, 4),
  U('e3', 1, 'CAVALRY', 6, 3),
];
const HANDS: CardId[][] = [
  ['ASSAULT', 'HEAVY_STRIKE', 'PINCER', 'MOBILIZE', 'MARCH'],
  ['GALLOP', 'REPOSITION', 'ARROW_VOLLEY', 'CAVALRY_CHARGE', 'FORTIFY'],
];

/** Every combination of ids/cells the schema allows (incl. ghosts and off-board cells). */
function oracleParams(state: GameState, def: CardId, mode: CardMode): unknown[] {
  const effect = getCardEffect(def, mode);
  if (effect === null) return [];
  const ids = [...state.units.map((u) => u.id), 'ghost'];
  const cells: Position[] = [P(-1, 0), P(7, 3)];
  for (let y = 0; y < RULES.board.height; y += 1)
    for (let x = 0; x < RULES.board.width; x += 1) cells.push(P(x, y));
  const moves = ids.flatMap((unitId) => cells.map((destination) => ({ unitId, destination })));
  const attacks = ids.flatMap((attackerId) => ids.map((targetId) => ({ attackerId, targetId })));
  switch (effect.kind) {
    case 'BONUS_ATTACK':
      return attacks;
    case 'PINCER':
      return ids.flatMap((a) =>
        ids.flatMap((b) => ids.map((targetId) => ({ attackerIds: [a, b], targetId }))),
      );
    case 'NORMAL_MOVE':
    case 'TYPED_MOVE':
      return moves;
    case 'MULTI_MOVE': {
      const singles = moves.map((m) => ({ moves: [m] }));
      // [m1, m2] can only be legal if [m1] alone is legal (checked separately below).
      const legalFirst = moves.filter(
        (m) => validateAction(state, RULES, play(state, def, mode, { moves: [m] })).ok,
      );
      return [...singles, ...legalFirst.flatMap((m1) => moves.map((m2) => ({ moves: [m1, m2] })))];
    }
    case 'VOLLEY':
      return [
        ...attacks.map((a) => ({ attacks: [a] })),
        ...attacks.flatMap((a) => attacks.map((b) => ({ attacks: [a, b] }))),
      ];
    case 'CHARGE':
      return moves.flatMap((m) => [null, ...ids].map((targetId) => ({ ...m, targetId })));
    case 'SHIELD':
      return ids.map((unitId) => ({ unitId }));
    default:
      return [];
  }
}
function play(state: GameState, def: CardId, mode: CardMode, params: unknown) {
  return { type: 'PLAY_CARD', seat: 0, cardInstanceId: cardId(state, 0, def), mode, params };
}
const key = (v: unknown) => JSON.stringify(v);

describe('enumerateLegalCardPlays: soundness and completeness', () => {
  for (const hand of HANDS) {
    for (const def of hand) {
      for (const mode of ['EXCLUSIVE', 'GENERIC'] as const) {
        it(`${def} ${mode}`, () => {
          const s = cardBattle(UNITS, hand);
          const before = snapshot(s);
          const listed = enumerateLegalCardPlays(s, RULES, 0, cardId(s, 0, def), mode);
          // soundness
          for (const a of listed) expect(validateAction(s, RULES, a).ok, key(a.params)).toBe(true);
          // completeness (independent oracle)
          const oracle = oracleParams(s, def, mode)
            .filter((p) => validateAction(s, RULES, play(s, def, mode, p)).ok)
            .map(key)
            .sort();
          expect(listed.map((a) => key(a.params)).sort()).toEqual(oracle);
          expect(new Set(oracle).size).toBe(oracle.length);
          expect(snapshot(s)).toBe(before);
          if (getCardEffect(def, mode) === null) expect(listed).toEqual([]);
        });
      }
    }
  }

  it('a legal 2-step MULTI_MOVE always has a legal first step alone (oracle premise)', () => {
    const s = cardBattle(UNITS, ['MARCH']);
    for (const a of enumerateLegalCardPlays(s, RULES, 0, cardId(s, 0, 'MARCH'), 'EXCLUSIVE')) {
      const moves = (a.params as { moves: unknown[] }).moves;
      expect(validateAction(s, RULES, { ...a, params: { moves: [moves[0]] } }).ok).toBe(true);
    }
  });
});

describe('modes, playable cards and partial selection', () => {
  it('getAvailableCardModes / getPlayableCards', () => {
    const s = cardBattle(UNITS, HANDS[1] as CardId[]);
    expect(getAvailableCardModes(s, RULES, 0, cardId(s, 0, 'ARROW_VOLLEY'))).toEqual([
      { mode: 'EXCLUSIVE', action: 'PLAY_CARD' },
      { mode: 'GENERIC', action: 'TACTICAL_CONVERSION' },
    ]);
    expect(getAvailableCardModes(s, RULES, 0, cardId(s, 0, 'FORTIFY'))).toEqual([
      { mode: 'EXCLUSIVE', action: 'PLAY_CARD' },
      { mode: 'GENERIC', action: 'PLAY_CARD' },
    ]);
    expect(getPlayableCards(s, RULES, 0).map((c) => c.definitionId)).toEqual(HANDS[1]);
    // 0 AP: only the conversion remains
    const broke = cardBattle(UNITS, HANDS[1] as CardId[], { actionPoints: 0 });
    expect(getPlayableCards(broke, RULES, 0).map((c) => c.definitionId)).toEqual([
      'ARROW_VOLLEY',
      'CAVALRY_CHARGE',
    ]);
    // not your turn / opponent's hand / unknown card → nothing
    expect(getPlayableCards(s, RULES, 1)).toEqual([]);
    expect(getAvailableCardModes(s, RULES, 0, 'nope')).toEqual([]);
    expect(getLegalCardTargets(s, RULES, 0, 'nope', 'EXCLUSIVE')).toEqual([]);
  });

  it('CAVALRY_CHARGE: targets are computed from the chosen post-move cell', () => {
    const s = cardBattle(UNITS, ['CAVALRY_CHARGE']);
    const id = cardId(s, 0, 'CAVALRY_CHARGE');
    expect(getLegalCardTargets(s, RULES, 0, id, 'EXCLUSIVE')).toEqual(['C1']);
    const cells = getLegalCardDestinations(s, RULES, 0, id, 'EXCLUSIVE', [
      { kind: 'UNIT', unitId: 'C1' },
    ]);
    expect(cells).toContainEqual(P(5, 3)); // next to e3 (6,3)
    const prefix = [
      { kind: 'UNIT', unitId: 'C1' },
      { kind: 'CELL', position: P(5, 3) },
    ] as const;
    expect(getLegalCardTargets(s, RULES, 0, id, 'EXCLUSIVE', prefix)).toEqual(['e3']);
    const done = getNextCardChoices(s, RULES, 0, id, 'EXCLUSIVE', [
      ...prefix,
      { kind: 'TARGET', targetId: 'e3' },
    ]);
    expect(done).toEqual({ choices: [], canFinish: true });
  });

  it('MARCH: after one step the player may finish or pick a second infantry', () => {
    const s = cardBattle(UNITS, ['MARCH']);
    const id = cardId(s, 0, 'MARCH');
    const next = getNextCardChoices(s, RULES, 0, id, 'EXCLUSIVE', [
      { kind: 'UNIT', unitId: 'I2' },
      { kind: 'CELL', position: P(3, 3) },
    ]);
    expect(next.canFinish).toBe(true);
    expect(next.choices).toEqual([{ kind: 'UNIT', unitId: 'I1' }]);
  });

  it('invalid states give empty query results', () => {
    const s = cardBattle(UNITS, ['ASSAULT']);
    const broken: GameState = { ...s, turn: { ...s.turn, actionPoints: 99 } };
    expect(getPlayableCards(broken, RULES, 0)).toEqual([]);
    expect(
      enumerateLegalCardPlays(broken, RULES, 0, must(s.players[0].hand[0]).id, 'EXCLUSIVE'),
    ).toEqual([]);
  });
});

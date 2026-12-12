import { expect } from 'vitest';
import type { Position } from '../../../src/game/domain/position';
import { choiceKey, type CardChoiceV2 } from '../../../src/game/v2/legal/choices';
import type { LegalPlayV2 } from '../../../src/game/v2/legal/enumerate';
import { nextChoicesV2 } from '../../../src/game/v2/legal/next-choices';
import type { Seat, Unit, UnitType } from '../../../src/game/domain/unit';
import type { CardIdV2 } from '../../../src/game/v2/config/card-ids';
import { V2_ADVANCED_TEST, V2_CORE_TEST, V2_DEFENSE_TEST } from '../../../src/game/v2/config/decks';
import { V2_0 } from '../../../src/game/v2/config/v2.0';
import { getCardDefinitionV2 } from '../../../src/game/v2/cards/registry';
import type { CardParamsV2, PlayCardV2 } from '../../../src/game/v2/domain/action';
import type { CardInstanceV2, GameStateV2, PlayerStateV2 } from '../../../src/game/v2/domain/state';
import {
  applyActionV2,
  checkPlayCardV2,
  createBattleV2,
  resolvePlayCardV2,
  type BattleSetupV2,
  type ResultV2,
} from '../../../src/game/v2/engine/apply';

export const R = V2_0;

export const unit = (
  id: string,
  owner: Seat,
  type: UnitType,
  x: number,
  y: number,
  hp?: number,
): Unit => ({
  id,
  owner,
  type,
  position: { x, y },
  hp: hp ?? R.units[type].hp,
  maxHp: R.units[type].hp,
  shield: 0,
});

/** A legal deployment: kings on their bases, a mixed army per seat. */
export function standardSetup(seed = 12345, firstSeat: Seat = 0): BattleSetupV2 {
  return {
    matchId: 'm-v2',
    seed,
    firstSeat,
    bases: [
      { x: 3, y: 0 },
      { x: 3, y: 6 },
    ],
    units: [
      unit('K0', 0, 'KING', 3, 0),
      unit('I0', 0, 'INFANTRY', 3, 1),
      unit('A0', 0, 'ARCHER', 1, 0),
      unit('C0', 0, 'CAVALRY', 5, 1),
      unit('K1', 1, 'KING', 3, 6),
      unit('I1', 1, 'INFANTRY', 3, 5),
      unit('A1', 1, 'ARCHER', 1, 6),
      unit('C1', 1, 'CAVALRY', 5, 5),
    ],
  };
}

export function battle(setup: BattleSetupV2 = standardSetup()): GameStateV2 {
  const r = createBattleV2(R, setup, { deck: V2_CORE_TEST });
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
}

export function must<T>(v: T | undefined | null): T {
  if (v === undefined || v === null) throw new Error('expected a value');
  return v;
}

export const thaw = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const setPlayer = (s: GameStateV2, seat: Seat, p: PlayerStateV2): GameStateV2 => ({
  ...s,
  players: seat === 0 ? [p, s.players[1]] : [s.players[0], p],
});

/**
 * Replace the board (positions / HP free; the engine validates on commit). The fixture is
 * treated as the battle's starting board: a seat that has only its king is an initial
 * King-only army (exempt from the lone-king countdown, OD-21), so the lone-king invariant
 * (V2-B.1 F05) holds for the fixture itself.
 */
export const withUnits = (s: GameStateV2, units: Unit[]): GameStateV2 => {
  const lone = (seat: Seat) => !units.some((u) => u.owner === seat && u.type !== 'KING');
  return { ...s, units, loneKing: { exempt: [lone(0), lone(1)], deadline: [null, null] } };
};

/**
 * Rearrange a seat's 30 cards: `hand` kinds (first free instance of each), then `deckTop`
 * kinds on top of the deck, the rest below; `discard` kinds go to the discard pile.
 */
export function arrange(
  s: GameStateV2,
  seat: Seat,
  opts: { hand?: CardIdV2[]; deckTop?: CardIdV2[]; discard?: CardIdV2[]; deckOnly?: CardIdV2[] },
): GameStateV2 {
  const p = s.players[seat];
  const pool: CardInstanceV2[] = [...p.hand, ...p.deck, ...p.discardPile];
  const take = (kind: CardIdV2): CardInstanceV2 => {
    const i = pool.findIndex((c) => c.definitionId === kind);
    if (i < 0) throw new Error(`no ${kind} left`);
    return pool.splice(i, 1)[0] as CardInstanceV2;
  };
  const hand = (opts.hand ?? []).map(take);
  const top = (opts.deckTop ?? []).map(take);
  const discard = (opts.discard ?? []).map(take);
  const deck = opts.deckOnly !== undefined ? opts.deckOnly.map(take) : [...top, ...pool];
  const rest = opts.deckOnly !== undefined ? pool : [];
  return setPlayer(s, seat, { ...p, hand, deck, discardPile: [...discard, ...rest] });
}

export function withAP(s: GameStateV2, seat: Seat, ap: number, own = ap): GameStateV2 {
  const p = s.players[seat];
  return setPlayer(s, seat, { ...p, ownTurnNumber: own, maxAP: Math.min(own, 10), currentAP: ap });
}

export const handCard = (s: GameStateV2, seat: Seat, kind: CardIdV2): CardInstanceV2 => {
  const c = s.players[seat].hand.find((x) => x.definitionId === kind);
  if (c === undefined) throw new Error(`no ${kind} in hand`);
  return c;
};

export const play = (s: GameStateV2, seat: Seat, kind: CardIdV2, params: unknown): PlayCardV2 =>
  ({ type: 'PLAY_CARD', seat, cardInstanceId: handCard(s, seat, kind).id, params }) as PlayCardV2;

export function apply(s: GameStateV2, input: unknown): GameStateV2 {
  const r = applyActionV2(s, R, input);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.state;
}

export function reject(s: GameStateV2, input: unknown): string {
  const before = JSON.stringify(s);
  const r: ResultV2 = applyActionV2(s, R, input);
  if (r.ok) throw new Error('expected a rejection');
  if (JSON.stringify(s) !== before) throw new Error('state mutated by a rejection');
  return r.error.code;
}

export const at = (s: GameStateV2, id: string): Position | undefined =>
  s.units.find((u) => u.id === id)?.position;
export const hpOf = (s: GameStateV2, id: string): number | undefined =>
  s.units.find((u) => u.id === id)?.hp;
export const endTurn = (s: GameStateV2) => apply(s, { type: 'END_TURN', seat: s.turn.activeSeat });

// ------------------------------------------------------------------------------- F07 helpers
/** Brute-force reference: every schema-shaped candidate through the resolver / precheck. */
export function bruteForce(s: GameStateV2, seat: 0 | 1): { plays: string[]; calls: number } {
  const own = s.units.filter((u) => u.owner === seat).map((u) => u.id);
  const enemy = s.units.filter((u) => u.owner !== seat).map((u) => u.id);
  const cells: Position[] = [];
  for (let y = 0; y < 7; y += 1) for (let x = 0; x < 7; x += 1) cells.push({ x, y });
  const out: string[] = [];
  let calls = 0;
  const seen = new Set<string>();
  for (const card of s.players[seat].hand) {
    if (seen.has(card.definitionId)) continue;
    seen.add(card.definitionId);
    const def = must(getCardDefinitionV2(card.definitionId));
    const params: CardParamsV2[] = [];
    if (def.schema === 'UNIT_MOVE')
      for (const u of own) for (const d of cells) params.push({ unitId: u, destination: d });
    if (def.schema === 'UNIT_ATTACK')
      for (const a of own) for (const t of enemy) params.push({ attackerId: a, targetId: t });
    if (def.schema === 'PINCER')
      for (const a1 of own)
        for (const t of enemy) {
          params.push({ attackerIds: [a1], targetId: t });
          for (const a2 of own) if (a2 !== a1) params.push({ attackerIds: [a1, a2], targetId: t });
        }
    if (def.schema === 'MOVE_THEN_ATTACK')
      for (const u of own)
        for (const d of cells) {
          params.push({ unitId: u, destination: d, targetId: null });
          for (const t of enemy) params.push({ unitId: u, destination: d, targetId: t });
        }
    if (def.schema === 'UNIT') for (const u of own) params.push({ unitId: u });
    if (def.schema === 'NONE') params.push({});
    for (const p of params) {
      const a: PlayCardV2 = {
        type: 'PLAY_CARD',
        seat,
        cardInstanceId: card.id,
        params: p,
        expectedStateVersion: s.stateVersion,
      };
      calls += 1;
      const ok =
        def.preview === 'HIDDEN' ? checkPlayCardV2(s, a).ok : resolvePlayCardV2(s, R, a).ok;
      if (ok) out.push(JSON.stringify(a));
    }
  }
  return { plays: out, calls };
}

/** Seven units per side (budget 20) in contact, with many playable cards. */
export function sevenVsSeven(): GameStateV2 {
  let s = withUnits(battle(), [
    unit('K0', 0, 'KING', 3, 0),
    unit('I0', 0, 'INFANTRY', 2, 2),
    unit('I2', 0, 'INFANTRY', 4, 2),
    unit('A0', 0, 'ARCHER', 1, 1),
    unit('A2', 0, 'ARCHER', 5, 1),
    unit('C0', 0, 'CAVALRY', 0, 3),
    unit('C2', 0, 'CAVALRY', 6, 3),
    unit('K1', 1, 'KING', 3, 6),
    unit('I1', 1, 'INFANTRY', 2, 3),
    unit('I3', 1, 'INFANTRY', 4, 4),
    unit('A1', 1, 'ARCHER', 1, 5),
    unit('A3', 1, 'ARCHER', 5, 5),
    unit('C1', 1, 'CAVALRY', 3, 3, 1),
    unit('C3', 1, 'CAVALRY', 6, 5),
  ]);
  s = arrange(s, 0, {
    hand: [
      'MOBILIZE',
      'PINCER',
      'FIRST_STRIKE',
      'ATTACK',
      'ASSAULT',
      'GALLOP',
      'RETREAT',
      'MILITARY_ORDER',
    ],
  });
  return withAP(s, 0, 10, 10);
}

// ------------------------------------------------------------------------------- V2-C.1 helpers
/** A battle on the V2-C.1 advanced functional test deck. */
export function advBattle(setup: BattleSetupV2 = standardSetup()): GameStateV2 {
  const r = createBattleV2(R, setup, { deck: V2_ADVANCED_TEST });
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
}

/** `seat` to move with `ap` AP and the given hand on a custom board (advanced deck). */
export function advScene(units: Unit[], hand: CardIdV2[], ap = 10, seat: Seat = 0): GameStateV2 {
  let s = withUnits(advBattle(), units);
  s = arrange(s, seat, { hand });
  s = { ...s, turn: { ...s.turn, activeSeat: seat } };
  return withAP(s, seat, ap, Math.max(Math.min(ap, 10), 1));
}

export const kingsAt = (k0: [number, number] = [3, 0], k1: [number, number] = [3, 6]): Unit[] => [
  unit('K0', 0, 'KING', k0[0], k0[1]),
  unit('K1', 1, 'KING', k1[0], k1[1]),
];

export const withShield = (u: Unit, shield: number): Unit => ({ ...u, shield });

const ALL_CELLS: Position[] = [];
for (let y = 0; y < 7; y += 1) for (let x = 0; x < 7; x += 1) ALL_CELLS.push({ x, y });

/**
 * Brute-force reference for SEQUENCE cards: every raw step (all own units × all 49 cells, or all
 * own units × all original enemies) through the FULL resolver, recursing into a declaration
 * only while it is accepted (and not winning) or rejected as INCOMPLETE. Preorder output.
 */
export function bruteSequence(
  s: GameStateV2,
  seat: Seat,
  card: CardInstanceV2,
): { plays: string[]; calls: number } {
  const def = must(getCardDefinitionV2(card.definitionId));
  const seq = must(def.sequence);
  const own = s.units.filter((u) => u.owner === seat).map((u) => u.id);
  const enemy = s.units.filter((u) => u.owner !== seat).map((u) => u.id);
  const out: string[] = [];
  let calls = 0;
  const act = (params: unknown): PlayCardV2 =>
    ({
      type: 'PLAY_CARD',
      seat,
      cardInstanceId: card.id,
      params,
      expectedStateVersion: s.stateVersion,
    }) as PlayCardV2;
  const visit = (prefix: unknown[]): void => {
    if (prefix.length >= seq.maxSteps) return;
    const raw: unknown[] = [];
    if (def.schema === 'MULTI_MOVE')
      for (const u of own) for (const d of ALL_CELLS) raw.push({ unitId: u, destination: d });
    if (def.schema === 'MULTI_ATTACK')
      for (const a of own) for (const t of enemy) raw.push({ attackerId: a, targetId: t });
    if (def.schema === 'DOUBLE_MOVE') {
      if (prefix.length === 0) for (const u of own) for (const d of ALL_CELLS) raw.push([u, d]);
      else for (const d of ALL_CELLS) raw.push([(prefix[0] as [string])[0], d]);
    }
    // V2-C.2 same-unit cards: step 1 = [unit, target]; step 2 = cell (HIT_AND_RUN) / target (CHAIN)
    if (def.schema === 'ATTACK_THEN_MOVE' || def.schema === 'DOUBLE_ATTACK') {
      if (prefix.length === 0) for (const u of own) for (const t of enemy) raw.push([u, t]);
      else if (def.schema === 'ATTACK_THEN_MOVE') for (const d of ALL_CELLS) raw.push(d);
      else for (const t of enemy) raw.push(t);
    }
    for (const st of raw) {
      const steps = [...prefix, st];
      const first = steps[0] as [string, string];
      const params =
        def.schema === 'MULTI_MOVE'
          ? { moves: steps }
          : def.schema === 'MULTI_ATTACK'
            ? { attacks: steps }
            : def.schema === 'ATTACK_THEN_MOVE'
              ? { unitId: first[0], targetId: first[1], destination: steps[1] ?? null }
              : def.schema === 'DOUBLE_ATTACK'
                ? { unitId: first[0], targetIds: [first[1], ...steps.slice(1)] }
                : {
                    unitId: first[0],
                    path: steps.map((x) => (x as [string, Position])[1]),
                  };
      calls += 1;
      const a = act(params);
      const r = resolvePlayCardV2(s, R, a);
      if (r.ok) out.push(JSON.stringify(a));
      const winning = r.ok && r.state.result !== null;
      if ((r.ok && !winning) || (!r.ok && r.error.code === 'INCOMPLETE_DECLARATION')) visit(steps);
    }
  };
  visit([]);
  return { plays: out, calls };
}

// ------------------------------------------------------------------------------- V2-C.2 helpers
/** A battle on the V2-C.2 defense / tactics functional test deck. */
export function defBattle(setup: BattleSetupV2 = standardSetup()): GameStateV2 {
  const r = createBattleV2(R, setup, { deck: V2_DEFENSE_TEST });
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
}

/** Like `advScene`, on the V2-C.2 deck. */
export function defScene(units: Unit[], hand: CardIdV2[], ap = 10, seat: Seat = 0): GameStateV2 {
  let s = withUnits(defBattle(), units);
  s = arrange(s, seat, { hand });
  s = { ...s, turn: { ...s.turn, activeSeat: seat } };
  return withAP(s, seat, ap, Math.max(Math.min(ap, 10), 1));
}

export const withHp = (u: Unit, hp: number): Unit => ({ ...u, hp });

/**
 * Tree check of the step-by-step query against the complete enumeration: for every prefix of
 * every legal declaration, the prefix-driven answer equals the answer filtered from the full
 * listing (next choice keys, canFinish, terminalVictory, declaration).
 */
export function checkQueryTree(
  s: GameStateV2,
  plays: readonly LegalPlayV2[],
  cardId: string,
): number {
  const prefixes = new Map<string, CardChoiceV2[]>([['', []]]);
  for (const p of plays) {
    for (let i = 1; i <= p.choices.length; i += 1) {
      const pre = p.choices.slice(0, i);
      prefixes.set(pre.map(choiceKey).join('|'), pre);
    }
  }
  for (const [key, partial] of prefixes) {
    const got = nextChoicesV2(s, R, { seat: 0, cardInstanceId: cardId, partial });
    const through = plays.filter(
      (p) => p.choices.slice(0, partial.length).map(choiceKey).join('|') === key,
    );
    const exact = through.find((p) => p.choices.length === partial.length);
    const nextKeys = [
      ...new Set(
        through
          .filter((p) => p.choices.length > partial.length)
          .map((p) => choiceKey(must(p.choices[partial.length]))),
      ),
    ].sort();
    expect(got.partialValid).toBe(through.length > 0);
    expect(got.canFinish).toBe(exact !== undefined);
    expect(got.terminalVictory).toBe(exact?.terminalVictory ?? false);
    expect(got.declaration).toEqual(exact?.action.params ?? null);
    expect(got.needsMoreChoices).toBe(got.partialValid && !got.canFinish);
    expect(got.nextOptions.map((o) => choiceKey(o.choice)).sort()).toEqual(nextKeys);
    for (const o of got.nextOptions) {
      const ext = [...partial, o.choice];
      const completes = through.some(
        (p) =>
          p.choices.length === ext.length &&
          p.choices.map(choiceKey).join('|') === ext.map(choiceKey).join('|'),
      );
      expect(o.completesDeclaration).toBe(completes);
    }
  }
  return prefixes.size;
}

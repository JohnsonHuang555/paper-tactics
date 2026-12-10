/**
 * Phase 3A: human-playtest ruleset v1.4-playtest = v1.3 + cavalry BASIC_MOVE 1–2 cells.
 * - the ONLY difference from v1.3 is the cavalry basic movement profile;
 * - v1.3 / v1.2-baseline objects and content hashes are untouched; formal registry unchanged;
 * - the engine (validation + execution), executable-move query, AgentContext, AI decision,
 *   immediate-win detection, PlayerView and replay all honour the same ruleset object;
 * - card movement (normal 1–3, GALLOP 1–4, CAVALRY_CHARGE) and other units are unchanged.
 * NOT a balance test: v1.4-playtest has not been balance-validated.
 */
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  applyMatchAction,
  chooseAgentAction,
  createAgentContext,
  createAgentRandomState,
  DEFAULT_RULESET,
  FORMAL_RULESETS,
  getExecutableMoves,
  getFormalRuleset,
  getLegalCardDestinations,
  getLegalMoves,
  getPlaytestRuleset,
  getShippedRuleset,
  getStrategyConfig,
  PLAYTEST_RULESETS,
  projectPlayerState,
  recordStep,
  replayGame,
  startReplay,
  V1_2_BASELINE,
  V1_3,
  V1_4_PLAYTEST,
  type GameAction,
  type GameState,
  type MatchAction,
  type MatchState,
  type Position,
  type Ruleset,
  type Seat,
} from '../../../src/game';
import { deepFreeze } from '../../../src/game/config/ruleset';
import type { BattleMatchState } from '../../../src/game/domain/match';
import { couldWinImmediately } from '../../../src/game/ai/search/immediate-win';
import { validateMatchState } from '../../../src/game/match/match-validation';
import { deriveFirstSeat } from '../../../src/game/random/prng';
import {
  resolveRuleset,
  rulesetContentHash,
  rulesetDiff,
  rulesetIssues,
} from '../../../src/game/simulator/rulesets';
import { createBattleState, type UnitSpec } from '../../../src/game/testing/fixtures';

/** Pinned content hashes: v1.2-baseline since 1D.2, v1.3 since Phase 1E. */
const V1_2_HASH = '99f6272568eee7162af068612ca9e3bd937c1a849693abaa714a44f907e21e6f';
const V1_3_HASH = '6a4aa5bc2d1f6c3c734ba3c0ebe27e8cd7ffadacaba3ef1c35664256a3ffb76c';

const u = (id: string, owner: Seat, type: UnitSpec['type'], x: number, y: number): UnitSpec => ({
  id,
  owner,
  type,
  x,
  y,
});
const K0 = u('K0', 0, 'KING', 6, 0);
const K1 = u('K1', 1, 'KING', 6, 6);
const key = (p: Position) => `${p.x},${p.y}`;
const sorted = (ps: readonly Position[]) => ps.map(key).sort();

function battle(
  rules: Ruleset,
  units: UnitSpec[],
  extra: Partial<Parameters<typeof createBattleState>[0]> = {},
) {
  return createBattleState({
    rules,
    units: [K0, K1, ...units],
    bases: [
      { x: 6, y: 0 },
      { x: 6, y: 6 },
    ],
    activeSeat: 0,
    turnNumber: 4,
    hands: [[], []],
    ...extra,
  });
}
const basicMoves = (g: GameState, rules: Ruleset, id: string) =>
  sorted(getExecutableMoves(g, rules, 0, id));
const move = (g: GameState, rules: Ruleset, unitId: string, x: number, y: number) =>
  applyAction(g, rules, { type: 'BASIC_MOVE', seat: 0, unitId, destination: { x, y } });

function wrap(g: GameState, rules: Ruleset): BattleMatchState {
  let seed = 1000;
  while (deriveFirstSeat(seed) !== g.firstSeat) seed += 1;
  const m: BattleMatchState = {
    kind: g.phase === 'FINISHED' ? 'FINISHED' : 'BATTLE',
    matchId: 'v14',
    rulesetVersion: g.rulesetVersion,
    engineRandomVersion: g.engineRandomVersion,
    seed,
    revealVersion: 3,
    battle: { ...g, matchId: 'v14', stateVersion: 12 },
  };
  expect(validateMatchState(m, rules)).toEqual([]);
  return deepFreeze(m);
}

describe('v1.4-playtest: identity and registry', () => {
  it('differs from v1.3 ONLY in the cavalry basic movement profile', () => {
    expect(rulesetDiff(V1_3, V1_4_PLAYTEST)).toEqual([
      {
        path: 'units.CAVALRY.movement.basic.id',
        before: 'CAVALRY_LINE_1',
        after: 'CAVALRY_LINE_2',
      },
      { path: 'units.CAVALRY.movement.basic.maxDistance', before: 1, after: 2 },
    ]);
    const basic = V1_4_PLAYTEST.units.CAVALRY.movement.basic;
    expect(basic).toEqual({
      id: 'CAVALRY_LINE_2',
      directions: 'ORTHOGONAL',
      pathMode: 'STRAIGHT_LINE',
      maxDistance: 2,
      zoneOfControlApplies: true,
    });
    const c = V1_4_PLAYTEST.units.CAVALRY;
    expect([c.hp, c.cost, c.baseDamage]).toEqual([3, 4, 1]);
    expect(c.attack).toEqual(V1_3.units.CAVALRY.attack);
    expect(c.movement.normal.maxDistance).toBe(3);
    expect(c.movement.gallop?.maxDistance).toBe(4);
    expect(V1_4_PLAYTEST.turn.basicMoveCost).toBe(1);
    expect(V1_4_PLAYTEST.turn.maxMovesPerUnit).toBe(1);
    expect(V1_4_PLAYTEST.loneKing).toEqual({ mode: 'COUNTDOWN', ownTurns: 5 });
    expect(V1_4_PLAYTEST.cards).toEqual(V1_3.cards);
    expect(Object.isFrozen(V1_4_PLAYTEST.units.CAVALRY.movement.basic)).toBe(true);
    expect(rulesetIssues(V1_4_PLAYTEST)).toEqual([]);
  });

  it('v1.3 and v1.2-baseline are untouched (pinned content hashes, cavalry basic 1)', () => {
    expect(rulesetContentHash(V1_2_BASELINE)).toBe(V1_2_HASH);
    expect(rulesetContentHash(V1_3)).toBe(V1_3_HASH);
    expect(V1_3.units.CAVALRY.movement.basic.maxDistance).toBe(1);
    expect(V1_2_BASELINE.units.CAVALRY.movement.basic.maxDistance).toBe(1);
    expect(rulesetContentHash(V1_4_PLAYTEST)).not.toBe(V1_3_HASH);
  });

  it('is shipped but NOT formal: formal registry and DEFAULT_RULESET are unchanged', () => {
    expect(Object.keys(FORMAL_RULESETS).sort()).toEqual(['v1.2-baseline', 'v1.3']);
    expect(Object.keys(PLAYTEST_RULESETS)).toEqual(['v1.4-playtest']);
    expect(getFormalRuleset('v1.4-playtest')).toBeNull();
    expect(getPlaytestRuleset('v1.4-playtest')).toBe(V1_4_PLAYTEST);
    expect(getPlaytestRuleset('v1.3')).toBeNull();
    expect(getShippedRuleset('v1.4-playtest')).toBe(V1_4_PLAYTEST);
    expect(getShippedRuleset('v1.3')).toBe(V1_3);
    expect(getShippedRuleset('v1.4')).toBeNull();
    expect(getShippedRuleset('hasOwnProperty')).toBeNull();
    expect(DEFAULT_RULESET).toBe(V1_3);
  });

  it('the simulator resolves the shipped object unpatched and refuses patches', () => {
    const r = resolveRuleset({ id: 'v1.4-playtest', patches: [] });
    expect(r.ok && r.ruleset.rules).toBe(V1_4_PLAYTEST);
    const bad = resolveRuleset({ id: 'v1.4-playtest', patches: [{ kind: 'KING_HP', value: 1 }] });
    expect(bad.ok ? [] : bad.issues).toEqual([
      'v1.4-playtest: the playtest ruleset cannot be patched; use an exp- id',
    ]);
  });
});

describe('v1.4-playtest: cavalry BASIC_MOVE (engine)', () => {
  const R = V1_4_PLAYTEST;
  const open = battle(R, [u('C0', 0, 'CAVALRY', 2, 2), u('A1', 1, 'ARCHER', 0, 6)]);

  it('1 cell and 2 cells are legal; executable query = engine acceptance; 1 AP', () => {
    expect(basicMoves(open, R, 'C0')).toEqual(
      ['2,3', '2,4', '2,1', '2,0', '1,2', '0,2', '3,2', '4,2'].sort(),
    );
    for (const [x, y] of [
      [2, 3],
      [2, 4],
      [4, 2],
      [0, 2],
    ] as const) {
      const r = move(open, R, 'C0', x, y);
      expect(r.ok, `${x},${y}`).toBe(true);
      if (r.ok) {
        expect(r.state.turn.actionPoints).toBe(open.turn.actionPoints - 1);
        expect(r.state.units.find((v) => v.id === 'C0')?.position).toEqual({ x, y });
      }
    }
    // the generic query and the executable query agree
    expect(sorted(getLegalMoves(open, R, 'C0'))).toEqual(basicMoves(open, R, 'C0'));
  });

  it('rejects 3 cells, diagonal and turning (L-shaped) destinations', () => {
    for (const [x, y] of [
      [2, 5],
      [5, 2],
      [3, 3],
      [1, 1],
      [3, 4],
      [4, 3],
    ] as const) {
      const r = move(open, R, 'C0', x, y);
      expect(r.ok, `${x},${y}`).toBe(false);
      expect(r.state).toBe(open); // rejected: same state object, nothing consumed
    }
  });

  it('one move per turn: the cavalry cannot move again after a 2-cell move', () => {
    const r = move(open, R, 'C0', 2, 4);
    if (!r.ok) throw new Error(r.error.message);
    expect(getExecutableMoves(r.state, R, 0, 'C0')).toEqual([]);
    expect(move(r.state, R, 'C0', 2, 5).ok).toBe(false);
  });

  it('first cell blocked (own unit): nothing in that direction; second cell blocked (enemy): 1 only', () => {
    const g = battle(R, [
      u('C0', 0, 'CAVALRY', 2, 2),
      u('I0', 0, 'INFANTRY', 2, 3),
      u('A1', 1, 'ARCHER', 4, 2),
    ]);
    const m = basicMoves(g, R, 'C0');
    expect(m).not.toContain('2,3');
    expect(m).not.toContain('2,4'); // cannot jump over the own infantry
    expect(m).toContain('3,2');
    expect(m).not.toContain('4,2');
    expect(m).not.toContain('5,2'); // cannot pass the enemy archer
    expect(move(g, R, 'C0', 2, 4).ok).toBe(false);
    expect(move(g, R, 'C0', 5, 2).ok).toBe(false);
  });

  it('first cell in enemy infantry ZoC: stops there, the second cell is illegal', () => {
    const g = battle(R, [u('C0', 0, 'CAVALRY', 2, 2), u('I1', 1, 'INFANTRY', 3, 3)]);
    const m = basicMoves(g, R, 'C0');
    expect(m).toContain('2,3');
    expect(m).not.toContain('2,4');
    expect(move(g, R, 'C0', 2, 4).ok).toBe(false);
    expect(move(g, R, 'C0', 2, 3).ok).toBe(true);
  });

  it('second cell in enemy infantry ZoC: may end there', () => {
    const g = battle(R, [u('C0', 0, 'CAVALRY', 2, 2), u('I1', 1, 'INFANTRY', 3, 4)]);
    const m = basicMoves(g, R, 'C0');
    expect(m).toEqual(expect.arrayContaining(['2,3', '2,4']));
    expect(move(g, R, 'C0', 2, 4).ok).toBe(true);
  });

  it('a 2-cell basic move captures the empty enemy base (immediate win)', () => {
    const g = createBattleState({
      rules: R,
      units: [u('K0', 0, 'KING', 0, 0), u('K1', 1, 'KING', 0, 6), u('C0', 0, 'CAVALRY', 6, 4)],
      bases: [
        { x: 0, y: 0 },
        { x: 6, y: 6 },
      ],
      activeSeat: 0,
      turnNumber: 4,
      hands: [[], []],
    });
    const r = move(g, R, 'C0', 6, 6);
    expect(r.ok && r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
    // the same board under v1.3: one cell only, no win
    const g13 = createBattleState({
      rules: V1_3,
      units: [u('K0', 0, 'KING', 0, 0), u('K1', 1, 'KING', 0, 6), u('C0', 0, 'CAVALRY', 6, 4)],
      bases: [
        { x: 0, y: 0 },
        { x: 6, y: 6 },
      ],
      activeSeat: 0,
      turnNumber: 4,
      hands: [[], []],
    });
    expect(move(g13, V1_3, 'C0', 6, 6).ok).toBe(false);
  });

  it('normal attack after a 2-cell move (counter bonus vs archer applies)', () => {
    const g = battle(R, [u('C0', 0, 'CAVALRY', 1, 1), u('A1', 1, 'ARCHER', 1, 4)]);
    const m = move(g, R, 'C0', 1, 3);
    if (!m.ok) throw new Error(m.error.message);
    const a = applyAction(m.state, R, {
      type: 'BASIC_ATTACK',
      seat: 0,
      unitId: 'C0',
      targetId: 'A1',
    });
    expect(a.ok).toBe(true);
    if (a.ok) {
      expect(a.state.units.find((v) => v.id === 'A1')).toBeUndefined(); // 1 + 1 counter = 2 = archer HP
      expect(a.state.turn.actionPoints).toBe(0);
    }
  });

  it('v1.3 keeps 1 cell on the same boards', () => {
    const g = battle(V1_3, [u('C0', 0, 'CAVALRY', 2, 2), u('A1', 1, 'ARCHER', 0, 6)]);
    expect(basicMoves(g, V1_3, 'C0')).toEqual(['2,3', '2,1', '1,2', '3,2'].sort());
    expect(move(g, V1_3, 'C0', 2, 4).ok).toBe(false);
  });
});

describe('v1.4-playtest: everything else is unchanged', () => {
  const units = [
    u('C0', 0, 'CAVALRY', 2, 2),
    u('I0', 0, 'INFANTRY', 4, 1),
    u('A0', 0, 'ARCHER', 0, 1),
    u('C1', 1, 'CAVALRY', 4, 4),
    u('I1', 1, 'INFANTRY', 1, 4),
    u('A1', 1, 'ARCHER', 5, 5),
  ];
  const g13 = battle(V1_3, units, {
    hands: [['GALLOP', 'MOBILIZE', 'CAVALRY_CHARGE', 'MARCH'], []],
  });
  const g14 = battle(V1_4_PLAYTEST, units, {
    hands: [['GALLOP', 'MOBILIZE', 'CAVALRY_CHARGE', 'MARCH'], []],
  });

  it('king, infantry and archer basic moves are identical', () => {
    for (const id of ['K0', 'I0', 'A0']) {
      expect(basicMoves(g14, V1_4_PLAYTEST, id), id).toEqual(basicMoves(g13, V1_3, id));
    }
  });

  it('card movement (MOBILIZE 1–3, GALLOP 1–4, CAVALRY_CHARGE) is identical', () => {
    for (const card of g14.players[0].hand) {
      for (const mode of ['EXCLUSIVE', 'GENERIC'] as const) {
        const a = getLegalCardDestinations(g14, V1_4_PLAYTEST, 0, card.id, mode, [
          { kind: 'UNIT', unitId: 'C0' },
        ]);
        const b = getLegalCardDestinations(g13, V1_3, 0, card.id, mode, [
          { kind: 'UNIT', unitId: 'C0' },
        ]);
        expect(sorted(a), `${card.definitionId}/${mode}`).toEqual(sorted(b));
      }
    }
    const gallop = g14.players[0].hand.find((c) => c.definitionId === 'GALLOP');
    if (gallop === undefined) throw new Error('fixture');
    const far = getLegalCardDestinations(g14, V1_4_PLAYTEST, 0, gallop.id, 'EXCLUSIVE', [
      { kind: 'UNIT', unitId: 'C0' },
    ]);
    expect(sorted(far)).toContain('6,2'); // 4 cells east
    expect(sorted(far)).toContain('2,4'); // north: stops on the enemy infantry ZoC cell…
    expect(sorted(far)).not.toContain('2,5'); // …and cannot go past it
  });
});

describe('v1.4-playtest: AgentContext, AI, immediate win, PlayerView', () => {
  const R = V1_4_PLAYTEST;

  it('AgentContext lists 2-cell moves and every listed action is accepted by the match engine', () => {
    const m = wrap(battle(R, [u('C0', 0, 'CAVALRY', 2, 2), u('I1', 1, 'INFANTRY', 4, 5)]), R);
    const c = createAgentContext(m, R, 0);
    if (!c.ok) throw new Error(c.error.code);
    const cav = c.context.legalActions
      .filter((a): a is Extract<MatchAction, { type: 'BASIC_MOVE' }> => a.type === 'BASIC_MOVE')
      .filter((a) => a.unitId === 'C0')
      .map((a) => key(a.destination))
      .sort();
    expect(cav).toEqual(basicMoves(m.battle, R, 'C0'));
    expect(cav).toContain('2,4');
    for (const a of c.context.legalActions) {
      expect(applyMatchAction(m, R, a).ok, JSON.stringify(a)).toBe(true);
    }
    // under v1.3 the same context (as a v1.3 match) never offers 2 cells
    const m13 = wrap(
      battle(V1_3, [u('C0', 0, 'CAVALRY', 2, 2), u('I1', 1, 'INFANTRY', 4, 5)]),
      V1_3,
    );
    const c13 = createAgentContext(m13, V1_3, 0);
    expect(
      c13.ok &&
        c13.context.legalActions.some(
          (a) => a.type === 'BASIC_MOVE' && a.unitId === 'C0' && a.destination.y === 4,
        ),
    ).toBe(false);
  });

  it('a ruleset mismatch is refused (no silent ruleset switch)', () => {
    const m = wrap(battle(R, [u('C0', 0, 'CAVALRY', 2, 2)]), R);
    expect(createAgentContext(m, V1_3, 0).ok).toBe(false);
    expect(applyMatchAction(m, V1_3, { type: 'END_TURN', seat: 0 }).ok).toBe(false);
  });

  it('immediate-win detection: the AI takes the 2-cell base capture (BASELINE_1D1B)', () => {
    const g = createBattleState({
      rules: R,
      units: [
        u('K0', 0, 'KING', 0, 0),
        u('K1', 1, 'KING', 0, 6),
        u('C0', 0, 'CAVALRY', 6, 4),
        u('I1', 1, 'INFANTRY', 2, 5),
      ],
      bases: [
        { x: 0, y: 0 },
        { x: 6, y: 6 },
      ],
      activeSeat: 0,
      turnNumber: 6,
      hands: [['ASSAULT'], []],
    });
    const m = wrap(g, R);
    const winning: GameAction = {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'C0',
      destination: { x: 6, y: 6 },
    };
    expect(couldWinImmediately(winning, 'K1', { x: 6, y: 6 })).toBe(true);
    const c = createAgentContext(m, R, 0);
    if (!c.ok) throw new Error(c.error.code);
    const d = chooseAgentAction({
      context: c.context,
      rules: R,
      randomState: createAgentRandomState(5, 0),
      config: getStrategyConfig('BALANCED'),
    });
    expect(d.ok && d.action).toEqual(winning);
  });

  it('PlayerView names the ruleset and shows 2-cell positions after the move', () => {
    const m = wrap(battle(R, [u('C0', 0, 'CAVALRY', 2, 2), u('A1', 1, 'ARCHER', 0, 6)]), R);
    const r = applyMatchAction(m, R, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'C0',
      destination: { x: 2, y: 4 },
    });
    if (!r.ok) throw new Error(r.error.message);
    for (const viewer of [0, 1, 'SPECTATOR'] as const) {
      const v = projectPlayerState(r.state, R, viewer);
      expect(v.rulesetVersion).toBe('v1.4-playtest');
      if (v.phase === 'BATTLE')
        expect(v.units.find((x) => x.id === 'C0')?.position).toEqual({ x: 2, y: 4 });
    }
  });
});

describe('v1.4-playtest: replay version isolation (2 small fixed-seed AI games)', () => {
  function record(rules: Ruleset, seed: number) {
    const s0 = startReplay(rules, { matchId: `v14-${seed}`, seed });
    if (!s0.ok) throw new Error('start');
    let s = s0.session;
    const rng = [createAgentRandomState(seed, 0), createAgentRandomState(seed + 1, 1)];
    let twoCell = 0;
    for (let i = 0; i < 3000 && s.state.kind !== 'FINISHED'; i += 1) {
      const st: MatchState = s.state;
      if (st.kind === 'REVEAL') {
        const r = recordStep(rules, s, 'SYSTEM', {
          type: 'REVEAL_COMPLETE',
          matchId: st.matchId,
          phase: 'REVEAL',
        });
        if (!r.ok) throw new Error(r.error.message);
        s = r.session;
        continue;
      }
      const seat: Seat =
        st.kind === 'DEPLOYMENT' ? (st.deployments[0].locked ? 1 : 0) : st.battle.turn.activeSeat;
      const c = createAgentContext(st, rules, seat);
      if (!c.ok) throw new Error(c.error.code);
      const d = chooseAgentAction({
        context: c.context,
        rules,
        randomState: rng[seat] ?? createAgentRandomState(0, seat),
        config: getStrategyConfig('BALANCED'),
      });
      rng[seat] = d.nextRandomState;
      if (!d.ok) throw new Error(d.reason);
      if (st.kind === 'BATTLE' && d.action.type === 'BASIC_MOVE') {
        const a = d.action;
        const from = st.battle.units.find((x) => x.id === a.unitId);
        if (
          from?.type === 'CAVALRY' &&
          Math.abs(from.position.x - a.destination.x) +
            Math.abs(from.position.y - a.destination.y) ===
            2
        )
          twoCell += 1;
      }
      const r = recordStep(rules, s, 'ACTION', d.action);
      if (!r.ok) throw new Error(r.error.message);
      s = r.session;
    }
    return { record: JSON.parse(JSON.stringify(s.record)) as unknown, state: s.state, twoCell };
  }
  const v14 = record(V1_4_PLAYTEST, 4401);
  const v13 = record(V1_3, 4402);

  it('records complete under v1.4-playtest and reproduce; the other ruleset is refused', () => {
    expect(v14.state.kind).toBe('FINISHED');
    expect(replayGame(v14.record, V1_4_PLAYTEST).ok).toBe(true);
    expect(replayGame(v14.record, V1_3).ok).toBe(false);
    expect(replayGame(v13.record, V1_3).ok).toBe(true);
    expect(replayGame(v13.record, V1_4_PLAYTEST).ok).toBe(false);
    // the AI really uses the new reach in a real game
    expect(v14.twoCell).toBeGreaterThan(0);
    expect(v13.twoCell).toBe(0);
  });
});

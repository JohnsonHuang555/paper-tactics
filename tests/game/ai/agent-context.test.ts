/**
 * Phase 1C.1 F01: the optimized agent context vs the test-only legacy oracle
 * (candidates filtered by the real `applyMatchAction`). For every state and
 * both seats: identical list (no illegal, no missing, same order), no
 * duplicates, deterministic, no mutation, no RNG / unit-id consumption.
 */
import { describe, expect, it } from 'vitest';
import {
  applyMatchAction,
  createAgentContext,
  getMatchStateVersion,
  type MatchState,
} from '../../../src/game';
import type { CardId } from '../../../src/game/config/ruleset';
import type { GameState } from '../../../src/game/domain/game-state';
import { createBattleState, type UnitSpec } from '../../../src/game/testing/fixtures';
import { RULES, snapshot } from '../helpers';
import { lock, newMatch, place, preset, run } from '../match/match-helpers';
import { PRESETS, realBattle, realReveal, withDeployment, wrapBattle } from './fixtures';
import { legacyLegalActions } from './legacy-oracle';

const ALL_CARDS: CardId[] = [
  'ASSAULT',
  'HEAVY_STRIKE',
  'PINCER',
  'MOBILIZE',
  'MARCH',
  'GALLOP',
  'REPOSITION',
  'ARROW_VOLLEY',
  'CAVALRY_CHARGE',
  'FORTIFY',
];

function check(state: MatchState, seat: 0 | 1) {
  const before = snapshot(state);
  const r = createAgentContext(state, RULES, seat);
  expect(r.ok).toBe(true);
  if (!r.ok) return [];
  const got = r.context.legalActions;
  const oracle = legacyLegalActions(state, RULES, seat);
  expect(got).toEqual(oracle);
  const keys = got.map((a) => JSON.stringify(a));
  expect(new Set(keys).size).toBe(keys.length);
  const again = createAgentContext(state, RULES, seat);
  expect(again.ok && again.context.legalActions).toEqual(got);
  // Nothing mutated: no RNG advance, no unit id issued, no revision / version change.
  expect(snapshot(state)).toBe(before);
  return got;
}

const deploymentCases: [string, () => MatchState][] = [
  ['empty deployment', () => newMatch().state],
  [
    'partial deployment',
    () =>
      run(newMatch().state, [
        place(0, 'KING', 3, 0),
        place(0, 'INFANTRY', 2, 1),
        place(1, 'ARCHER', 2, 5),
      ]).state,
  ],
  [
    'budget full (K + 2 cavalry + 4 infantry = 20)',
    () =>
      run(newMatch().state, [
        place(0, 'KING', 3, 0),
        place(0, 'CAVALRY', 0, 1),
        place(0, 'CAVALRY', 6, 1),
        ...[1, 2, 4, 5].map((x) => place(0, 'INFANTRY', x, 1)),
      ]).state,
  ],
  [
    'units full, budget 18 (K + 4 infantry + 2 archers)',
    () =>
      run(newMatch().state, [
        place(0, 'KING', 3, 0),
        ...[0, 1, 2, 3].map((x) => place(0, 'INFANTRY', x, 1)),
        place(0, 'ARCHER', 0, 0),
        place(0, 'ARCHER', 6, 0),
      ]).state,
  ],
  [
    'missing king, 6 others',
    () =>
      run(newMatch().state, [
        ...[0, 1, 2, 3].map((x) => place(1, 'INFANTRY', x, 5)),
        place(1, 'ARCHER', 0, 6),
        place(1, 'ARCHER', 6, 6),
      ]).state,
  ],
  [
    'one seat locked',
    () => run(newMatch().state, [preset(0, 'BALANCED'), lock(0), place(1, 'KING', 3, 6)]).state,
  ],
  ...PRESETS.map((p): [string, () => MatchState] => [
    `preset ${p} applied (both seats)`,
    () => run(newMatch().state, [preset(0, p), preset(1, p)]).state,
  ]),
  ['unit ids exhausted', () => withDeployment(newMatch().state, 0, { unitIdCounter: 2 ** 32 })],
  ['one unit id left', () => withDeployment(newMatch().state, 1, { unitIdCounter: 2 ** 32 - 1 })],
  [
    'state version overflow',
    () => withDeployment(newMatch().state, 0, { revision: Number.MAX_SAFE_INTEGER }),
  ],
];

const K0: UnitSpec = { id: 'K0', owner: 0, type: 'KING', x: 3, y: 0 };
const K1: UnitSpec = { id: 'K1', owner: 1, type: 'KING', x: 3, y: 6 };
const ARMY: UnitSpec[] = [
  K0,
  K1,
  { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 2 },
  { id: 'I2', owner: 0, type: 'INFANTRY', x: 3, y: 2, shield: 1 },
  { id: 'A1', owner: 0, type: 'ARCHER', x: 1, y: 1 },
  { id: 'A2', owner: 0, type: 'ARCHER', x: 4, y: 1 },
  { id: 'C1', owner: 0, type: 'CAVALRY', x: 5, y: 2 },
  { id: 'C2', owner: 0, type: 'CAVALRY', x: 6, y: 1 },
  { id: 'e1', owner: 1, type: 'INFANTRY', x: 2, y: 3 },
  { id: 'e2', owner: 1, type: 'ARCHER', x: 4, y: 4 },
  { id: 'e3', owner: 1, type: 'CAVALRY', x: 6, y: 3, shield: 1 },
  { id: 'e4', owner: 1, type: 'INFANTRY', x: 1, y: 4, hp: 2 },
];
const fx = (spec: Partial<Parameters<typeof createBattleState>[0]>): GameState =>
  createBattleState({
    units: ARMY,
    bases: [
      { x: 3, y: 0 },
      { x: 3, y: 6 },
    ],
    ...spec,
  });

const battleCases: [string, () => MatchState][] = [
  ...PRESETS.map((p, i): [string, () => MatchState] => [
    `real battle start ${p} vs ${PRESETS[(i + 1) % 4] ?? p}`,
    () => realBattle(20261205 + i, p, PRESETS[(i + 1) % 4]),
  ]),
  ['cards 1-5, AP 2', () => wrapBattle(fx({ hands: [ALL_CARDS.slice(0, 5), ['MARCH']] }))],
  ['cards 6-10, AP 2', () => wrapBattle(fx({ hands: [ALL_CARDS.slice(5), ['MARCH']] }))],
  [
    '8-card hand incl. volley + charge',
    () =>
      wrapBattle(
        fx({
          hands: [
            [
              'PINCER',
              'MARCH',
              'ARROW_VOLLEY',
              'CAVALRY_CHARGE',
              'MOBILIZE',
              'FORTIFY',
              'REPOSITION',
              'ASSAULT',
            ],
            [],
          ],
        }),
      ),
  ],
  ['AP 1', () => wrapBattle(fx({ hands: [ALL_CARDS.slice(0, 5), []], actionPoints: 1 }))],
  [
    'AP 0 with conversion available',
    () =>
      wrapBattle(
        fx({ hands: [ALL_CARDS.slice(5), []], actionPoints: 0, hadPlayerActionThisTurn: true }),
      ),
  ],
  [
    'conversion already used',
    () =>
      wrapBattle(
        fx({
          hands: [ALL_CARDS.slice(0, 5), []],
          actionPoints: 1,
          tacticalConversionUsed: true,
          hadPlayerActionThisTurn: true,
        }),
      ),
  ],
  [
    'moved / attacked units',
    () =>
      wrapBattle(
        fx({
          hands: [ALL_CARDS.slice(0, 5), []],
          actionPoints: 1,
          movedUnitIds: ['C1', 'I1'],
          attackedUnitIds: ['A1'],
          hadPlayerActionThisTurn: true,
        }),
      ),
  ],
  [
    'infantry zone of control',
    () =>
      wrapBattle(
        createBattleState({
          units: [
            K0,
            K1,
            { id: 'C1', owner: 0, type: 'CAVALRY', x: 2, y: 2 },
            { id: 'I1', owner: 0, type: 'INFANTRY', x: 4, y: 3 },
            { id: 'e1', owner: 1, type: 'INFANTRY', x: 3, y: 3 },
            { id: 'e2', owner: 1, type: 'INFANTRY', x: 2, y: 4 },
          ],
          bases: [
            { x: 3, y: 0 },
            { x: 3, y: 6 },
          ],
          hands: [['MARCH', 'GALLOP', 'CAVALRY_CHARGE'], []],
        }),
      ),
  ],
  [
    'DISCARD (8 cards, limit 6)',
    () =>
      wrapBattle(
        fx({
          hands: [ALL_CARDS.slice(0, 8), []],
          turnPhase: 'DISCARD',
          actionPoints: 0,
        }),
      ),
  ],
  [
    'seat 1 active (seat 0 waits)',
    () => wrapBattle(fx({ hands: [ALL_CARDS.slice(0, 5), ALL_CARDS.slice(5)], activeSeat: 1 })),
  ],
  [
    'FINISHED',
    () => {
      const b = realBattle();
      const r = applyMatchAction(b, RULES, { type: 'SURRENDER', seat: 1 });
      if (!r.ok) throw new Error(r.error.message);
      return r.state;
    },
  ],
  ['REVEAL', () => realReveal()],
];

describe('F01 optimized AgentContext = legacy oracle', () => {
  for (const [name, make] of [...deploymentCases, ...battleCases]) {
    it(name, () => {
      const s = make();
      for (const seat of [0, 1] as const) check(s, seat);
    });
  }

  it('phase shapes: REVEAL / FINISHED / overflow give no action; waiting seat may only surrender', () => {
    for (const seat of [0, 1] as const) {
      expect(check(realReveal(), seat)).toEqual([]);
    }
    const overflow = withDeployment(newMatch().state, 0, { revision: Number.MAX_SAFE_INTEGER });
    expect(getMatchStateVersion(overflow)).toBe(Number.MAX_SAFE_INTEGER);
    expect(check(overflow, 0)).toEqual([]);
    const waiting = wrapBattle(fx({ hands: [ALL_CARDS.slice(0, 5), []], activeSeat: 1 }));
    expect(check(waiting, 0)).toEqual([{ type: 'SURRENDER', seat: 0 }]);
    const discard = wrapBattle(
      fx({ hands: [ALL_CARDS.slice(0, 8), []], turnPhase: 'DISCARD', actionPoints: 0 }),
    );
    const d = check(discard, 0);
    expect(d[0]).toEqual({ type: 'SURRENDER', seat: 0 });
    expect(d.slice(1).every((a) => a.type === 'SELECT_DISCARDS')).toBe(true);
    expect(d.length).toBe(1 + 28); // C(8,2)
    expect(check(discard, 1)).toEqual([{ type: 'SURRENDER', seat: 1 }]);
  });

  it('AP 0: only END_TURN, SURRENDER and conversions remain', () => {
    const s = wrapBattle(
      fx({ hands: [ALL_CARDS.slice(5), []], actionPoints: 0, hadPlayerActionThisTurn: true }),
    );
    const types = new Set(check(s, 0).map((a) => a.type));
    expect([...types].sort()).toEqual(['END_TURN', 'SURRENDER', 'TACTICAL_CONVERSION']);
  });

  it('random battle walks: oracle equality at every step, cards and moves included', () => {
    const seen = new Set<string>();
    for (const [i, seed] of [21, 22, 23, 24].entries()) {
      let rng = seed;
      const next = (n: number) => {
        rng = (Math.imul(rng, 1103515245) + 12345) >>> 0;
        return (rng >>> 8) % n;
      };
      let s: MatchState = realBattle(seed, PRESETS[i % 4], PRESETS[(i + 2) % 4]);
      for (let step = 0; step < 50 && s.kind === 'BATTLE'; step += 1) {
        const l = [...check(s, 0), ...check(s, 1)].filter((a) => a.type !== 'SURRENDER');
        if (l.length === 0) break;
        const a = l[next(l.length)];
        if (a === undefined) break;
        seen.add(a.type);
        const r = applyMatchAction(s, RULES, a);
        expect(r.ok).toBe(true);
        s = r.state;
      }
    }
    expect([...seen].sort()).toEqual(
      expect.arrayContaining(['BASIC_MOVE', 'END_TURN', 'PLAY_CARD', 'TACTICAL_CONVERSION']),
    );
  }, 60_000);

  it('random deployment walks: oracle equality at every step (fixed seeds)', () => {
    for (const seed of [11, 12, 13]) {
      let rng = seed;
      const next = (n: number) => {
        rng = (Math.imul(rng, 1103515245) + 12345) >>> 0;
        return rng % n;
      };
      let s: MatchState = newMatch(seed).state;
      for (let step = 0; step < 40; step += 1) {
        const l0 = check(s, 0);
        const l1 = check(s, 1);
        const pool = [...l0, ...l1].filter((a) => a.type !== 'SURRENDER' || next(20) === 0);
        if (s.kind === 'REVEAL') {
          const r = createAgentContext(s, RULES, 0);
          expect(r.ok && r.context.legalActions).toEqual([]);
          break;
        }
        if (pool.length === 0) break;
        const a = pool[next(pool.length)];
        const r = applyMatchAction(s, RULES, a);
        expect(r.ok).toBe(true);
        s = r.state;
      }
    }
  }, 60_000);
});

describe('F01 failure results', () => {
  it('invalid seat → INVALID_SEAT, nothing private returned', () => {
    for (const seat of [2, -1, null, '0', 0.5] as unknown as (0 | 1)[]) {
      const r = createAgentContext(newMatch().state, RULES, seat);
      expect(r).toEqual({
        ok: false,
        error: { code: 'INVALID_SEAT', message: 'agent seat must be 0 or 1' },
      });
    }
  });

  it('invalid state → INVALID_STATE, never throws', () => {
    const bad = [
      null,
      undefined,
      1,
      'x',
      {},
      [],
      { kind: 'DEPLOYMENT' },
    ] as unknown as MatchState[];
    for (const s of bad) {
      const r = createAgentContext(s, RULES, 0);
      expect(r.ok ? 'OK' : r.error.code).toBe('INVALID_STATE');
    }
  });

  it('context keys are exactly {seat, observation, legalActions}', () => {
    const r = createAgentContext(realBattle(), RULES, 0);
    expect(r.ok && Object.keys(r.context).sort()).toEqual(['legalActions', 'observation', 'seat']);
    const json = JSON.stringify(r);
    expect(json).not.toContain('"seed"');
    expect(json).not.toContain('rngState');
    expect(json).not.toContain('unitIdCounter');
    expect(json).not.toContain('"deck"');
  });
});

describe('F01 static guarantees', () => {
  const src = import.meta.glob('../../../src/game/ai/agent-context.ts', {
    query: '?raw',
    import: 'default',
    eager: true,
  });
  // Code only: comments may mention the functions they explain.
  const text = Object.values(src)
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  it('the agent context never runs a full match transaction', () => {
    expect(text).not.toMatch(/applyMatchAction|applyMatchSystemCommand|match-engine/);
    expect(text.match(/validateMatchState\(/g)?.length).toBe(1);
  });
});

/**
 * Phase 1C.1 F01 benchmark (`npm run bench`, never part of `npm test`).
 *
 * BEFORE = the Phase 1C algorithm, kept as the test-only legacy oracle
 *          (every candidate checked with a full `applyMatchAction`).
 * AFTER  = the optimized `createAgentContext` (one MatchState validation, no
 *          transaction per candidate).
 *
 * Work counters come from `vi.mock` wrappers around the real functions (no
 * production global state): full MatchState validations, full GameState
 * validations and `applyMatchAction` calls per context. Timing: 5 warm-up
 * runs, then 40 timed samples per case (mean / median / P95 / max in ms).
 * Both sides must produce the same legal action list (asserted).
 * No absolute thresholds: timings depend on the machine.
 */
import { afterAll, expect, it, vi } from 'vitest';

const counts = { matchValidation: 0, gameValidation: 0, applyMatchAction: 0 };

vi.mock('../../src/game/match/match-validation', async (importOriginal) => {
  const m = await importOriginal<typeof import('../../src/game/match/match-validation')>();
  return {
    ...m,
    validateMatchState: (...a: Parameters<typeof m.validateMatchState>) => {
      counts.matchValidation += 1;
      return m.validateMatchState(...a);
    },
  };
});
vi.mock('../../src/game/engine/state-validation', async (importOriginal) => {
  const m = await importOriginal<typeof import('../../src/game/engine/state-validation')>();
  return {
    ...m,
    validateGameState: (...a: Parameters<typeof m.validateGameState>) => {
      counts.gameValidation += 1;
      return m.validateGameState(...a);
    },
  };
});
vi.mock('../../src/game/match/match-engine', async (importOriginal) => {
  const m = await importOriginal<typeof import('../../src/game/match/match-engine')>();
  return {
    ...m,
    applyMatchAction: (...a: Parameters<typeof m.applyMatchAction>) => {
      counts.applyMatchAction += 1;
      return m.applyMatchAction(...a);
    },
  };
});

const { createAgentContext } = await import('../../src/game/ai/agent-context');
const { applyMatchAction } = await import('../../src/game/match/match-engine');
const { createBattleState } = await import('../../src/game/testing/fixtures');
const { RULES } = await import('../game/helpers');
const { newMatch, place, preset, run } = await import('../game/match/match-helpers');
const { realBattle, wrapBattle } = await import('../game/ai/fixtures');
const { legacyLegalActions } = await import('../game/ai/legacy-oracle');

type State = Parameters<typeof createAgentContext>[0];
type Spec = Parameters<typeof createBattleState>[0];

const host = globalThis as unknown as {
  performance: { now(): number };
  process: { version: string; platform: string; arch: string; stdout: { write(s: string): void } };
};
const now = () => host.performance.now();
const WARMUP = 5;
const SAMPLES = 40;
const rows: string[] = [];

const ARMY: Spec['units'] = [
  { id: 'K0', owner: 0, type: 'KING', x: 3, y: 0 },
  { id: 'K1', owner: 1, type: 'KING', x: 3, y: 6 },
  { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 2 },
  { id: 'I2', owner: 0, type: 'INFANTRY', x: 3, y: 2 },
  { id: 'A1', owner: 0, type: 'ARCHER', x: 1, y: 1 },
  { id: 'A2', owner: 0, type: 'ARCHER', x: 4, y: 1 },
  { id: 'C1', owner: 0, type: 'CAVALRY', x: 5, y: 2 },
  { id: 'C2', owner: 0, type: 'CAVALRY', x: 6, y: 1 },
  { id: 'e1', owner: 1, type: 'INFANTRY', x: 2, y: 3 },
  { id: 'e2', owner: 1, type: 'ARCHER', x: 4, y: 4 },
  { id: 'e3', owner: 1, type: 'CAVALRY', x: 6, y: 3 },
  { id: 'e4', owner: 1, type: 'INFANTRY', x: 1, y: 4 },
];
const mid = (spec: Partial<Spec>) =>
  wrapBattle(
    createBattleState({
      units: ARMY,
      bases: [
        { x: 3, y: 0 },
        { x: 3, y: 6 },
      ],
      ...spec,
    }),
  );

const scenarios: [string, State, 0 | 1][] = [
  ['1 empty deployment', newMatch().state, 0],
  [
    '2 partial deployment',
    run(newMatch().state, [place(0, 'KING', 3, 0), place(0, 'INFANTRY', 2, 1)]).state,
    0,
  ],
  ['3 full but unlocked', run(newMatch().state, [preset(0, 'BALANCED')]).state, 0],
  ['4 battle start, full armies', realBattle(), 0],
  [
    '5 midgame multi-move cards',
    mid({ hands: [['MARCH', 'GALLOP', 'MOBILIZE', 'REPOSITION', 'PINCER'], []] }),
    0,
  ],
  [
    '6 midgame volley + charge',
    mid({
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
    0,
  ],
  [
    '7 DISCARD (8 cards)',
    mid({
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
      turnPhase: 'DISCARD',
      actionPoints: 0,
    }),
    0,
  ],
  [
    '8 AP 0 with conversion',
    mid({
      hands: [['GALLOP', 'REPOSITION', 'ARROW_VOLLEY', 'CAVALRY_CHARGE', 'FORTIFY'], []],
      actionPoints: 0,
      hadPlayerActionThisTurn: true,
    }),
    0,
  ],
  ['9 not your turn', mid({ hands: [['MARCH', 'PINCER'], ['ASSAULT']], activeSeat: 1 }), 0],
  [
    '10 FINISHED',
    (() => {
      const r = applyMatchAction(realBattle(), RULES, { type: 'SURRENDER', seat: 1 });
      if (!r.ok) throw new Error(r.error.message);
      return r.state;
    })(),
    0,
  ],
];

function time(fn: () => unknown) {
  for (let i = 0; i < WARMUP; i += 1) fn();
  const t: number[] = [];
  for (let i = 0; i < SAMPLES; i += 1) {
    const a = now();
    fn();
    t.push(now() - a);
  }
  t.sort((x, y) => x - y);
  const pick = (q: number) => t[Math.min(t.length - 1, Math.ceil(q * t.length) - 1)] ?? 0;
  return {
    mean: t.reduce((p, c) => p + c, 0) / t.length,
    median: pick(0.5),
    p95: pick(0.95),
    max: t[t.length - 1] ?? 0,
  };
}

function work(fn: () => unknown) {
  counts.matchValidation = 0;
  counts.gameValidation = 0;
  counts.applyMatchAction = 0;
  fn();
  return { ...counts };
}

const f = (n: number) => n.toFixed(3).padStart(9);

it('agent context: legacy (before) vs optimized (after)', () => {
  rows.push(
    '| scenario | side | actions | MatchState validations | GameState validations | applyMatchAction | mean ms | median ms | P95 ms | max ms |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  );
  for (const [name, state, seat] of scenarios) {
    const after = createAgentContext(state, RULES, seat);
    if (!after.ok) throw new Error(`${name}: ${after.error.code}`);
    const before = legacyLegalActions(state, RULES, seat);
    expect(after.context.legalActions).toEqual(before);
    for (const [side, fn] of [
      ['before', () => legacyLegalActions(state, RULES, seat)],
      ['after', () => createAgentContext(state, RULES, seat)],
    ] as const) {
      const w = work(fn);
      const t = time(fn);
      rows.push(
        `| ${name} | ${side} | ${before.length} | ${w.matchValidation} | ${w.gameValidation} | ${w.applyMatchAction} | ${f(t.mean)} | ${f(t.median)} | ${f(t.p95)} | ${f(t.max)} |`,
      );
      if (side === 'after') expect(w.applyMatchAction).toBe(0);
      if (side === 'after') expect(w.matchValidation).toBe(1);
    }
  }
});

afterAll(() => {
  host.process.stdout.write(
    `\n[bench] node ${host.process.version} ${host.process.platform}/${host.process.arch}; warm-up ${WARMUP}, samples ${SAMPLES}\n${rows.join('\n')}\n`,
  );
});

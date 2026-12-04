/**
 * Phase 1C.1 F02 (REVEAL whole-set validation) and F03 (validateMatchState
 * never throws on JSON-compatible malformed input; engine entry points reject
 * safely: same state, no events, no mutation).
 */
import { describe, expect, it } from 'vitest';
import {
  applyMatchAction,
  applyMatchSystemCommand,
  createAgentContext,
  validateMatchState,
  type MatchState,
} from '../../../src/game';
import { deploymentUnitId } from '../../../src/game/match/deployment-actions';
import { validateMatchStateStructure } from '../../../src/game/match/match-structure';
import { RULES, snapshot } from '../helpers';
import { realBattle, realReveal, withDeployment } from '../ai/fixtures';
import { DEPLOYMENT_TIMEOUT, REVEAL_COMPLETE, lock, newMatch, preset, run } from './match-helpers';

type Json = Record<string, unknown>;
const clone = (v: unknown): Json => JSON.parse(JSON.stringify(v)) as Json;

/** Every engine entry point must reject `bad` safely (no throw, same ref, no events, no mutation). */
function expectSafeReject(bad: unknown) {
  const before = snapshot(bad);
  expect(() => validateMatchState(bad, RULES)).not.toThrow();
  expect(validateMatchState(bad, RULES).length).toBeGreaterThan(0);
  const s = bad as MatchState;
  for (const r of [
    applyMatchAction(s, RULES, lock(0)),
    applyMatchAction(s, RULES, { type: 'END_TURN', seat: 0 }),
    applyMatchSystemCommand(s, RULES, DEPLOYMENT_TIMEOUT()),
    applyMatchSystemCommand(s, RULES, REVEAL_COMPLETE()),
    applyMatchSystemCommand(s, RULES, {
      type: 'TIMEOUT',
      matchId: 'match-1c',
      turnNumber: 1,
      seat: 0,
    }),
  ]) {
    expect(r.ok ? 'OK' : r.error.code).toBe('INVALID_STATE');
    expect(r.state).toBe(bad);
    expect(r.events).toEqual([]);
  }
  const ctx = createAgentContext(s, RULES, 0);
  expect(ctx.ok ? 'OK' : ctx.error.code).toBe('INVALID_STATE');
  expect(snapshot(bad)).toBe(before);
}

describe('F02 REVEAL validates the whole unit set before grouping', () => {
  const legal = realReveal();
  const mutate = (f: (s: Json & { units: Json[]; bases: Json[] }) => void) => {
    const s = clone(legal) as Json & { units: Json[]; bases: Json[] };
    f(s);
    return s;
  };
  const u0 = (s: { units: Json[] }) => s.units[1] as Json; // a seat-0 non-king unit
  const king0 = (s: { units: Json[] }) =>
    s.units.find((u) => u['owner'] === 0 && u['type'] === 'KING') as Json;

  it('the legal reveal is valid and REVEAL_COMPLETE starts the battle', () => {
    expect(validateMatchState(legal, RULES)).toEqual([]);
    expect(applyMatchSystemCommand(legal, RULES, REVEAL_COMPLETE()).ok).toBe(true);
  });

  const cases: [string, unknown][] = [
    ['owner 2', mutate((s) => (u0(s)['owner'] = 2))],
    ['owner -1', mutate((s) => (u0(s)['owner'] = -1))],
    ['owner null', mutate((s) => (u0(s)['owner'] = null))],
    ['owner "0"', mutate((s) => (u0(s)['owner'] = '0'))],
    ['owner missing', mutate((s) => delete u0(s)['owner'])],
    ['owner 0.5', mutate((s) => (u0(s)['owner'] = 0.5))],
    ['unknown unit type', mutate((s) => (u0(s)['type'] = 'DRAGON'))],
    ['duplicate id', mutate((s) => (u0(s)['id'] = (s.units[0] as Json)['id']))],
    [
      'overlapping units',
      mutate((s) => (u0(s)['position'] = { ...(king0(s)['position'] as Json) })),
    ],
    ['unit on the wrong side', mutate((s) => (u0(s)['position'] = { x: 3, y: 4 }))],
    [
      'king on its front row',
      mutate((s) => {
        const k = king0(s);
        k['position'] = { x: 3, y: 1 };
        s.bases[0] = { x: 3, y: 1 };
        s.units = s.units.filter(
          (u) =>
            !(
              u['owner'] === 0 &&
              u !== k &&
              (u['position'] as Json)['x'] === 3 &&
              (u['position'] as Json)['y'] === 1
            ),
        );
      }),
    ],
    ['not at full HP', mutate((s) => (u0(s)['hp'] = 1))],
    ['maxHp differs from ruleset', mutate((s) => (u0(s)['maxHp'] = 9))],
    ['has a shield', mutate((s) => (u0(s)['shield'] = 1))],
    ['missing base', mutate((s) => (s.bases = [s.bases[0] as Json]))],
    ['base not the king cell', mutate((s) => (s.bases[0] = { x: 0, y: 0 }))],
    ['base off its king row', mutate((s) => (s.bases[1] = { x: 3, y: 5 }))],
    [
      'sparse units',
      mutate((s) => {
        const a: unknown[] = [];
        a.length = s.units.length;
        s.units = a as Json[];
      }),
    ],
    ['units null', mutate((s) => (s.units = null as unknown as Json[]))],
    ['units undefined', mutate((s) => delete (s as Json)['units'])],
    [
      'extra unit with illegal owner',
      mutate((s) =>
        s.units.push({ ...u0(s), id: 'u0-ffffffff', owner: 7, position: { x: 3, y: 3 } }),
      ),
    ],
    [
      'extra unit beyond the army limit',
      mutate((s) => s.units.push({ ...u0(s), id: 'u0-fffffffe', position: { x: 0, y: 0 } })),
    ],
    ['non-engine unit id', mutate((s) => (u0(s)['id'] = 'hacked'))],
  ];
  for (const [name, bad] of cases) {
    it(`rejects: ${name}`, () => {
      expectSafeReject(bad);
    });
  }

  it('an owner-2 unit can never be dropped silently (all units = seat 0 + seat 1)', () => {
    const bad = cases[0]?.[1];
    expect(validateMatchState(bad, RULES).join('; ')).toContain('invalid owner');
  });
});

describe('F03 malformed MatchState never throws', () => {
  const dep = newMatch().state;
  const rev = realReveal();
  const bat = realBattle();
  const set = (base: unknown, f: (s: Json) => void) => {
    const s = clone(base);
    f(s);
    return s;
  };
  const deps = (s: Json) => s['deployments'] as Json[];
  const battle = (s: Json) => s['battle'] as Json;
  const turn = (s: Json) => battle(s)['turn'] as Json;

  const cases: [string, unknown][] = [
    ['null', null],
    ['undefined', undefined],
    ['number', 42],
    ['string', 'DEPLOYMENT'],
    ['empty object', {}],
    ['array', [dep]],
    ['unknown kind', set(dep, (s) => (s['kind'] = 'LOBBY'))],
    ['missing matchId', set(dep, (s) => delete s['matchId'])],
    ['empty matchId', set(dep, (s) => (s['matchId'] = ''))],
    ['seed not uint32', set(dep, (s) => (s['seed'] = -1))],
    ['seed string', set(dep, (s) => (s['seed'] = '1'))],
    ['missing deployments', set(dep, (s) => delete s['deployments'])],
    [
      'sparse deployments',
      set(dep, (s) => {
        const a: unknown[] = [];
        a.length = 2;
        s['deployments'] = a;
      }),
    ],
    ['one deployment', set(dep, (s) => (s['deployments'] = [deps(s)[0]]))],
    ['SeatDeployment without units', set(dep, (s) => delete deps(s)[0]?.['units'])],
    ['units containing null', set(dep, (s) => ((deps(s)[0] as Json)['units'] = [null]))],
    [
      'unit without position',
      set(run(dep, [preset(0, 'BALANCED')]).state, (s) => {
        delete ((deps(s)[0] as Json)['units'] as Json[])[0]?.['position'];
      }),
    ],
    [
      'position null',
      set(run(dep, [preset(0, 'BALANCED')]).state, (s) => {
        (((deps(s)[0] as Json)['units'] as Json[])[0] as Json)['position'] = null;
      }),
    ],
    [
      'non-integer coordinates',
      set(run(dep, [preset(0, 'BALANCED')]).state, (s) => {
        (((deps(s)[0] as Json)['units'] as Json[])[0] as Json)['position'] = { x: 1.5, y: 0 };
      }),
    ],
    ['locked not boolean', set(dep, (s) => ((deps(s)[0] as Json)['locked'] = 'no'))],
    ['bad stateVersion', set(dep, (s) => (s['stateVersion'] = -3))],
    ['stateVersion string', set(dep, (s) => (s['stateVersion'] = '0'))],
    ['missing bases', set(rev, (s) => delete s['bases'])],
    [
      'bases with 3 cells',
      set(
        rev,
        (s) =>
          (s['bases'] = [
            { x: 3, y: 0 },
            { x: 3, y: 6 },
            { x: 0, y: 0 },
          ]),
      ),
    ],
    ['missing firstSeat', set(rev, (s) => delete s['firstSeat'])],
    ['bad revealVersion', set(rev, (s) => (s['revealVersion'] = 'x'))],
    ['missing battle', set(bat, (s) => delete s['battle'])],
    ['battle null', set(bat, (s) => (s['battle'] = null))],
    ['battle.turn missing', set(bat, (s) => delete battle(s)['turn'])],
    ['battle.turn.movedUnitIds null', set(bat, (s) => (turn(s)['movedUnitIds'] = null))],
    ['battle.players missing', set(bat, (s) => delete battle(s)['players'])],
    [
      'battle.players one seat',
      set(bat, (s) => (battle(s)['players'] = [(battle(s)['players'] as Json[])[0]])),
    ],
    ['battle.units missing', set(bat, (s) => delete battle(s)['units'])],
    ['battle.units with a number', set(bat, (s) => (battle(s)['units'] = [1]))],
    ['battle.bases missing', set(bat, (s) => delete battle(s)['bases'])],
    [
      'card zone missing',
      set(bat, (s) => delete ((battle(s)['players'] as Json[])[0] as Json)['deck']),
    ],
    [
      'card zone with null card',
      set(bat, (s) => (((battle(s)['players'] as Json[])[1] as Json)['hand'] = [null])),
    ],
    ['bad battle stateVersion', set(bat, (s) => (battle(s)['stateVersion'] = 1.5))],
    ['bad result', set(bat, (s) => (battle(s)['result'] = 'WIN'))],
    [
      'WIN result without winner',
      set(bat, (s) => (battle(s)['result'] = { kind: 'WIN', reason: 'SURRENDER' })),
    ],
    [
      'bases on the wrong rows in BATTLE',
      set(
        bat,
        (s) =>
          (battle(s)['bases'] = [
            { x: 3, y: 1 },
            { x: 3, y: 6 },
          ]),
      ),
    ],
  ];
  for (const [name, bad] of cases) {
    it(`rejects: ${name}`, () => {
      expectSafeReject(bad);
    });
  }

  it('a sparse length-1e9 array is rejected by the size cap without walking it', () => {
    const a: unknown[] = [];
    a.length = 1e9;
    const bad = clone(dep);
    (deps(bad)[0] as Json)['units'] = a;
    expect(validateMatchState(bad, RULES).join()).toContain('units must be a dense array');
    expect(applyMatchAction(bad as unknown as MatchState, RULES, lock(0)).ok).toBe(false);
  });

  it('structure layer runs first and stops on shape errors', () => {
    expect(validateMatchStateStructure(null)).toEqual(['match state must be a plain object']);
    expect(validateMatchStateStructure(dep)).toEqual([]);
    expect(validateMatchStateStructure(rev)).toEqual([]);
    expect(validateMatchStateStructure(bat)).toEqual([]);
  });
});

describe('F03 DEPLOYMENT version / id invariants', () => {
  const s = run(newMatch().state, [preset(0, 'BALANCED'), preset(1, 'DEFENSIVE')]).state;

  it('revision > stateVersion or a wrong revision sum is invalid', () => {
    if (s.kind !== 'DEPLOYMENT') throw new Error('expected DEPLOYMENT');
    expect(validateMatchState(s, RULES)).toEqual([]);
    expectSafeReject({ ...s, stateVersion: 5 });
    expectSafeReject({
      ...s,
      deployments: [{ ...s.deployments[0], revision: 3 }, s.deployments[1]],
    });
  });

  it('a counter that would re-issue an existing id is invalid', () => {
    if (s.kind !== 'DEPLOYMENT') throw new Error('expected DEPLOYMENT');
    const big = 2 ** 31;
    const d = s.deployments[0];
    const units = d.units.map((u, i) =>
      i === 1 ? { ...u, id: deploymentUnitId(s.seed, 0, big + 2) } : u,
    );
    expectSafeReject({
      ...s,
      deployments: [{ ...d, units, unitIdCounter: big }, s.deployments[1]],
    });
    // Same ids, counter past them: valid.
    const ok = withDeployment(s, 0, { units, unitIdCounter: big + 3 });
    expect(validateMatchState(ok, RULES)).toEqual([]);
  });
});

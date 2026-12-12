import { describe, expect, it } from 'vitest';
import type { Unit } from '../../../src/game/domain/unit';
import { V2_CORE_TEST } from '../../../src/game/v2/config/decks';
import { createBattleV2, validateBattleSetupV2 } from '../../../src/game/v2/engine/apply';
import { R, standardSetup, unit } from './helpers';

const base = standardSetup();
const withSeat0 = (units: Unit[]) => ({
  ...base,
  units: [...units, ...base.units.filter((u) => u.owner === 1)],
});
const create = (setup: unknown) => createBattleV2(R, setup as typeof base, { deck: V2_CORE_TEST });
const code = (setup: unknown) => {
  const r = create(setup);
  return r.ok ? 'OK' : r.error.code;
};
const issues = (setup: unknown) => validateBattleSetupV2(R, setup).join(' | ');
const K0 = unit('K0', 0, 'KING', 3, 0);

describe('V2-B.1 F01: battle setup validation', () => {
  it('the standard setup and an initial King-only army are legal', () => {
    expect(code(base)).toBe('OK');
    expect(code(withSeat0([K0]))).toBe('OK');
  });

  it.each([
    [
      'budget over 20',
      [
        K0,
        ...[0, 1, 2, 3].map((x) => unit(`zC${x}`, 0, 'CAVALRY', x, 1)),
        unit('zI0', 0, 'INFANTRY', 4, 1),
        unit('zI1', 0, 'INFANTRY', 5, 1),
      ],
      'costs',
    ],
    [
      'more than 7 units',
      [
        K0,
        ...[0, 1, 2].map((x) => unit(`zI${x}`, 0, 'INFANTRY', x, 1)),
        ...[4, 5, 6, 0].map((x, i) => unit(`zA${i}`, 0, 'ARCHER', x, i === 3 ? 0 : 1)),
      ],
      'units (max 7)',
    ],
    ['no king', [unit('I0', 0, 'INFANTRY', 3, 1)], 'exactly 1 king'],
    ['two kings', [K0, unit('K9', 0, 'KING', 4, 0)], 'KING (max 1)'],
    [
      'five archers',
      [K0, ...[0, 1, 2, 4, 5].map((x) => unit(`zA${x}`, 0, 'ARCHER', x, 1))],
      'ARCHER (max 4)',
    ],
    ['king off the king row', [unit('K0', 0, 'KING', 3, 1)], 'king row'],
    ['outside the deployment rows', [K0, unit('I0', 0, 'INFANTRY', 3, 3)], 'deployment rows'],
    [
      'non-integer cell',
      [K0, { ...unit('I0', 0, 'INFANTRY', 3, 1), position: { x: 2.5, y: 1 } }],
      'malformed',
    ],
    ['off the board', [K0, unit('I0', 0, 'INFANTRY', 9, 1)], 'deployment rows'],
    ['duplicate id', [K0, unit('K0', 0, 'INFANTRY', 2, 1)], 'duplicated'],
    [
      'overlap',
      [K0, unit('I0', 0, 'INFANTRY', 2, 1), unit('I1x', 0, 'INFANTRY', 2, 1)],
      'two units on',
    ],
    ['damaged unit', [K0, unit('I0', 0, 'INFANTRY', 2, 1, 3)], 'full HP'],
    ['shielded unit', [K0, { ...unit('I0', 0, 'INFANTRY', 2, 1), shield: 1 }], 'no shield'],
  ] as const)('%s → INVALID_SETUP', (_name, units, message) => {
    const setup = withSeat0([...units]);
    expect(code(setup)).toBe('INVALID_SETUP');
    expect(issues(setup)).toContain(message);
  });

  it('unknown type, bad owner and malformed input never throw', () => {
    for (const bad of [
      withSeat0([K0, { ...unit('X', 0, 'INFANTRY', 2, 1), type: 'DRAGON' } as unknown as Unit]),
      withSeat0([K0, { ...unit('X', 0, 'INFANTRY', 2, 1), owner: 2 } as unknown as Unit]),
      withSeat0([K0, { ...unit('X', 0, 'INFANTRY', 2, 1), position: null } as unknown as Unit]),
      { ...base, units: 'nope' },
      { ...base, bases: [{ x: 3, y: 0 }] },
      { ...base, firstSeat: 2, seed: 1.5, matchId: '' },
      null,
    ]) {
      expect(() => create(bad)).not.toThrow();
      expect(code(bad)).toBe('INVALID_SETUP');
    }
  });

  it("the fixed base must be the king's reveal position", () => {
    const setup = { ...base, bases: [{ x: 2, y: 0 }, base.bases[1]] };
    expect(issues(setup)).toContain("base must be its king's position");
  });
});
